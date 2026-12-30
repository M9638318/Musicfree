import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    createAggregatedSearcher,
    matchOneTrack,
    toSearchItems,
    verifyTrackMatch,
    type IMatchRunnerDeps,
} from './matchRunner';
import type { IPlayabilityDeps } from '../common/playability';

function music(
    partial: Partial<IMusic.IMusicItem> & { id: string; title: string },
): IMusic.IMusicItem {
    return { platform: 'kw', artist: '', duration: 240_000, ...partial } as IMusic.IMusicItem;
}

function playableDeps(overrides: Partial<IPlayabilityDeps> = {}): IPlayabilityDeps {
    return {
        supportsGetMediaSource: () => true,
        hasAnyGetMediaSource: () => true,
        getSourcePluginPlatforms: () => ['kw', 'tx'],
        getMediaSource: async () => ({ url: 'https://cdn.example.com/a.mp3' }),
        probeAudioSize: async () => ({ totalBytes: 2_400_000, rangeSupported: true, isHls: false }),
        ...overrides,
    };
}

describe('toSearchItems', () => {
    it('只接受 data 为数组的结果，畸形结果一律当空', () => {
        assert.deepEqual(toSearchItems({ data: [{ a: 1 }, { b: 2 }] }), [{ a: 1 }, { b: 2 }]);
        assert.deepEqual(toSearchItems({ data: null }), []);
        assert.deepEqual(toSearchItems(null), []);
        assert.deepEqual(toSearchItems('x'), []);
    });
});

describe('createAggregatedSearcher', () => {
    it('并发搜索多个插件并合并；单个插件抛错 / 超时只丢弃自己的结果', async () => {
        const search = createAggregatedSearcher(
            ['p1', 'p2', 'p3'],
            async (hash, query) => {
                if (hash === 'p1')
                    return { data: [music({ id: '1', title: query, platform: 'p1' })] };
                if (hash === 'p2') throw new Error('plugin crashed');
                return new Promise(() => {});
            },
            40,
        );
        const items = await search('晴天 周杰伦');
        assert.equal(items.length, 1);
        assert.equal((items[0] as IMusic.IMusicItem).platform, 'p1');
    });
});

describe('verifyTrackMatch', () => {
    it('自动匹配的候选都不可播时降级为 missing，但保留打分候选供人工改选', async () => {
        const result = await verifyTrackMatch(
            { lineNumber: 1, title: '晴天', artist: '周杰伦' },
            [music({ id: '1', title: '晴天', artist: '周杰伦' })],
            playableDeps({
                getMediaSource: async () => null,
                getSourcePluginPlatforms: () => ['kw'],
            }),
        );
        assert.equal(result.status, 'missing');
        assert.equal(result.candidates.length, 1);
        assert.equal(result.candidates[0].score, 1);
        assert.equal(result.selected, undefined);
    });

    it('最高分候选是试听片段时自动降级到下一首完整版', async () => {
        const result = await verifyTrackMatch(
            { lineNumber: 1, title: '晴天', artist: '周杰伦' },
            [
                music({ id: 'trial', title: '晴天', artist: '周杰伦', platform: 'kw' }),
                music({ id: 'full', title: '晴天', artist: '周杰伦', platform: 'tx' }),
            ],
            playableDeps({
                getSourcePluginPlatforms: () => ['kw', 'tx'],
                getMediaSource: async (_platform, item) =>
                    item.id === 'trial'
                        ? { url: 'https://cdn.example.com/a.mp3', size: 360_000 }
                        : { url: 'https://cdn.example.com/full.mp3', size: 2_880_000 },
            }),
        );
        assert.equal(result.status, 'matched');
        assert.equal(result.selected?.id, 'full');
        assert.equal(result.candidates.length, 2);
    });
});

describe('matchOneTrack', () => {
    it('先搜「歌名 歌手」，命中后不再补搜纯歌名', async () => {
        const queries: string[] = [];
        const deps: IMatchRunnerDeps = {
            search: async (query) => {
                queries.push(query);
                return [music({ id: '1', title: '晴天', artist: '周杰伦' })];
            },
            getPlayabilityDeps: () => playableDeps(),
        };
        const result = await matchOneTrack(
            { lineNumber: 1, title: '晴天', artist: '周杰伦' },
            deps,
        );
        assert.equal(result.status, 'matched');
        assert.deepEqual(queries, ['晴天 周杰伦']);
    });

    it('首次未自动匹配时用纯歌名补搜并重新判定', async () => {
        const queries: string[] = [];
        const deps: IMatchRunnerDeps = {
            search: async (query) => {
                queries.push(query);
                if (query.includes('周杰伦')) {
                    return [music({ id: 'wrong', title: '晴天', artist: '别人' })];
                }
                return [music({ id: 'right', title: '晴天', artist: '周杰伦' })];
            },
            getPlayabilityDeps: () => playableDeps(),
        };
        const result = await matchOneTrack(
            { lineNumber: 1, title: '晴天', artist: '周杰伦' },
            deps,
        );
        assert.equal(result.status, 'matched');
        assert.equal(result.selected?.id, 'right');
        assert.deepEqual(queries, ['晴天 周杰伦', '晴天']);
    });

    it('搜索全部失败（抛错）时返回 missing 而不是把异常抛给后台任务', async () => {
        const deps: IMatchRunnerDeps = {
            search: async () => {
                throw new Error('network down');
            },
            getPlayabilityDeps: () => playableDeps(),
        };
        const result = await matchOneTrack(
            { lineNumber: 1, title: '晴天', artist: '周杰伦' },
            deps,
        );
        assert.equal(result.status, 'missing');
        assert.deepEqual(result.candidates, []);
    });

    it('纯歌名曲目即使完全一致也只进入待确认（无歌手信息需人工确认）', async () => {
        const deps: IMatchRunnerDeps = {
            search: async () => [music({ id: '1', title: '晴天', artist: '周杰伦' })],
            getPlayabilityDeps: () => playableDeps(),
        };
        const result = await matchOneTrack({ lineNumber: 5, title: '晴天' }, deps);
        assert.equal(result.status, 'review');
        assert.equal(result.track.lineNumber, 5);
    });
});
