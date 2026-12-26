/**
 * 外文歌词自动翻译：在音源插件没有提供译文时，按行把原文翻成简体中文
 *
 * 设计要点：
 * - 不阻塞歌词首屏：先展示原文，译文取回后再更新同一份 LyricState，所有消费方（歌词页、悬浮歌词、车机）同时生效
 * - 按行对齐：把整首歌的正文按行拼接后交给服务，要求返回行数与输入一致；不一致就整块放弃，宁可不显示也不错位
 * - 多服务降级：英文走有道匿名网页接口（国内稳定、支持多行一次返回、保留换行）；
 *   日/韩/俄等非英文走腾讯交互翻译（text_list 天然按行对齐）。任一失败都安静降级，不影响原文
 * - 磁盘缓存由 fileStore 按原文摘要负责，同一首歌下次播放直接命中，不重复联网
 */
import CryptoJS from 'crypto-js';

import { withTimeout } from '@/infra/timer';

const YOUDAO_URL =
    'https://dict.youdao.com/jsonapi_s?doctype=json&jsonversion=4';
const YOUDAO_KEYFROM = 'webfanyi.webmain';
const YOUDAO_CLIENT = 'webmain';
const YOUDAO_SECRET = 't2he2k4m2g6QKRigK0KAmSpXKgAezyWg';
/** 有道匿名接口在约 600 字符后会静默截断，留足余量按行分块 */
const YOUDAO_MAX_CHARS = 450;

const TENCENT_URL = 'https://transmart.qq.com/api/imt';
const TENCENT_MAX_LINES = 40;

const REQUEST_TIMEOUT_MS = 8000;

/** 无需翻译的纯装饰行：空行、音符、分隔符、纯标点 */
const SKIP_LINE = /^[\s♪♫•·—\-=~*#[\](){}<>|.,!?:;'"`^_/\\+]*$/u;
/** 纯音乐 / 间奏一类括号标注，即使写成英文也不该送去翻译 */
const INSTRUMENTAL_TAG =
    /^[\s[(【]*\s*(?:instrumental|pure\s+music|music|纯音乐|间奏|前奏|尾奏|伴奏)\s*[\])】.]*\s*$/iu;

function isSkippableLine(line: string): boolean {
    return SKIP_LINE.test(line) || INSTRUMENTAL_TAG.test(line);
}

/** 需要逐行翻译的条目 */
interface TextLine {
    index: number;
    text: string;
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
            } else if (
                (code >= 0x3040 && code <= 0x30ff) ||
                (code >= 0x31f0 && code <= 0x31ff)
            ) {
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
    const foreign = kana + hangul + latin + otherLetters;
    if (foreign < 4) {
        return false;
    }
    // 中文歌词里常夹少量英文单词，占比低于三成仍按中文处理
    return han / (han + foreign) < 0.3;
}

/** 是否走英文优化的通道（有道匿名接口对英↔中支持最好） */
function isPredominantlyLatin(lines: readonly string[]): boolean {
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
    return latin >= other;
}

function youdaoTimestamp(query: string): string {
    return String(Date.now() + ((query + YOUDAO_KEYFROM).length % 10));
}

function youdaoSign(query: string, timestamp: string): string {
    const queryDigest = CryptoJS.MD5(query + YOUDAO_KEYFROM).toString();
    return CryptoJS.MD5(
        `${YOUDAO_CLIENT}${query}${timestamp}${YOUDAO_SECRET}${queryDigest}`,
    ).toString();
}

/** 有道匿名接口：按行拼接一次请求，返回行按 \n 拆开，行数不符即视为失败 */
async function translateYoudaoChunk(
    lines: readonly string[],
): Promise<string[]> {
    const query = lines.join('\n');
    const timestamp = youdaoTimestamp(query);
    const sign = youdaoSign(query, timestamp);
    const params = new URLSearchParams({
        q: query,
        from: 'auto',
        to: 'zh-CHS',
        t: timestamp,
        client: YOUDAO_CLIENT,
        sign,
        keyfrom: YOUDAO_KEYFROM,
    });
    const response = await withTimeout(
        fetch(`${YOUDAO_URL}&${params.toString()}`),
        REQUEST_TIMEOUT_MS,
    );
    if (!response.ok) {
        throw new Error(`youdao http ${response.status}`);
    }
    const data = (await response.json()) as {
        fanyi?: { tran?: unknown; type?: unknown };
    };
    const direction = data?.fanyi?.type;
    if (
        typeof direction === 'string' &&
        direction.toLowerCase() === 'zh-chs2en'
    ) {
        throw new Error('youdao reversed direction');
    }
    const tran = data?.fanyi?.tran;
    if (typeof tran !== 'string' || !tran.trim()) {
        throw new Error('youdao empty translation');
    }
    const translated = tran.replace(/\r\n?/g, '\n').split('\n');
    if (translated.length !== lines.length) {
        throw new Error('youdao line count mismatch');
    }
    return translated.map(line => line.trim());
}

/** 腾讯交互翻译：text_list 天然按行返回，适合非拉丁语种 */
async function translateTencentChunk(
    lines: readonly string[],
): Promise<string[]> {
    const clientKey = `browser-chrome-110.0.0-Mac OS-${Math.random()
        .toString(16)
        .slice(2)}-${Date.now()}`;
    const response = await withTimeout(
        fetch(TENCENT_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                header: {
                    fn: 'auto_translation',
                    client_key: clientKey,
                },
                type: 'plain',
                model_category: 'normal',
                source: { text_list: lines, lang: 'auto' },
                target: { lang: 'zh' },
            }),
        }),
        REQUEST_TIMEOUT_MS,
    );
    if (!response.ok) {
        throw new Error(`tencent http ${response.status}`);
    }
    const data = (await response.json()) as {
        header?: { ret_code?: unknown };
        auto_translation?: unknown;
    };
    if (data?.header?.ret_code !== 'succ') {
        throw new Error('tencent failed');
    }
    const translated = data.auto_translation;
    if (
        !Array.isArray(translated) ||
        translated.length !== lines.length ||
        translated.some(item => typeof item !== 'string')
    ) {
        throw new Error('tencent invalid translation');
    }
    return (translated as string[]).map(line => line.trim());
}

