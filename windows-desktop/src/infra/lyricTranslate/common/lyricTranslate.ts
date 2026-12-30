/**
 * 歌词自动翻译 — 纯文本逻辑（渲染进程 / 主进程 / 单测共用）
 *
 * - 判断一份歌词是否值得翻译（已是中文或几乎没有文字内容时跳过）
 * - 跳过纯装饰行（空行、音符、分隔符、纯标点）与「纯音乐 / 间奏」标注
 * - 按服务限制切块，块内逐行对齐
 * - 缓存键：目标语言 + 原歌词全文（由主进程做 SHA-256）
 */
export const TRANSLATE_TARGET_LANG = 'zh-CN';

/** 无需翻译的纯装饰行：空行、音符、分隔符、纯标点 */
const SKIP_LINE = /^[\s♪♫•·—\-=~*#[\](){}<>|.,!?:;'"`^_/\\+]*$/u;
/** 纯音乐 / 间奏一类括号标注，即使写成英文也不该送去翻译 */
const INSTRUMENTAL_TAG =
    /^[\s[(【]*\s*(?:instrumental|pure\s+music|music|纯音乐|间奏|前奏|尾奏|伴奏)\s*[\])】.]*\s*$/iu;

/** 在线歌词里常见的「纯音乐，请欣赏」提示语 */
const INSTRUMENTAL_NOTE = /^[\s[(【]*纯音乐[，,\s]*(?:请|请您|请欣赏|欣赏).*$/u;

export function isSkippableLine(line: string): boolean {
    return SKIP_LINE.test(line) || INSTRUMENTAL_TAG.test(line) || INSTRUMENTAL_NOTE.test(line);
}

export interface ITextLine {
    index: number;
    text: string;
}

/** 需要逐行翻译的条目（保留原始下标） */
export function collectTranslatableLines(lines: readonly string[]): ITextLine[] {
    const items: ITextLine[] = [];
    for (let i = 0; i < lines.length; i += 1) {
        const text = (lines[i] ?? '').trim();
        if (text && !isSkippableLine(text)) {
            items.push({ index: i, text });
        }
    }
    return items;
}

/** 判断一份歌词是否值得翻译：已是中文、或几乎没有文字内容时直接跳过 */
export function needsTranslation(lines: readonly string[]): boolean {
    let han = 0;
    let kana = 0;
    let hangul = 0;
    let latin = 0;
    let otherLetters = 0;
    for (const line of lines) {
        if (!line || isSkippableLine(line)) {
            continue;
        }
        for (const ch of line) {
            const code = ch.codePointAt(0) ?? 0;
            if (code >= 0x4e00 && code <= 0x9fff) {
                han += 1;
            } else if ((code >= 0x3040 && code <= 0x30ff) || (code >= 0x31f0 && code <= 0x31ff)) {
                kana += 1;
            } else if (code >= 0xac00 && code <= 0xd7af) {
                hangul += 1;
            } else if (/[A-Za-z]/u.test(ch)) {
                latin += 1;
            } else if (/\p{L}/u.test(ch)) {
                otherLetters += 1;
            }
        }
    }
    // 日文（含假名）/ 韩文（含谚文）即使夹带汉字也一定需要翻译
    if (kana >= 2 || hangul >= 2) {
        return true;
    }
    const foreign = latin + otherLetters;
    if (foreign < 4) {
        return false;
    }
    // 中文歌词里常夹少量英文单词，占比低于三成仍按中文处理
    return han / (han + foreign) < 0.3;
}

/** 是否以拉丁字母为主（英文等，走英文优化的有道匿名通道） */
export function isPredominantlyLatin(lines: readonly string[]): boolean {
    let latin = 0;
    let other = 0;
    for (const line of lines) {
        for (const ch of line) {
            if (/[A-Za-z]/u.test(ch)) {
                latin += 1;
            } else if (/\p{L}/u.test(ch) && !/[\u4E00-\u9FFF]/u.test(ch)) {
                other += 1;
            }
        }
    }
    // 日文歌常同时含大量假名与少量英文，按拉丁字母占绝对多数才算拉丁语种
    return latin > 0 && latin >= other * 2;
}

/** 按字符数与行数限制把待译行切块，块内保持原文行顺序 */
export function chunkLines(
    lines: readonly ITextLine[],
    maxChars: number,
    maxLines: number,
): ITextLine[][] {
    const chunks: ITextLine[][] = [];
    let current: ITextLine[] = [];
    let chars = 0;
    for (const line of lines) {
        const size = line.text.length;
        if (current.length > 0 && (chars + size > maxChars || current.length >= maxLines)) {
            chunks.push(current);
            current = [];
            chars = 0;
        }
        current.push(line);
        chars += size + 1;
    }
    if (current.length > 0) {
        chunks.push(current);
    }
    return chunks;
}

/** 缓存键原文：目标语言 + 原歌词全文（主进程再做 SHA-256） */
export function buildTranslationCacheSource(
    source: string,
    target = TRANSLATE_TARGET_LANG,
): string {
    return `${target}\n${source}`;
}

/** 把与 lines 等长的译文并回原文行，返回对应关系数组（与输入等长，无需翻译的行为空串） */
export function normalizeTranslationOutput(
    lineCount: number,
    items: readonly ITextLine[],
    translator: (texts: string[]) => Promise<string[]>,
): Promise<string[] | null> {
    return translator(items.map((item) => item.text))
        .then((translated) => {
            if (!Array.isArray(translated) || translated.length !== items.length) {
                return null;
            }
            const output = new Array<string>(lineCount).fill('');
            for (let i = 0; i < items.length; i += 1) {
                const value = translated[i];
                if (typeof value !== 'string') return null;
                output[items[i].index] = value.trim();
            }
            return output.some(Boolean) ? output : null;
        })
        .catch((): null => null);
}
