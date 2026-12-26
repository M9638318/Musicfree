import {
    needsTranslation,
    translationCacheKey,
    translateLyricLines,
} from './autoTranslate';

jest.mock('@/infra/timer', () => ({
    withTimeout: <T>(promise: Promise<T>, ms: number): Promise<T> => {
        let timer: ReturnType<typeof setTimeout>;
        return Promise.race([
            promise,
            new Promise<T>((_, reject) => {
                timer = setTimeout(() => reject(new Error('timeout')), ms);
            }),
        ]).finally(() => clearTimeout(timer));
    },
}));

function mockFetchResponse(body: unknown): Response {
    return {
        ok: true,
        status: 200,
        json: async () => body,
    } as Response;
}

beforeEach(() => {
    global.fetch = jest.fn();
});

describe('needsTranslation', () => {
    it('中文歌词不翻译', () => {
        expect(needsTranslation(['mbox', '我在雨中等你', '天亮了'])).toBe(
            false,
        );
    });

    it('英文与日文歌词需要翻译', () => {
        expect(needsTranslation(['Hello world', 'I miss you'])).toBe(true);
        expect(needsTranslation(['こんにちは、世界', 'さようなら'])).toBe(true);
    });

    it('纯符号或空行不翻译', () => {
        expect(needsTranslation(['', '♪', '---', '[ Instrumental ]'])).toBe(
            false,
        );
    });
});

describe('translateLyricLines', () => {
    it('英文按行对齐翻译，装饰行留空', async () => {
        (global.fetch as jest.Mock).mockResolvedValue(
            mockFetchResponse({
                fanyi: {
                    type: 'en2zh-CHS',
                    tran: '你好世界\n我一直在等你',
                },
            }),
        );
        const result = await translateLyricLines([
            'Hello world',
            '♪',
            'I have been waiting for you',
        ]);
        expect(result).toEqual(['你好世界', '', '我一直在等你']);
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(String((global.fetch as jest.Mock).mock.calls[0][0])).toContain(
            'dict.youdao.com',
        );
    });

    it('返回行数与输入不一致时放弃译文', async () => {
        (global.fetch as jest.Mock).mockResolvedValue(
            mockFetchResponse({
                fanyi: { type: 'en2zh-CHS', tran: '只有一句' },
            }),
        );
        expect(
            await translateLyricLines(['Hello world', 'I miss you']),
        ).toBeNull();
    });

    it('非拉丁语种改走腾讯交互翻译并按行返回', async () => {
        (global.fetch as jest.Mock).mockResolvedValue(
            mockFetchResponse({
                header: { ret_code: 'succ' },
                auto_translation: ['你好世界'],
            }),
        );
        const result = await translateLyricLines(['こんにちは、世界']);
        expect(result).toEqual(['你好世界']);
        expect(String((global.fetch as jest.Mock).mock.calls[0][0])).toContain(
            'transmart.qq.com',
        );
    });

    it('网络失败时安静返回 null', async () => {
        (global.fetch as jest.Mock).mockRejectedValue(new Error('offline'));
        expect(await translateLyricLines(['Hello world'])).toBeNull();
    });
});

describe('translationCacheKey', () => {
    it('同内容同目标语言得到稳定摘要，不同内容不同摘要', () => {
        expect(translationCacheKey('Hello\nWorld')).toBe(
            translationCacheKey('Hello\nWorld'),
        );
        expect(translationCacheKey('Hello\nWorld')).not.toBe(
            translationCacheKey('Hello\nThere'),
        );
    });
});
