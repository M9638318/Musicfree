export interface PlaylistTextTrack {
    /** 原文件中的行号（从 1 开始） */
    lineNumber: number;
    title: string;
    artist?: string;
    album?: string;
}

export type PlaylistTextOrder = 'title-artist' | 'artist-title';

const HEADER_CELLS = new Set([
    '歌名',
    '歌曲',
    '歌曲名称',
    '曲名',
    'title',
    'song',
    'name',
]);

const HEADER_FIRST_CELLS = new Set([
    ...HEADER_CELLS,
    '歌手',
    '演唱者',
    'artist',
]);

function cleanCell(value: string | undefined): string | undefined {
    const cleaned = value
        ?.trim()
        .replace(/^['"“”‘’]|['"“”‘’]$/g, '')
        .trim();
    return cleaned || undefined;
}

function parseKeyValueLine(line: string): PlaylistTextTrack | undefined {
    const title = line.match(
        /(?:歌名|歌曲名称|曲名|title)\s*[:：=]\s*(.*?)(?=\s+(?:歌手|演唱者|artist|专辑|album)\s*[:：=]|$)/i,
    )?.[1];
    if (!title) {
        return undefined;
    }
    const artist = line.match(
        /(?:歌手|演唱者|artist)\s*[:：=]\s*(.*?)(?=\s+(?:专辑|album)\s*[:：=]|$)/i,
    )?.[1];
    const album = line.match(/(?:专辑|album)\s*[:：=]\s*(.*)$/i)?.[1];
    return {
        lineNumber: 0,
        title: cleanCell(title) ?? '',
        artist: cleanCell(artist),
        album: cleanCell(album),
    };
}

/** 解析常见 TXT 歌单：纯歌名、歌名 - 歌手 / 歌手 - 歌名、Tab/竖线/斜线分列、键值行 */
export function parsePlaylistText(
    text: string,
    order: PlaylistTextOrder = 'title-artist',
): PlaylistTextTrack[] {
    const tracks: PlaylistTextTrack[] = [];
    const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);

    lines.forEach((rawLine, index) => {
        let line = rawLine.trim();
        if (!line) {
            return;
        }

        // 常见导出格式会在歌曲前加序号或项目符号。
        line = line
            .replace(/^\s*(?:\[\d+\]|\d{1,4}\s*[.)、．])\s*/, '')
            .replace(/^\s*[-*•·]\s+/, '')
            .trim();
        if (!line) {
            return;
        }

        const keyValue = parseKeyValueLine(line);
        if (keyValue) {
            if (keyValue.title) {
                tracks.push({ ...keyValue, lineNumber: index + 1 });
            }
            return;
        }

        let cells: string[] | undefined;
        if (line.includes('\t')) {
            cells = line.split('\t');
        } else if (/[|｜]/.test(line)) {
            cells = line.split(/\s*[|｜]\s*/);
        } else if (/\s+\/\s+/.test(line)) {
            cells = line.split(/\s+\/\s+/);
        } else if (line.includes(',')) {
            // 简单 CSV 导出：只接受 2～3 列，避免把普通标题里的逗号拆开。
            const commaCells = line.split(',');
            if (commaCells.length >= 2 && commaCells.length <= 3) {
                cells = commaCells;
            }
        }

        let title: string | undefined;
        let artist: string | undefined;
        let album: string | undefined;
        if (cells && cells.length > 1) {
            const first = cleanCell(cells[0]);
            // 跳过带列标题的表头行（歌名或歌手开头）。
            if (first && HEADER_FIRST_CELLS.has(first.toLowerCase())) {
                return;
            }
            title = first;
            artist = cleanCell(cells[1]);
            album = cleanCell(cells[2]);
            if (order === 'artist-title') {
                [title, artist] = [artist, title];
            }
        } else {
            const split = line.match(/^(.+?)\s+[-–—]\s+(.+)$/);
            if (split) {
                const left = cleanCell(split[1]);
                const right = cleanCell(split[2]);
                title = order === 'artist-title' ? right : left;
                artist = order === 'artist-title' ? left : right;
            } else {
                title = cleanCell(line);
            }
        }

        if (!title || HEADER_FIRST_CELLS.has(title.toLowerCase())) {
            return;
        }
        tracks.push({ lineNumber: index + 1, title, artist, album });
    });

    return tracks;
}
