import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import LyricManager, { type ILyricManagerDeps } from './lyricManager';
import { store, currentLyricAtom, progressAtom } from './store';

const song = (overrides: Partial<IMusic.IMusicItem> = {}): IMusic.IMusicItem =>
    ({
        platform: 'kw',
        id: '1',
        title: 'Hello',
        artist: 'Adele',
        duration: 240_000,
        ...overrides,
    }) as IMusic.IMusicItem;

function sleep(ms = 0): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeDeps(overrides: Partial<ILyricManagerDeps> = {}): ILyricManagerDeps & {
    calls: { search: Array<[string, string]>; translate: string[][]; notify: string[] };
} {
    const calls = {
        search: [] as Array<[string, string]>,
        translate: [] as string[][],
        notify: [] as string[],
    };
    const deps: ILyricManagerDeps & { calls: typeof calls } = {
        calls,
        getMeta: async () => null,
        setMeta: async () => undefined,
        getLyric: async () => ({ rawLrc: '[00:01.00]你好世界\n[00:02.00]第二行' }),
        getAutoTranslate: () => false,
        getAutoSearchLyric: () => false,
        translateLyric: async (lines) => {
            calls.translate.push(lines);
            return lines.map((l) => (l ? `译:${l}` : ''));
        },
        getSearchPlugins: () => [
            { hash: 'h-kw', platform: 'kw' },
            { hash: 'h-wy', platform: 'wy' },
        ],
        searchLyric: async (hash, query) => {
            calls.search.push([hash, query]);
            return { data: [] };
        },
        getLyricByMatch: async () => null,
        getPluginLabel: (platform) => `label:${platform}`,
        notify: (title) => calls.notify.push(title),
        ...overrides,
    };
    return deps;
}

describe('LyricManager 取词结果的先后', () => {
    it('同一首歌刷新取词后，先发出的旧请求晚到（如插件超时返回 null）不会清掉新歌词', async () => {
        let resolveOld!: (v: ILyric.ILyricSource | null) => void;
        const queue: Array<Promise<ILyric.ILyricSource | null>> = [
            new Promise((r) => (resolveOld = r)),
            Promise.resolve({ rawLrc: '[00:01.00]hi' }),
        ];
        const manager = new LyricManager(makeDeps({ getLyric: () => queue.shift()! }));
        const oldFetch = manager.fetchLyric(song());
        await sleep(1); // 让旧请求走到插件 getLyric（挂起）
        await manager.refreshLyric(song());
        assert.ok(store.get(currentLyricAtom)?.parser, '刷新后应显示新歌词');

        resolveOld(null);
        await oldFetch;
        assert.ok(store.get(currentLyricAtom)?.parser, '旧请求晚到后新歌词应保留');
    });
});

