/**
 * TXT 歌单解析（纯函数，主进程 / 渲染进程 / 单测共用）
 *
 * 支持的每行格式：
 * - 纯歌名
 * - 歌名 - 歌手 / 歌手 - 歌名（en dash、em dash 同样识别）
 * - 歌名 | 歌手、歌名 / 歌手、歌名,歌手、Tab 分列、歌名    歌手（2 个以上空格分列）
 * - 键值行：歌名: xxx 歌手: xxx 专辑: xxx（同一行，或连续多行）
 * 同时处理序号 / 项目符号、空行、表头行、重复歌曲与不规则分隔符；
 * 允许用户通过 order 指定「歌名-歌手」或「歌手-歌名」排列顺序。
 */
export interface PlaylistTextTrack {
    /** 原文件中的行号（从 1 开始） */
    lineNumber: number;
    title: string;
    artist?: string;
    album?: string;
}

export type PlaylistTextOrder = 'title-artist' | 'artist-title';

export interface PlaylistTextParseResult {
    tracks: PlaylistTextTrack[];
    /** 被去掉的重复歌曲条数 */
    duplicates: number;
    /** 空行 / 表头 / 无法识别而被跳过的行数 */
    skippedLines: number;
}

const HEADER_TITLE_CELLS = new Set([
    '歌名',
    '歌曲',
    '歌曲名',
    '歌曲名称',
    '曲名',
    'title',
    'song',
    'name',
    'track',
]);

const HEADER_ARTIST_CELLS = new Set(['歌手', '演唱者', '艺人', 'artist', 'singer']);
const HEADER_ALBUM_CELLS = new Set(['专辑', '专辑名', '专辑名称', 'album']);
const HEADER_FIRST_CELLS = new Set([
    ...HEADER_TITLE_CELLS,
    ...HEADER_ARTIST_CELLS,
    ...HEADER_ALBUM_CELLS,
]);

const TITLE_LABEL = '(?:歌曲名称|歌曲名|歌名|曲名|title|song)';
const ARTIST_LABEL = '(?:歌手|演唱者|艺人|artist|singer)';
const ALBUM_LABEL = '(?:专辑名称|专辑名|专辑|album)';
const KV_SEP = '\\s*[:：=]\\s*';

const KV_ARTIST_RE = new RegExp(`^${ARTIST_LABEL}${KV_SEP}(.+)$`, 'i');
const KV_ALBUM_RE = new RegExp(`^${ALBUM_LABEL}${KV_SEP}(.+)$`, 'i');

/** 单行内联键值：歌名: xxx 歌手: xxx 专辑: xxx（字段间以空白分隔，值里可含冒号之外的内容） */
function parseInlineKeyValue(line: string): PlaylistTextTrack | undefined {
    const titleMatch = line.match(
        new RegExp(
            `(?:^|\\s)${TITLE_LABEL}${KV_SEP}(.*?)(?=\\s+(?:${ARTIST_LABEL}|${ALBUM_LABEL})${KV_SEP}|$)`,
            'i',
        ),
    );
    if (!titleMatch) return undefined;
    const artistMatch = line.match(
        new RegExp(
            `(?:^|\\s)${ARTIST_LABEL}${KV_SEP}(.*?)(?=\\s+(?:${ALBUM_LABEL})${KV_SEP}|$)`,
            'i',
        ),
    );
    const albumMatch = line.match(new RegExp(`(?:^|\\s)${ALBUM_LABEL}${KV_SEP}(.*)$`, 'i'));
    const title = cleanCell(titleMatch[1]);
    if (!title) return undefined;
    return {
        lineNumber: 0,
        title,
        artist: cleanCell(artistMatch?.[1]),
        album: cleanCell(albumMatch?.[1]),
    };
}

