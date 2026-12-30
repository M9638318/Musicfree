/**
 * TXT 歌单匹配打分（纯函数，与 Android 增强版 playlistTextImport/lib/matching 规则一致并补充版本约束）
 *
 * - 标题权重最高，提供歌手 / 专辑时加入对应约束
 * - 分数 ≥ 0.82 优先自动匹配；< 0.58 判定为未匹配；介于两者之间为待人工确认
 * - 无歌手信息、或存在多个相近版本（第二名与第一名分差 ≤ 0.06 且歌手不同）时要求人工确认
 * - 每首歌最多保留 5 个候选
 */
export interface PlaylistMatchCandidate<T = IMusic.IMusicItem> {
    item: T;
    score: number;
}

export type PlaylistMatchStatus = 'matched' | 'review' | 'missing';

export interface PlaylistTrackMatch<T = IMusic.IMusicItem> {
    track: {
        lineNumber: number;
        title: string;
        artist?: string;
        album?: string;
    };
    candidates: PlaylistMatchCandidate<T>[];
    selected?: T;
    status: PlaylistMatchStatus;
}

export const AUTO_MATCH_THRESHOLD = 0.82;
export const REVIEW_THRESHOLD = 0.58;
export const MAX_CANDIDATES = 5;

const VERSION_TAG =
    /\b(?:live|remix|dj|acoustic|instrumental|inst|cover|demo|version|edit|mix|sped\s*up|slowed|nightcore)\b|现场|伴奏|纯音乐|翻唱|混音|串烧|试听|加速|降调|慢摇|钢琴版/iu;

