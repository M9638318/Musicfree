import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import iconv from 'iconv-lite';
import { decodePlaylistBuffer } from './encoding';

const SIMPLIFIED = '晴天 - 周杰伦\n夜曲 - 周杰伦\n稻香 - 周杰伦';
const TRADITIONAL = '晴天 - 周杰倫\n夜曲 - 周杰倫\n稻香 - 周杰倫';

describe('TXT 歌单编码检测与解码', () => {
    it('UTF-8（无 BOM）', () => {
        const result = decodePlaylistBuffer(Buffer.from(SIMPLIFIED, 'utf8'));
        assert.equal(result.encoding, 'utf-8');
        assert.equal(result.text, SIMPLIFIED);
    });

    it('UTF-8 带 BOM：去掉 BOM', () => {
        const buf = Buffer.concat([
            Buffer.from([0xef, 0xbb, 0xbf]),
            Buffer.from(SIMPLIFIED, 'utf8'),
        ]);
        const result = decodePlaylistBuffer(buf);
        assert.equal(result.encoding, 'utf-8-bom');
        assert.equal(result.text, SIMPLIFIED);
        assert.equal(result.text.charCodeAt(0), '晴'.charCodeAt(0));
    });

    it('UTF-16 LE 带 BOM', () => {
        const buf = iconv.encode(SIMPLIFIED, 'utf16-le', { addBOM: true });
        const result = decodePlaylistBuffer(buf);
        assert.equal(result.encoding, 'utf-16le');
        assert.equal(result.text, SIMPLIFIED);
    });

    it('UTF-16 BE 带 BOM', () => {
        const buf = Buffer.concat([
            Buffer.from([0xfe, 0xff]),
            iconv.encode(SIMPLIFIED, 'utf16-be'),
        ]);
        const result = decodePlaylistBuffer(buf);
        assert.equal(result.encoding, 'utf-16be');
        assert.equal(result.text, SIMPLIFIED);
    });

    it('UTF-16 LE 无 BOM（ASCII 文本的低字节 0x00 特征）', () => {
        const text = 'Hello - World\nSong - Artist';
        const buf = iconv.encode(text, 'utf16-le');
        const result = decodePlaylistBuffer(buf);
        assert.equal(result.encoding, 'utf-16le');
        assert.equal(result.text, text);
    });

    it('GBK / GB2312 中文歌单', () => {
        const buf = iconv.encode(SIMPLIFIED, 'gbk');
        const result = decodePlaylistBuffer(buf);
        assert.ok(['gbk', 'gb2312', 'gb18030'].includes(result.encoding), result.encoding);
        assert.equal(result.text, SIMPLIFIED);
    });

    it('Big5 繁体歌单', () => {
        // 用较长的繁体文本帮助 jschardet 正确识别 Big5
        const text = `${TRADITIONAL}\n七里香 - 周杰倫\n告白氣球 - 周杰倫\n簡單愛 - 周杰倫`;
        const buf = iconv.encode(text, 'big5');
        const result = decodePlaylistBuffer(buf);
        assert.equal(result.text, text, `检测为 ${result.encoding}`);
    });

    it('纯 ASCII 文本按 UTF-8 处理', () => {
        const text = 'Hello - Adele\nSomeone Like You - Adele';
        const result = decodePlaylistBuffer(Buffer.from(text, 'ascii'));
        assert.equal(result.encoding, 'utf-8');
        assert.equal(result.text, text);
    });

    it('空文件返回空文本而不是抛错', () => {
        const result = decodePlaylistBuffer(Buffer.alloc(0));
        assert.equal(result.text, '');
    });
});
