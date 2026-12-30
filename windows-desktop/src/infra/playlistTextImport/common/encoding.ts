/**
 * TXT 歌单编码检测与解码（主进程 / 单测使用，依赖项目已有的 iconv-lite、jschardet）
 *
 * 支持：UTF-8、UTF-8 BOM、UTF-16 LE、UTF-16 BE、GBK、GB2312、GB18030、Big5。
 * 检测顺序：BOM → 无 BOM 的 UTF-16 特征 → 严格 UTF-8 校验 → jschardet 猜测 → 兜底 GBK。
 */
import iconv from 'iconv-lite';
import jschardet from 'jschardet';

export type PlaylistTextEncoding =
    'utf-8' | 'utf-8-bom' | 'utf-16le' | 'utf-16be' | 'gbk' | 'gb2312' | 'gb18030' | 'big5';

export interface IDecodedPlaylistText {
    text: string;
    encoding: PlaylistTextEncoding;
    /** jschardet 的置信度（BOM / 严格 UTF-8 判定时为 1） */
    confidence: number;
}

function toBuffer(input: Uint8Array | Buffer): Buffer {
    return Buffer.isBuffer(input) ? input : Buffer.from(input);
}

function isValidUtf8(buf: Buffer): boolean {
    try {
        // fatal 模式遇非法字节直接抛错；ignoreBOM=false 时保留并去掉 BOM
        new TextDecoder('utf-8', { fatal: true }).decode(buf);
        return true;
    } catch {
        return false;
    }
}

/** 无 BOM 的 UTF-16 文本特征：ASCII 字符较多的文本里，高低字节交替出现大量 0x00 */
function guessUtf16WithoutBom(buf: Buffer): 'utf-16le' | 'utf-16be' | null {
    const sampleLen = Math.min(buf.length, 2048);
    if (sampleLen < 4) return null;
    let evenZero = 0;
    let oddZero = 0;
    let pairs = 0;
    for (let i = 0; i + 1 < sampleLen; i += 2) {
        pairs += 1;
        if (buf[i] === 0) evenZero += 1;
        if (buf[i + 1] === 0) oddZero += 1;
    }
    if (pairs === 0) return null;
    const evenRatio = evenZero / pairs;
    const oddRatio = oddZero / pairs;
    if (oddRatio > 0.3 && evenRatio < 0.05) return 'utf-16le';
    if (evenRatio > 0.3 && oddRatio < 0.05) return 'utf-16be';
    return null;
}

function normalizeCharset(raw: string | undefined | null): PlaylistTextEncoding | null {
    if (!raw) return null;
    const name = raw.trim().toLowerCase().replace(/[_\s]/g, '-');
    if (name === 'utf-8' || name === 'utf8') return 'utf-8';
    if (name === 'utf-16le' || name === 'utf-16-le' || name === 'utf16le') return 'utf-16le';
    if (name === 'utf-16be' || name === 'utf-16-be' || name === 'utf16be') return 'utf-16be';
    if (name === 'gb2312' || name === 'gb-2312' || name === 'gb2312-80') return 'gb2312';
    if (name === 'gbk' || name === 'cp936' || name === 'windows-936') return 'gbk';
    if (name === 'gb18030') return 'gb18030';
    if (name === 'big5' || name === 'big-5' || name === 'big5-hkscs' || name === 'cp950')
        return 'big5';
    if (name === 'hz-gb-2312') return 'gbk';
    return null;
}

/** 按指定编码解码；编码名统一映射到 iconv-lite 可识别的名称 */
export function decodeWithEncoding(buf: Buffer, encoding: PlaylistTextEncoding): string {
    switch (encoding) {
        case 'utf-8':
        case 'utf-8-bom':
            return new TextDecoder('utf-8').decode(buf).replace(/^\uFEFF/, '');
        case 'utf-16le':
            return iconv.decode(buf, 'utf16-le').replace(/^\uFEFF/, '');
        case 'utf-16be':
            return iconv.decode(buf, 'utf16-be').replace(/^\uFEFF/, '');
        case 'gbk':
            return iconv.decode(buf, 'gbk');
        case 'gb2312':
            return iconv.decode(buf, 'gb2312');
        case 'gb18030':
            return iconv.decode(buf, 'gb18030');
        case 'big5':
            return iconv.decode(buf, 'big5');
    }
}