/** 去除空格、常见标点与大小写差异 */
export function normalizeMusicText(value: unknown): string {
    if (typeof value !== 'string') {
        return '';
    }
    return value
        .normalize('NFKC')
        .toLocaleLowerCase()
        .replace(/[\s\-_.·•,，、:：;；!?！？'"“”‘’()（）[\]【】{}《》<>/\\|+&~`]+/g, '');
}

function minDistance(a: string, b: string): number {
    const m = a.length;
    const n = b.length;
    if (m === 0) return n;
    if (n === 0) return m;
    let prev: number[] = Array.from({ length: n + 1 }, (_, i) => i);
    for (let i = 1; i <= m; i += 1) {
        const cur: number[] = [i];
        for (let j = 1; j <= n; j += 1) {
            const del = prev[j] + 1;
            const ins = cur[j - 1] + 1;
            const sub = prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1);
            cur[j] = Math.min(del, ins, sub);
        }
        prev = cur;
    }
    return prev[n];
}

export function musicTextSimilarity(left: string, right: string): number {
    if (!left || !right) {
        return 0;
    }
    if (left === right) {
        return 1;
    }
    const longest = Math.max(left.length, right.length);
    if (longest > 120) {
        return 0;
    }
    return Math.max(0, 1 - minDistance(left, right) / longest);
}

/** 歌手比对：支持多歌手（「周杰伦、费玉清」与「周杰伦 / 费玉清」），取任意两组歌手组合里的最高相似度 */
export function artistSimilarity(expected: string, actual: string): number {
    const normalizedExpected = normalizeMusicText(expected);
    const normalizedActual = normalizeMusicText(actual);
    if (!normalizedExpected || !normalizedActual) return 0;
    const split = (value: string) =>
        value
            .split(/[、,，;/＆&]+/)
            .map((part) => normalizeMusicText(part))
            .filter(Boolean);
    let best = musicTextSimilarity(normalizedExpected, normalizedActual);
    for (const left of split(expected)) {
        for (const right of split(actual)) {
            best = Math.max(best, musicTextSimilarity(left, right));
        }
    }
    return best;
}

/** 版本类型（Live / Remix / 伴奏 / 加速版…）：一方有另一方没有，或类型不同则视为版本不一致 */
function versionTagOf(text: string): string {
    const match = text.match(VERSION_TAG);
    return match ? match[0].trim().toLowerCase() : '';
}

export function versionCompatibility(expectedText: string, actualText: string): number {
    const expected = versionTagOf(expectedText);
    const actual = versionTagOf(actualText);
    if (expected === actual) return 1;
    if (!expected && actual) return 0.9;
    if (expected && !actual) return 0.85;
    return 0.8;
}

/** 对一首候选歌曲评分；标题必须有一定相似度，提供歌手 / 专辑时再加入对应约束 */
export function scoreMusicCandidate(
    track: { title: string; artist?: string; album?: string },
    item: IMusic.IMusicItem,
): number {
    const expectedTitle = normalizeMusicText(track.title);
    const actualTitle = normalizeMusicText(item.title);
    const titleScore = musicTextSimilarity(expectedTitle, actualTitle);
    if (titleScore === 0) {
        return 0;
    }

    const expectedArtist = normalizeMusicText(track.artist);
    const actualArtist = normalizeMusicText(item.artist);
    const artistScore =
        expectedArtist && actualArtist
            ? artistSimilarity(track.artist ?? '', item.artist ?? '')
            : 0;
    const expectedAlbum = normalizeMusicText(track.album);
    const actualAlbum = normalizeMusicText(item.album);

    let base: number;
    if (expectedArtist && expectedAlbum) {
        base =
            titleScore * 0.68 +
            artistScore * 0.25 +
            musicTextSimilarity(expectedAlbum, actualAlbum) * 0.07;
    } else if (expectedArtist) {
        base = titleScore * 0.75 + artistScore * 0.25;
    } else if (expectedAlbum) {
        base = titleScore * 0.88 + musicTextSimilarity(expectedAlbum, actualAlbum) * 0.12;
    } else {
        base = titleScore * 0.86;
    }

    // 版本约束同时看标题与歌手字段（部分插件把「Live版」写在歌手字段里）
    const versionFactor = Math.min(
        versionCompatibility(
            `${track.title} ${track.artist ?? ''}`,
            `${item.title ?? ''} ${item.artist ?? ''}`,
        ),
        1,
    );
    return Math.max(0, Math.min(1, base * versionFactor));
}

/** 判断候选条目是否具备基本字段（插件返回值不可信，缺字段的条目直接丢弃） */
function isUsableMusicItem(item: unknown): item is IMusic.IMusicItem {
    if (!item || typeof item !== 'object') return false;
    const candidate = item as Record<string, unknown>;
    return (
        typeof candidate.platform === 'string' &&
        (typeof candidate.id === 'string' || typeof candidate.id === 'number') &&
        typeof candidate.title === 'string' &&
        candidate.title.trim().length > 0
    );
}

/** 合并多个插件的结果，按媒体身份去重后取最相似的 5 首 */
export function rankMusicCandidates(
    track: { title: string; artist?: string; album?: string },
    items: readonly unknown[],
): PlaylistMatchCandidate[] {
    const byIdentity = new Map<string, PlaylistMatchCandidate>();
    for (const item of items) {
        if (!isUsableMusicItem(item)) {
            continue;
        }
        const key = `${item.platform}\u0000${String(item.id)}`;
        const score = scoreMusicCandidate(track, item);
        const previous = byIdentity.get(key);
        if (!previous || score > previous.score) {
            byIdentity.set(key, { item, score });
        }
    }
    return [...byIdentity.values()].sort((a, b) => b.score - a.score).slice(0, MAX_CANDIDATES);
}

/** 为一首 TXT 曲目挑出候选并决定是否可自动确认 */
export function buildTrackMatch(
    track: { lineNumber: number; title: string; artist?: string; album?: string },
    items: readonly unknown[],
): PlaylistTrackMatch {
    const candidates = rankMusicCandidates(track, items);
    const best = candidates[0];
    if (!best || best.score < REVIEW_THRESHOLD) {
        return { track, candidates, status: 'missing' };
    }
    const second = candidates[1];
    const sameTitleDifferentArtists =
        second !== undefined &&
        second.score >= best.score - 0.06 &&
        normalizeMusicText(second.item.artist) !== normalizeMusicText(best.item.artist);
    const hasArtist = normalizeMusicText(track.artist).length > 0;
    // 无歌手信息或存在多个相近版本时要求人工确认
    if (!hasArtist || sameTitleDifferentArtists) {
        return { track, candidates, status: 'review' };
    }
    if (best.score >= AUTO_MATCH_THRESHOLD) {
        return { track, candidates, selected: best.item, status: 'matched' };
    }
    return { track, candidates, status: 'review' };
}
