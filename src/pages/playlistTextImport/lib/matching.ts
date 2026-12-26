import { minDistance } from '@/utils/text';

import { filterPlayableCandidates } from './playability';

import type { PlaylistTextTrack } from './parse';
import type { Plugin } from '@/core/plugin';
import type { MusicItem } from '@/types';

export interface RankedMusicCandidate {
    item: MusicItem;
    score: number;
}

export type PlaylistTrackMatch = {
    track: PlaylistTextTrack;
    candidates: RankedMusicCandidate[];
    selected?: MusicItem;
    status: 'matched' | 'review' | 'missing';
};

const AUTO_MATCH_THRESHOLD = 0.82;
const REVIEW_THRESHOLD = 0.58;

/** 搜索和匹配前去除空格、常见标点与大小写差异 */
export function normalizeMusicText(value: unknown): string {
    if (typeof value !== 'string') {
        return '';
    }
    return value
        .normalize('NFKC')
        .toLocaleLowerCase()
        .replace(
            /[\s\-_.·•,，、:：;；!?！？'"“”‘’()（）\[\]【】{}《》<>/\\|+&~`]+/g,
            '',
        );
}

function similarity(left: string, right: string): number {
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

function artistSimilarity(expected: string, actual: string): number {
    const expectedNames = expected.split(/[、,，;/＆&]+/).filter(Boolean);
    const actualNames = actual.split(/[、,，;/＆&]+/).filter(Boolean);
    let best = similarity(expected, actual);
    for (const left of expectedNames) {
        for (const right of actualNames) {
            best = Math.max(best, similarity(left, right));
        }
    }
    return best;
}

/** 对一首候选歌曲评分；标题权重最高，提供歌手/专辑时再加入对应约束 */
export function scoreMusicCandidate(
    track: PlaylistTextTrack,
    item: MusicItem,
): number {
    const expectedTitle = normalizeMusicText(track.title);
    const actualTitle = normalizeMusicText(item.title);
    const titleScore = similarity(expectedTitle, actualTitle);
    if (titleScore === 0) {
        return 0;
    }

    const expectedArtist = normalizeMusicText(track.artist);
    const actualArtist = normalizeMusicText(item.artist);
    const expectedAlbum = normalizeMusicText(track.album);
    const actualAlbum = normalizeMusicText(item.album);

    if (expectedArtist && expectedAlbum) {
        return (
            titleScore * 0.68 +
            artistSimilarity(expectedArtist, actualArtist) * 0.25 +
            similarity(expectedAlbum, actualAlbum) * 0.07
        );
    }
    if (expectedArtist) {
        return (
            titleScore * 0.75 +
            artistSimilarity(expectedArtist, actualArtist) * 0.25
        );
    }
    if (expectedAlbum) {
        return (
            titleScore * 0.88 + similarity(expectedAlbum, actualAlbum) * 0.12
        );
    }
    return titleScore * 0.86;
}

/** 合并多个插件的结果，按媒体身份去重后取最相似的 5 首 */
export function rankMusicCandidates(
    track: PlaylistTextTrack,
    items: readonly MusicItem[],
): RankedMusicCandidate[] {
    const byIdentity = new Map<string, RankedMusicCandidate>();
    for (const item of items) {
        if (
            !item ||
            typeof item.platform !== 'string' ||
            typeof item.id !== 'string' ||
            typeof item.title !== 'string'
        ) {
            continue;
        }
        const key = `${item.platform}\u0000${item.id}`;
        const score = scoreMusicCandidate(track, item);
        const previous = byIdentity.get(key);
        if (!previous || score > previous.score) {
            byIdentity.set(key, { item, score });
        }
    }
    return [...byIdentity.values()]
        .sort((a, b) => b.score - a.score)
        .slice(0, 5);
}

/** 为一首 TXT 曲目挑出候选并决定是否可自动确认 */
export function buildTrackMatch(
    track: PlaylistTextTrack,
    items: readonly MusicItem[],
): PlaylistTrackMatch {
    const candidates = rankMusicCandidates(track, items);
    const best = candidates[0];
    if (!best || best.score < REVIEW_THRESHOLD) {
        return { track, candidates, status: 'missing' };
    }
    const second = candidates[1];
    const hasSameTitleDifferentArtists =
        !track.artist &&
        second !== undefined &&
        second.score >= best.score - 0.06 &&
        normalizeMusicText(second.item.artist) !==
            normalizeMusicText(best.item.artist);
    if (best.score >= AUTO_MATCH_THRESHOLD && !hasSameTitleDifferentArtists) {
        return {
            track,
            candidates,
            selected: best.item,
            status: 'matched',
        };
    }
    return { track, candidates, status: 'review' };
}

/** 只保留能拿到播放地址的候选，再按匹配分数决定是否自动确认 */
async function buildVerifiedMatch(
    track: PlaylistTextTrack,
    items: readonly MusicItem[],
    plugins: readonly Plugin[],
): Promise<PlaylistTrackMatch> {
    const ranked = rankMusicCandidates(track, items);
    const playable = await filterPlayableCandidates(
        ranked.map(candidate => candidate.item),
        plugins,
    );
    return buildTrackMatch(track, playable);
}

/**
 * 有界并发地搜索已启用插件；先用「歌名 + 歌手」，低分时再用纯歌名补搜，并校验候选能否播放。
 * 传入 initialResults 时跳过已完成的曲目，供后台匹配断点续跑。
 */
export async function matchPlaylistTracks(
    tracks: readonly PlaylistTextTrack[],
    plugins: readonly Plugin[],
    onProgress: (completed: number) => void,
    initialResults?: readonly (PlaylistTrackMatch | undefined)[],
): Promise<PlaylistTrackMatch[]> {
    // 密集数组：稀疏数组的 filter 会跳过空位，导致 pending 计算为 0
    const results: (PlaylistTrackMatch | undefined)[] = Array.from(
        { length: tracks.length },
        (_, index) => initialResults?.[index],
    );
    let nextIndex = 0;
    let completed = results.filter(Boolean).length;

    const search = async (query: string): Promise<MusicItem[]> => {
        const pages = await Promise.all(
            plugins.map(async plugin => {
                try {
                    const result = await plugin.methods.search(
                        query,
                        1,
                        'music',
                    );
                    return Array.isArray(result.data) ? result.data : [];
                } catch {
                    // 单个音源不可用不应阻断整份歌单的匹配。
                    return [];
                }
            }),
        );
        return pages.flat();
    };

    const worker = async () => {
        while (true) {
            let index = -1;
            let track: PlaylistTextTrack | undefined;
            while (nextIndex < tracks.length) {
                const candidateIndex = nextIndex;
                nextIndex += 1;
                if (results[candidateIndex] === undefined) {
                    index = candidateIndex;
                    track = tracks[candidateIndex];
                    break;
                }
            }
            if (!track || index < 0) {
                return;
            }

            const query = [track.title, track.artist].filter(Boolean).join(' ');
            let items = await search(query);
            let match = await buildVerifiedMatch(track, items, plugins);
            if (match.status !== 'matched') {
                const titleOnlyItems = await search(track.title);
                items = [...items, ...titleOnlyItems];
                match = await buildVerifiedMatch(track, items, plugins);
            }
            results[index] = match;
            completed += 1;
            onProgress(completed);
        }
    };

    const pending = results.filter(result => result === undefined).length;
    await Promise.all(
        Array.from({ length: Math.min(2, pending) }, () => worker()),
    );
    return results as PlaylistTrackMatch[];
}