/**
 * 解码结果的「像正常中文歌单」程度：
 * - 常用汉字（4E00–9FFF）、ASCII、中文标点、全角符号加分
 * - 替换符 / 控制字符 / 假名 / 西里尔 / 拉丁扩展 / 生僻符号扣分
 * GBK 与 Big5 互相误读时都不会产生替换符，只能靠字符分布区分。
 */
function plausibilityScore(text: string): number {
    if (!text) return 0;
    let score = 0;
    let total = 0;
    for (const ch of text) {
        total += 1;
        const code = ch.codePointAt(0) ?? 0;
        if (code === 0xfffd || (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d)) {
            score -= 3;
        } else if ((code >= 0x4e00 && code <= 0x9fff) || code < 0x7f) {
            score += 1;
        } else if (code >= 0x3000 && code <= 0x303f) {
            score += 0.8;
        } else if (code >= 0xff00 && code <= 0xffef) {
            score += 0.5;
        } else if (code >= 0x2010 && code <= 0x2027) {
            score += 0.5;
        } else {
            score -= 1;
        }
    }
    return score / total;
}

/** 检测并解码 TXT 歌单字节流；无法可靠识别时仍返回兜底解码结果与所用编码 */
export function decodePlaylistBuffer(input: Uint8Array | Buffer): IDecodedPlaylistText {
    const buf = toBuffer(input);

    // 1. BOM
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
        return { text: decodeWithEncoding(buf, 'utf-8-bom'), encoding: 'utf-8-bom', confidence: 1 };
    }
    if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
        return { text: decodeWithEncoding(buf, 'utf-16le'), encoding: 'utf-16le', confidence: 1 };
    }
    if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
        return { text: decodeWithEncoding(buf, 'utf-16be'), encoding: 'utf-16be', confidence: 1 };
    }

    // 2. 无 BOM 的 UTF-16
    const utf16 = guessUtf16WithoutBom(buf);
    if (utf16) {
        return { text: decodeWithEncoding(buf, utf16), encoding: utf16, confidence: 0.9 };
    }

    // 3. 严格 UTF-8（纯 ASCII 也走这里）
    if (isValidUtf8(buf)) {
        return { text: decodeWithEncoding(buf, 'utf-8'), encoding: 'utf-8', confidence: 1 };
    }

    // 4. jschardet 猜测
    let detected: { encoding?: string; confidence?: number } = {};
    try {
        detected = jschardet.detect(buf) ?? {};
    } catch {
        detected = {};
    }
    const mapped = normalizeCharset(detected.encoding);
    const confidence = typeof detected.confidence === 'number' ? detected.confidence : 0;
    if (mapped && mapped !== 'utf-8' && mapped !== 'utf-16le' && mapped !== 'utf-16be') {
        // GB2312 / GBK / GB18030 统一用 GBK 解码（兼容 GB2312 字符集，再由 GB18030 兜底生僻字）
        const text = decodeWithEncoding(buf, mapped);
        if (plausibilityScore(text) >= 0.5) {
            return { text, encoding: mapped, confidence };
        }
    }

    // 5. 兜底：在 GBK / Big5 里挑可读性更高的一份；GBK 覆盖更广，默认优先
    const gbkText = decodeWithEncoding(buf, 'gbk');
    const big5Text = decodeWithEncoding(buf, 'big5');
    const gbkScore = plausibilityScore(gbkText);
    const big5Score = plausibilityScore(big5Text);
    if (big5Score > gbkScore + 0.02) {
        return { text: big5Text, encoding: 'big5', confidence: Math.min(confidence, 0.6) };
    }
    return { text: gbkText, encoding: 'gbk', confidence: Math.min(confidence, 0.6) };
}

export { ENCODING_DISPLAY_NAME } from './constant';
