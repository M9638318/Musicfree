import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    AUTO_LYRIC_BUDGET_MS,
    AUTO_LYRIC_STEP_TIMEOUT_MS,
    hasUsableLyric,
    searchLyricAcrossPlugins,
    type IAutoLyricSearchDeps,
} from './autoLyricSearch';

const target = {
    platform: 'kw',
    id: '1',
    title: '晴天',
    artist: '周杰伦',
    alias: '',
} as unknown as IMusic.IMusicItem;

function makeDeps(overrides: Partial<IAutoLyricSearchDeps> = {}): IAutoLyricSearchDeps {
    return {
        getPlugins: () => [
            { hash: 'h-kw', platform: 'kw' },
            { hash: 'h-wy', platform: 'wy' },
            { hash: 'h-tx', platform: 'tx' },
        ],
        search: async () => ({ data: [] }),
        getLyric: async () => null,
        isStale: () => false,
        ...overrides,
    };
}

describe('hasUsableLyric', () => {
    it('结构化 lines / rawLrc / lrc 任一有内容即可用', () => {
        assert.equal(hasUsableLyric(null), false);
        assert.equal(hasUsableLyric({ rawLrc: '   ' }), false);
        assert.equal(hasUsableLyric({ rawLrc: '[00:01.00]hi' }), true);
        assert.equal(hasUsableLyric({ lrc: '[00:01.00]hi' }), true);
        assert.equal(hasUsableLyric({ lines: [{ start: 0, original: 'x' }] }), true);
    });
});

describe('searchLyricAcrossPlugins', () => {
    it('默认时限与 Android 一致：单插件 5 秒、总 15 秒', () => {
        assert.equal(AUTO_LYRIC_STEP_TIMEOUT_MS, 5000);
        assert.equal(AUTO_LYRIC_BUDGET_MS, 15000);
    });

    it('跳过当前歌曲所在插件；按顺序搜索并返回匹配到的歌词与来源', async () => {
        const searched: string[] = [];
        const result = await searchLyricAcrossPlugins(
            target,
            makeDeps({
                search: async (hash) => {
                    searched.push(hash);
                    if (hash === 'h-wy') {
                        return {
                            data: [{ platform: 'wy', id: '9', title: '晴天', artist: '周杰伦' }],
                        };
                    }
                    return { data: [] };
                },
                getLyric: async (match) => ({
                    rawLrc: `[00:01.00]歌词来自 ${match.platform}`,
                }),
            }),
        );
        assert.deepEqual(searched, ['h-wy']);
        assert.equal(result?.platform, 'wy');
        assert.ok(result?.lyric.rawLrc?.includes('wy'));
    });

    it('第一个插件搜索抛错 / 超时不会中断，继续下一个插件', async () => {
        let calls = 0;
        const result = await searchLyricAcrossPlugins(
            target,
            makeDeps({
                search: async (hash) => {
                    calls += 1;
                    if (hash === 'h-wy') throw new Error('plugin crashed');
                    if (hash === 'h-tx') {
                        return {
                            data: [{ platform: 'tx', id: '3', title: '晴天', artist: '周杰伦' }],
                        };
                    }
                    return null as any;
                },
                getLyric: async () => ({ rawLrc: '[00:01.00]tx lyric' }),
            }),
        );
        assert.equal(calls, 2);
        assert.equal(result?.platform, 'tx');
    });

    it('单个插件搜索挂起超时：跳到下一个插件', async () => {
        const start = Date.now();
        const result = await searchLyricAcrossPlugins(
            target,
            makeDeps({
                search: async (hash) => {
                    if (hash === 'h-wy') return new Promise(() => {});
                    return { data: [{ platform: 'tx', id: '3', title: '晴天', artist: '周杰伦' }] };
                },
                getLyric: async () => ({ rawLrc: '[00:01.00]tx' }),
            }),
            { stepTimeoutMs: 30, budgetMs: 500 },
        );
        assert.equal(result?.platform, 'tx');
        assert.ok(Date.now() - start < 400);
    });

    it('整次总预算耗尽（15 秒规则）后不再尝试后续插件', async () => {
        let clock = 1000;
        let searched = 0;
        const result = await searchLyricAcrossPlugins(
            target,
            makeDeps({
                now: () => clock,
                search: async () => {
                    searched += 1;
                    clock += 80; // 每次搜索消耗 80ms，模拟慢网络
                    return { data: [] };
                },
            }),
            { stepTimeoutMs: 100, budgetMs: 70 },
        );
        assert.equal(result, null);
        assert.equal(searched, 1);
    });

    it('isStale（切歌）后立即停止，不再请求任何插件', async () => {
        let searched = 0;
        let stale = false;
        const result = await searchLyricAcrossPlugins(
            target,
            makeDeps({
                isStale: () => stale,
                search: async () => {
                    searched += 1;
                    stale = true;
                    return { data: [{ platform: 'wy', id: '9', title: '晴天', artist: '周杰伦' }] };
                },
                getLyric: async () => ({ rawLrc: '[00:01.00]不该返回' }),
            }),
        );
        assert.equal(result, null);
        assert.equal(searched, 1);
    });

    it('候选不像这首歌（同名但歌手不同 / 完全不相似）时放弃', async () => {
        let lyricCalled = 0;
        const result = await searchLyricAcrossPlugins(
            target,
            makeDeps({
                search: async () => ({
                    data: [{ platform: 'wy', id: '9', title: '完全无关的歌名', artist: '别人' }],
                }),
                getLyric: async () => {
                    lyricCalled += 1;
                    return { rawLrc: '[00:01.00]x' };
                },
            }),
        );
        assert.equal(result, null);
        assert.equal(lyricCalled, 0);
    });

    it('匹配到但歌词为空 / 取词抛错：继续下一个插件', async () => {
        const result = await searchLyricAcrossPlugins(
            target,
            makeDeps({
                search: async (hash) => ({
                    data: [
                        {
                            platform: hash === 'h-wy' ? 'wy' : 'tx',
                            id: '9',
                            title: '晴天',
                            artist: '周杰伦',
                        },
                    ],
                }),
                getLyric: async (match) => {
                    if (match.platform === 'wy') throw new Error('lyric failed');
                    return { rawLrc: '[00:01.00]tx ok' };
                },
            }),
        );
        assert.equal(result?.platform, 'tx');
    });

    it('目标没有标题 / 插件列表为空 / 只有自己的插件：返回 null', async () => {
        assert.equal(
            await searchLyricAcrossPlugins(
                { ...target, title: '', alias: '' } as IMusic.IMusicItem,
                makeDeps(),
            ),
            null,
        );
        assert.equal(
            await searchLyricAcrossPlugins(target, makeDeps({ getPlugins: () => [] })),
            null,
        );
        assert.equal(
            await searchLyricAcrossPlugins(
                target,
                makeDeps({ getPlugins: () => [{ hash: 'h-kw', platform: 'kw' }] }),
            ),
            null,
        );
    });
});