export function cleanCell(value: string | undefined): string | undefined {
    const cleaned = value
        ?.trim()
        .replace(/^['"“”‘’]|['"“”‘’]$/g, '')
        .trim();
    return cleaned || undefined;
}

/** 去掉行首序号 / 项目符号：`1. `、`2、`、`[3]`、`(4)`、`- `、`• ` 等 */
function stripLeadingIndex(line: string): string {
    return line
        .replace(/^\s*(?:\[\d{1,4}\]|\(\d{1,4}\)|\d{1,4}\s*[.)、．:：])\s*/, '')
        .replace(/^\s*[-*•·]\s+/, '')
        .trim();
}

function isHeaderRow(cells: string[]): boolean {
    const first = cleanCell(cells[0])?.toLowerCase() ?? '';
    const second = cleanCell(cells[1])?.toLowerCase() ?? '';
    if (!first) return false;
    return (
        HEADER_FIRST_CELLS.has(first) ||
        (HEADER_ARTIST_CELLS.has(first) && HEADER_TITLE_CELLS.has(second)) ||
        (HEADER_ALBUM_CELLS.has(first) && HEADER_TITLE_CELLS.has(second)) ||
        HEADER_ARTIST_CELLS.has(second) ||
        HEADER_ALBUM_CELLS.has(second)
    );
}

/** 按分隔符拆成若干列；识别不了返回 undefined（整行当纯歌名） */
function splitCells(line: string): string[] | undefined {
    // 破折号前后带任意空白（`晴天  -  周杰伦`）时交给破折号规则，避免被「多空格分列」拆出孤立的 `-`
    if (/\s+[-–—]\s+/.test(line)) {
        return undefined;
    }
    if (line.includes('\t')) {
        const cells = line.split(/\t+/);
        return cells.length > 1 ? cells : undefined;
    }
    if (/[|｜]/.test(line)) {
        const cells = line.split(/\s*[|｜]\s*/);
        return cells.length > 1 ? cells : undefined;
    }
    if (/\s+[/／]\s+/.test(line)) {
        const cells = line.split(/\s+[/／]\s+/);
        return cells.length > 1 ? cells : undefined;
    }
    if (/[,，]/.test(line)) {
        const cells = line.split(/\s*[,，]\s*/);
        // 只接受 2～3 列，避免把普通标题里的逗号拆开
        if (cells.length >= 2 && cells.length <= 3) return cells;
    }
    // 歌名    歌手：2 个以上连续空白（或全角空格）分列
    if (/\s{2,}|\u3000/.test(line)) {
        const cells = line.split(/(?:\s{2,}|\u3000+)+/);
        if (cells.length >= 2 && cells.length <= 3) return cells;
    }
    return undefined;
}

/** 归一化用于重复判定：全半角统一、忽略大小写与空白 / 标点差异 */
export function normalizeTrackKey(value: string | undefined): string {
    return (value ?? '')
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[\s\-_.·•,，、:：;；!?！？'"“”‘’()（）[\]【】{}《》<>/\\|+&~`]+/g, '');
}

export function parsePlaylistTextDetailed(
    text: string,
    order: PlaylistTextOrder = 'title-artist',
): PlaylistTextParseResult {
    const tracks: PlaylistTextTrack[] = [];
    const seen = new Set<string>();
    let duplicates = 0;
    let skippedLines = 0;

    const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);

    // 多行键值块：`歌曲名称: X` 之后紧跟 `歌手: Y` / `专辑: Z`
    let pending: PlaylistTextTrack | null = null;

    const flushPending = () => {
        if (!pending) return;
        if (pending.title) {
            pushTrack(pending);
        } else {
            skippedLines += 1;
        }
        pending = null;
    };

    const pushTrack = (track: PlaylistTextTrack) => {
        const key = `${normalizeTrackKey(track.title)}\u0000${normalizeTrackKey(track.artist)}`;
        if (!track.title) {
            skippedLines += 1;
            return;
        }
        if (seen.has(key)) {
            duplicates += 1;
            return;
        }
        seen.add(key);
        tracks.push(track);
    };

    lines.forEach((rawLine, index) => {
        const lineNumber = index + 1;
        let line = rawLine.trim();
        if (!line) {
            flushPending();
            skippedLines += 1;
            return;
        }
        line = stripLeadingIndex(line);
        if (!line) {
            flushPending();
            skippedLines += 1;
            return;
        }

        // ── 键值块 / 内联键值 ──
        const inlineKv = parseInlineKeyValue(line);
        if (inlineKv && inlineKv.artist === undefined && inlineKv.album === undefined) {
            // 只有歌名：可能是多行键值块的开头，等后续歌手 / 专辑行
            flushPending();
            pending = { ...inlineKv, lineNumber };
            return;
        }
        if (inlineKv) {
            flushPending();
            pushTrack({ ...inlineKv, lineNumber });
            return;
        }
        if (pending) {
            const artistKv = line.match(KV_ARTIST_RE);
            if (artistKv) {
                pending.artist = cleanCell(artistKv[1]) ?? pending.artist;
                return;
            }
            const albumKv = line.match(KV_ALBUM_RE);
            if (albumKv) {
                pending.album = cleanCell(albumKv[1]) ?? pending.album;
                return;
            }
            flushPending();
        }

        // ── 分列 / 破折号 / 纯歌名 ──
        const cells = splitCells(line);
        let title: string | undefined;
        let artist: string | undefined;
        let album: string | undefined;

        if (cells && cells.length > 1) {
            if (isHeaderRow(cells)) {
                skippedLines += 1;
                return;
            }
            title = cleanCell(cells[0]);
            artist = cleanCell(cells[1]);
            album = cleanCell(cells[2]);
            if (order === 'artist-title') {
                [title, artist] = [artist, title];
            }
        } else {
            const dashParts = line.split(/\s+[-–—]\s+/).map((part) => cleanCell(part));
            if (dashParts.length >= 2 && dashParts.length <= 3 && dashParts.every(Boolean)) {
                if (isHeaderRow(dashParts as string[])) {
                    skippedLines += 1;
                    return;
                }
                const [first, second, third] = dashParts;
                if (order === 'artist-title') {
                    title = second;
                    artist = first;
                } else {
                    title = first;
                    artist = second;
                }
                album = third;
            } else {
                if (HEADER_FIRST_CELLS.has(line.toLowerCase())) {
                    skippedLines += 1;
                    return;
                }
                title = cleanCell(line);
            }
        }

        if (!title) {
            skippedLines += 1;
            return;
        }
        pushTrack({ lineNumber, title, artist, album });
    });
    flushPending();

    return { tracks, duplicates, skippedLines };
}

/** 解析常见 TXT 歌单：返回去重后的曲目列表 */
export function parsePlaylistText(
    text: string,
    order: PlaylistTextOrder = 'title-artist',
): PlaylistTextTrack[] {
    return parsePlaylistTextDetailed(text, order).tracks;
}