describe('外文歌词自动翻译', () => {
    it('英文歌词：全文按行翻译后回填译文，时间轴保持不变，并刷新当前歌词行', async () => {
        const deps = makeDeps({
            getAutoTranslate: () => true,
            getLyric: async () => ({
                rawLrc: '[00:01.00]Hello darkness my old friend\n[00:05.00]\n[00:08.00]I have come to talk with you again',
            }),
        });
        store.set(progressAtom, { currentTime: 5.5, duration: 240 });
        const manager = new LyricManager(deps);
        await manager.fetchLyric(song());
        assert.equal(deps.calls.translate.length, 1, '应请求翻译');
        assert.deepEqual(deps.calls.translate[0], [
            'Hello darkness my old friend',
            '',
            'I have come to talk with you again',
        ]);
        await sleep(10);
        const state = store.get(currentLyricAtom);
        assert.ok(state?.parser?.hasTranslation);
        const items = state!.parser!.getLyricItems();
        assert.deepEqual(
            items.map((i) => i.time),
            [1, 5, 8],
            '时间轴不变',
        );
        assert.equal(items[0].translation, '译:Hello darkness my old friend');
        assert.equal(items[1].translation, undefined);
        assert.equal(items[2].translation, '译:I have come to talk with you again');
        assert.equal(state?.currentLrc?.index, 1);
        assert.equal(state?.currentLrc?.translation, undefined);
    });

    it('日文歌词同样发起翻译', async () => {
        const deps = makeDeps({
            getAutoTranslate: () => true,
            getLyric: async () => ({ rawLrc: '[00:01.00]こんにちは世界\n[00:03.00]さようなら' }),
        });
        const manager = new LyricManager(deps);
        await manager.fetchLyric(song());
        await sleep(10);
        assert.equal(deps.calls.translate.length, 1);
        assert.ok(store.get(currentLyricAtom)?.parser?.getLyricItems()[0].translation);
    });

    it('中文歌词不请求翻译（本地逻辑判断，不消耗网络）', async () => {
        const deps = makeDeps({
            getAutoTranslate: () => true,
            getLyric: async () => ({
                rawLrc: '[00:01.00]故事的小黄花\n[00:03.00]从出生那年就飘着',
            }),
        });
        const manager = new LyricManager(deps);
        await manager.fetchLyric(song());
        await sleep(10);
        assert.equal(deps.calls.translate.length, 0);
        assert.equal(store.get(currentLyricAtom)?.parser?.hasTranslation, false);
    });

    it('插件自带译文时不重复翻译', async () => {
        const deps = makeDeps({
            getAutoTranslate: () => true,
            getLyric: async () => ({
                rawLrc: '[00:01.00]Hello darkness my old friend',
                translation: '[00:01.00]你好黑暗我的老朋友',
            }),
        });
        const manager = new LyricManager(deps);
        await manager.fetchLyric(song());
        await sleep(10);
        assert.equal(deps.calls.translate.length, 0);
        assert.equal(store.get(currentLyricAtom)?.parser?.hasTranslation, true);
    });

    it('设置关闭时不请求翻译', async () => {
        const deps = makeDeps({ getAutoTranslate: () => false });
        const manager = new LyricManager(deps);
        await manager.fetchLyric(song({ id: '2' }));
        await sleep(10);
        assert.equal(deps.calls.translate.length, 0);
    });

    it('翻译失败返回 null：安静保留原文，不抛错', async () => {
        const deps = makeDeps({
            getAutoTranslate: () => true,
            translateLyric: async () => null,
        });
        const manager = new LyricManager(deps);
        await manager.fetchLyric(song({ id: '3' }));
        await sleep(10);
        const state = store.get(currentLyricAtom);
        assert.ok(state?.parser);
        assert.equal(state?.parser?.hasTranslation, false);
    });

    it('切歌后旧翻译晚到：丢弃结果，不污染新歌歌词', async () => {
        let resolveA!: (v: string[] | null) => void;
        let translateCall = 0;
        const deps = makeDeps({
            getAutoTranslate: () => true,
            getLyric: async (item) =>
                item.id === 'A'
                    ? { rawLrc: '[00:01.00]Hello darkness my old friend' }
                    : { rawLrc: '[00:01.00]另一首英文歌的歌词 here' },
            translateLyric: (lines) => {
                translateCall += 1;
                if (translateCall === 1) {
                    return new Promise((r) => (resolveA = r));
                }
                return Promise.resolve(lines.map((l) => `B译:${l}`));
            },
        });
        const manager = new LyricManager(deps);
        await manager.fetchLyric(song({ id: 'A' }));
        await manager.fetchLyric(song({ id: 'B' }));
        await sleep(10);
        const parserB = store.get(currentLyricAtom)?.parser;
        assert.ok(parserB);
        const before = parserB!.getLyricItems()[0].translation;
        resolveA(['A译']);
        await sleep(10);
        assert.equal(store.get(currentLyricAtom)?.parser, parserB, '仍是 B 的解析器');
        assert.equal(parserB!.getLyricItems()[0].translation, before);
        assert.ok(!String(before).includes('A译'));
    });

    it('翻译返回期间用户关闭设置：丢弃译文', async () => {
        let auto = true;
        let resolveTranslate!: (v: string[] | null) => void;
        const deps = makeDeps({
            getAutoTranslate: () => auto,
            getLyric: async () => ({ rawLrc: '[00:01.00]Hello darkness my old friend' }),
            translateLyric: () => new Promise((r) => (resolveTranslate = r)),
        });
        const manager = new LyricManager(deps);
        await manager.fetchLyric(song({ id: 'setoff' }));
        auto = false;
        resolveTranslate(['译1', '译2']);
        await sleep(10);
        assert.equal(store.get(currentLyricAtom)?.parser?.hasTranslation, false);
    });
});

