import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    buildTranslationCacheSource,
    chunkLines,
    collectTranslatableLines,
    isPredominantlyLatin,
    isSkippableLine,
    needsTranslation,
    normalizeTranslationOutput,
} from './lyricTranslate';

describe('歌词文本判定', () => {
    it('中文歌词不需要翻译', () => {
        assert.equal(needsTranslation(['故事的小黄花', '从出生那年就飘着', '童年的荡秋千']), false);
    });

    it('中文里夹少量英文单词仍不需要翻译', () => {
        assert.equal(
            needsTranslation(['I love you 这样简单的', 'Oh baby 请不要离开', '我们一起去看海']),
            false,
        );
    });

    it('英文歌词需要翻译', () => {
        assert.equal(
            needsTranslation(['Hello darkness my old friend', "I've come to talk with you again"]),
            true,
        );
    });

    it('日文 / 韩文 / 俄文歌词需要翻译', () => {
        assert.equal(needsTranslation(['こんにちは世界', '君の名は']), true);
        assert.equal(needsTranslation(['안녕하세요 세상', '사랑해']), true);
        assert.equal(needsTranslation(['Привет мир', 'Как дела']), true);
    });

    it('几乎没有文字（音符 / 纯音乐标注 / 空行）不翻译', () => {
        assert.equal(needsTranslation(['', '♪', '[Instrumental]', '纯音乐']), false);
        assert.equal(needsTranslation([]), false);
    });

    it('拉丁占比判断', () => {
        assert.equal(isPredominantlyLatin(['Hello world', 'How are you']), true);
        assert.equal(isPredominantlyLatin(['こんにちは世界', 'Hello']), false);
        assert.equal(isPredominantlyLatin(['Привет мир']), false);
    });

    it('isSkippableLine 跳过装饰行与纯音乐标注，保留正常歌词', () => {
        for (const line of [
            '',
            '   ',
            '♪',
            '~ ♪ ~',
            '---',
            '[纯音乐]',
            '(Instrumental)',
            '纯音乐，请欣赏',
            '纯音乐',
        ]) {
            assert.equal(isSkippableLine(line), true, JSON.stringify(line));
        }
        assert.equal(isSkippableLine('Hello'), false);
        assert.equal(isSkippableLine('纯音乐的夏天'), false);
    });
});

describe('按行收集与切块', () => {
    it('collectTranslatableLines 保留原始下标并跳过装饰行', () => {
        const items = collectTranslatableLines(['', '♪', '  Hello  ', '[Instrumental]', 'World']);
        assert.deepEqual(items, [
            { index: 2, text: 'Hello' },
            { index: 4, text: 'World' },
        ]);
    });

    it('chunkLines 按行数与字符数切块，保持顺序、不丢行', () => {
        const items = [1, 2, 3, 4, 5].map((i) => ({ index: i, text: 'a'.repeat(10) }));
        const byLines = chunkLines(items, 1000, 2);
        assert.deepEqual(
            byLines.map((chunk) => chunk.map((c) => c.index)),
            [[1, 2], [3, 4], [5]],
        );
        const byChars = chunkLines(items, 25, 40);
        assert.deepEqual(
            byChars.map((chunk) => chunk.map((c) => c.index)),
            [[1, 2], [3, 4], [5]],
        );
        assert.deepEqual(chunkLines([], 100, 10), []);
    });

    it('normalizeTranslationOutput：按原始下标还原、长度不符或异常返回 null', async () => {
        const items = [
            { index: 0, text: 'Hello' },
            { index: 3, text: 'World' },
        ];
        const aligned = await normalizeTranslationOutput(5, items, async () => ['你好', '世界']);
        assert.deepEqual(aligned, ['你好', '', '', '世界', '']);

        const mismatch = await normalizeTranslationOutput(5, items, async () => ['只有一行']);
        assert.equal(mismatch, null);

        const failed = await normalizeTranslationOutput(5, items, async () => {
            throw new Error('boom');
        });
        assert.equal(failed, null);

        const empty = await normalizeTranslationOutput(5, items, async () => ['', '']);
        assert.equal(empty, null);
    });

    it('缓存键原文由目标语言 + 原歌词全文组成', () => {
        assert.equal(buildTranslationCacheSource('abc', 'zh-CN'), 'zh-CN\nabc');
    });
});
