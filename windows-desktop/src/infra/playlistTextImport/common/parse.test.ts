import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parsePlaylistText, parsePlaylistTextDetailed } from './parse';

describe('TXT 歌单解析', () => {
    it('常见分隔符：破折号 / 竖线 / 斜杠 / 逗号 / Tab / 多空格', () => {
        const text = [
            '晴天 - 周杰伦',
            '夜曲 | 周杰伦',
            '稻香 / 周杰伦',
            '青花瓷,周杰伦',
            '七里香\t周杰伦',
            '告白气球    周杰伦',
            '简单爱 - 周杰伦 - 范特西',
        ].join('\n');
        const tracks = parsePlaylistText(text);
        assert.deepEqual(
            tracks.map((t) => [t.title, t.artist, t.album]),
            [
                ['晴天', '周杰伦', undefined],
                ['夜曲', '周杰伦', undefined],
                ['稻香', '周杰伦', undefined],
                ['青花瓷', '周杰伦', undefined],
                ['七里香', '周杰伦', undefined],
                ['告白气球', '周杰伦', undefined],
                ['简单爱', '周杰伦', '范特西'],
            ],
        );
    });

    it('en dash / em dash 也识别为分隔符，歌名内的连字符不拆', () => {
        const tracks = parsePlaylistText('A-Lin – 给我一个理由忘记\nT-ara — Roly-Poly');
        assert.deepEqual(
            tracks.map((t) => [t.title, t.artist]),
            [
                ['A-Lin', '给我一个理由忘记'],
                ['T-ara', 'Roly-Poly'],
            ],
        );
    });

    it('歌手-歌名顺序可手动指定', () => {
        const text = '周杰伦 - 晴天\n周杰伦 | 夜曲\n周杰伦，稻香';
        const tracks = parsePlaylistText(text, 'artist-title');
        assert.deepEqual(
            tracks.map((t) => [t.title, t.artist]),
            [
                ['晴天', '周杰伦'],
                ['夜曲', '周杰伦'],
                ['稻香', '周杰伦'],
            ],
        );
    });

    it('纯歌名行：只有标题，无歌手', () => {
        const tracks = parsePlaylistText('晴天\n夜曲\n稻香');
        assert.deepEqual(
            tracks.map((t) => [t.title, t.artist]),
            [
                ['晴天', undefined],
                ['夜曲', undefined],
                ['稻香', undefined],
            ],
        );
    });

    it('序号与项目符号被去掉', () => {
        const text = [
            '1. 晴天 - 周杰伦',
            '2、夜曲 - 周杰伦',
            '[3] 稻香 - 周杰伦',
            '(4) 青花瓷 - 周杰伦',
            '- 七里香 - 周杰伦',
            '• 告白气球 - 周杰伦',
            '12：简单爱 - 周杰伦',
        ].join('\n');
        const tracks = parsePlaylistText(text);
        assert.deepEqual(
            tracks.map((t) => t.title),
            ['晴天', '夜曲', '稻香', '青花瓷', '七里香', '告白气球', '简单爱'],
        );
    });

    it('空行、表头与全空内容', () => {
        const text =
            '\uFEFF\n歌名 - 歌手\n\n1. 晴天 - 周杰伦\nTitle | Artist\n   \n夜曲 - 周杰伦\n';
        const result = parsePlaylistTextDetailed(text);
        assert.deepEqual(
            result.tracks.map((t) => t.title),
            ['晴天', '夜曲'],
        );
        assert.equal(result.skippedLines, 6);
    });

    it('重复歌曲被去掉（归一化空格 / 大小写 / 全半角后比较）', () => {
        const text = [
            '晴天 - 周杰伦',
            '晴天 - 周杰伦',
            '  晴天  -  周杰伦 ',
            '晴天 - 周杰伦 ',
            '夜曲 - 周杰伦',
            '晴天 - 别人',
            '',
        ].join('\n');
        const result = parsePlaylistTextDetailed(text);
        assert.deepEqual(
            result.tracks.map((t) => [t.title, t.artist]),
            [
                ['晴天', '周杰伦'],
                ['夜曲', '周杰伦'],
                ['晴天', '别人'],
            ],
        );
        assert.equal(result.duplicates, 3);
        assert.equal(result.skippedLines, 1);
    });

    it('键值块：歌名 / 歌手 / 专辑 分多行或同一行', () => {
        const text = [
            '歌曲名称: 晴天',
            '歌手: 周杰伦',
            '专辑: 叶惠美',
            '',
            '歌曲名称: 夜曲 歌手: 周杰伦 专辑: 十一月的萧邦',
            '歌名：稻香',
            '演唱者：周杰伦',
        ].join('\n');
        const tracks = parsePlaylistText(text);
        assert.deepEqual(
            tracks.map((t) => [t.lineNumber, t.title, t.artist, t.album]),
            [
                [1, '晴天', '周杰伦', '叶惠美'],
                [5, '夜曲', '周杰伦', '十一月的萧邦'],
                [6, '稻香', '周杰伦', undefined],
            ],
        );
    });

    it('中文逗号与英文逗号均可，不规则多空格归并', () => {
        const text = '稻香，周杰伦\n  告白气球     周杰伦   ';
        const tracks = parsePlaylistText(text);
        assert.deepEqual(
            tracks.map((t) => [t.title, t.artist]),
            [
                ['稻香', '周杰伦'],
                ['告白气球', '周杰伦'],
            ],
        );
    });

    it('CRLF 与 CR 换行、行号保持原文件行号', () => {
        const text = '1. 晴天 - 周杰伦\r\n\r\n2. 夜曲 - 周杰伦\r3. 稻香 - 周杰伦';
        const result = parsePlaylistTextDetailed(text);
        assert.deepEqual(
            result.tracks.map((t) => t.lineNumber),
            [1, 3, 4],
        );
    });

    it('全空 / 只有空行返回空列表', () => {
        assert.deepEqual(parsePlaylistText('  \n\n \n'), []);
    });

    it('带引号的歌名去掉首尾引号', () => {
        const tracks = parsePlaylistText('“晴天” - 周杰伦\n"夜曲" | "周杰伦"');
        assert.deepEqual(
            tracks.map((t) => [t.title, t.artist]),
            [
                ['晴天', '周杰伦'],
                ['夜曲', '周杰伦'],
            ],
        );
    });
});