describe('歌词缺失时自动跨插件搜索', () => {
    it('默认关闭：主取词为空时不搜索', async () => {
        const deps = makeDeps({
            getLyric: async () => null,
            getAutoSearchLyric: () => false,
        });
        const manager = new LyricManager(deps);
        await manager.fetchLyric(song());
        assert.equal(deps.calls.search.length, 0);
        assert.equal(store.get(currentLyricAtom), null);
    });

    it('开启后：跳过当前插件、按顺序搜索，命中后加载并提示', async () => {
        const deps = makeDeps({
            getLyric: async () => null,
            getAutoSearchLyric: () => true,
            searchLyric: async (hash, query) => {
                deps.calls.search.push([hash, query]);
                if (hash === 'h-wy') {
                    return {
                        data: [{ platform: 'wy', id: '77', title: 'Hello', artist: 'Adele' }],
                    };
                }
                return { data: [] };
            },
            getLyricByMatch: async (match) =>
                match.platform === 'wy'
                    ? { rawLrc: '[00:01.00]Hello from wy\n[00:02.00]second line' }
                    : null,
        });
        const manager = new LyricManager(deps);
        await manager.fetchLyric(song());
        assert.deepEqual(deps.calls.search, [['h-wy', 'Hello']]);
        assert.ok(store.get(currentLyricAtom)?.parser, '应显示自动搜到的歌词');
        assert.equal(store.get(currentLyricAtom)?.parser?.getLyricItems()[0].lrc, 'Hello from wy');
        assert.equal(deps.calls.notify.length, 1);
        assert.ok(deps.calls.notify[0].includes('label:wy'));
    });

    it('用户手动关联过歌词（即使取词失败）不自动搜索，不覆盖用户选择', async () => {
        const deps = makeDeps({
            getLyric: async () => null,
            getAutoSearchLyric: () => true,
            getMeta: async () => ({
                associatedLyric: { musicItem: song({ platform: 'tx', id: 'manual' }) },
            }),
        });
        const manager = new LyricManager(deps);
        await manager.fetchLyric(song());
        assert.equal(deps.calls.search.length, 0);
        assert.equal(store.get(currentLyricAtom), null);
    });

    it('搜索期间切歌：旧搜索结果作废，不覆盖新歌歌词', async () => {
        let resolveSearch!: (v: unknown) => void;
        const deps = makeDeps({
            getLyric: async (item) =>
                item.id === 'A' ? null : { rawLrc: '[00:01.00]B 的歌词内容' },
            getAutoSearchLyric: () => true,
            searchLyric: () =>
                new Promise((r) => {
                    resolveSearch = r;
                }),
            getLyricByMatch: async () => ({ rawLrc: '[00:01.00]A 自动搜到的歌词' }),
        });
        const manager = new LyricManager(deps);
        const fetchA = manager.fetchLyric(song({ id: 'A' }));
        await sleep(5);
        await manager.fetchLyric(song({ id: 'B', title: 'B' }));
        resolveSearch({ data: [{ platform: 'wy', id: '77', title: 'B', artist: 'Adele' }] });
        await fetchA;
        await sleep(5);
        assert.equal(store.get(currentLyricAtom)?.parser?.getLyricItems()[0].lrc, 'B 的歌词内容');
    });

    it('自动搜到的歌词源不可用（空内容）时不显示、不提示', async () => {
        const deps = makeDeps({
            getLyric: async () => null,
            getAutoSearchLyric: () => true,
            searchLyric: async () => ({
                data: [{ platform: 'wy', id: '77', title: 'Hello', artist: 'Adele' }],
            }),
            getLyricByMatch: async () => ({ rawLrc: '   ' }),
        });
        const manager = new LyricManager(deps);
        await manager.fetchLyric(song());
        assert.equal(store.get(currentLyricAtom), null);
        assert.equal(deps.calls.notify.length, 0);
    });
});