/** 按服务限制把待译行切成若干块，块内按行拼接、行数严格对齐 */
function chunkLines(lines: readonly TextLine[]): TextLine[][] {
    const chunks: TextLine[][] = [];
    let current: TextLine[] = [];
    let chars = 0;
    for (const line of lines) {
        const size = line.text.length;
        if (
            current.length > 0 &&
            (chars + size > YOUDAO_MAX_CHARS ||
                current.length >= TENCENT_MAX_LINES)
        ) {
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

/**
 * 把一组歌词正文翻成简体中文；返回与输入等长的译文数组（无需翻译的行是空串）
 * 任何网络 / 协议失败都返回 null，由调用方安静保留原文
 */
export async function translateLyricLines(
    lines: readonly string[],
): Promise<string[] | null> {
    const items: TextLine[] = [];
    for (let i = 0; i < lines.length; i += 1) {
        const text = lines[i]?.trim() ?? '';
        if (text && !isSkippableLine(text)) {
            items.push({ index: i, text });
        }
    }
    if (items.length === 0) {
        return null;
    }
    const latin = isPredominantlyLatin(items.map(item => item.text));
    const translateChunk = latin ? translateYoudaoChunk : translateTencentChunk;
    try {
        const output = new Array<string>(lines.length).fill('');
        for (const chunk of chunkLines(items)) {
            const translated = await translateChunk(
                chunk.map(item => item.text),
            );
            for (let i = 0; i < chunk.length; i += 1) {
                const value = translated[i];
                if (value) {
                    output[chunk[i]!.index] = value;
                }
            }
        }
        return output.some(Boolean) ? output : null;
    } catch {
        return null;
    }
}

/** 译文缓存键：原文正文 + 目标语言的内容摘要，与歌曲身份无关，换源/关联命中率更高 */
export function translationCacheKey(source: string, target = 'zh-CN'): string {
    return CryptoJS.SHA256(`${target}\n${source}`).toString();
}
