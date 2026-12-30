import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TrialSwitchGuard, shouldTriggerTrialSwitch } from './trialSwitch';
import { fetchWithSimilarFallback, type ISimilarSourceDeps } from './similarSource';
import { LOCAL_PLUGIN_NAME, QUALITY_KEYS } from '@common/constant';

const song = (partial: Partial<IMusic.IMusicItem> = {}): IMusic.IMusicItem =>
    ({
        platform: 'kw',
        id: '1',
        title: '晴天',
        artist: '周杰伦',
        duration: 240_000,
        ...partial,
    }) as IMusic.IMusicItem;

describe('shouldTriggerTrialSwitch 判定', () => {
    it('30 秒试听 + 4 分钟标称 + 开关开启 → 触发', () => {
        assert.equal(
            shouldTriggerTrialSwitch({
                enabled: true,
                isLocal: false,
                actualSeconds: 30,
                expectedMs: 240_000,
            }),
            true,
        );
    });

    it('开关关闭不触发', () => {
        assert.equal(
            shouldTriggerTrialSwitch({
                enabled: false,
                isLocal: false,
                actualSeconds: 30,
                expectedMs: 240_000,
            }),
            false,
        );
    });

    it('本地歌曲不触发', () => {
        assert.equal(
            shouldTriggerTrialSwitch({
                enabled: true,
                isLocal: true,
                actualSeconds: 30,
                expectedMs: 240_000,
            }),
            false,
        );
    });

    it('正常完整歌曲不触发', () => {
        assert.equal(
            shouldTriggerTrialSwitch({
                enabled: true,
                isLocal: false,
                actualSeconds: 240,
                expectedMs: 240_000,
            }),
            false,
        );
    });

    it('播放器元数据不完整（duration 为 Infinity / NaN / 0）不触发', () => {
        for (const actual of [Infinity, NaN, 0, undefined, null]) {
            assert.equal(
                shouldTriggerTrialSwitch({
                    enabled: true,
                    isLocal: false,
                    actualSeconds: actual,
                    expectedMs: 240_000,
                }),
                false,
                String(actual),
            );
        }
    });

    it('标称时长缺失不触发', () => {
        assert.equal(
            shouldTriggerTrialSwitch({
                enabled: true,
                isLocal: false,
                actualSeconds: 30,
                expectedMs: undefined,
            }),
            false,
        );
    });

    it('短歌（标称不足 2 分钟）不触发', () => {
        assert.equal(
            shouldTriggerTrialSwitch({
                enabled: true,
                isLocal: false,
                actualSeconds: 30,
                expectedMs: 60_000,
            }),
            false,
        );
    });
});

describe('TrialSwitchGuard 守门', () => {
    function setup(enabled = true) {
        let flag = enabled;
        const guard = new TrialSwitchGuard(() => flag);
        return { guard, setEnabled: (v: boolean) => (flag = v) };
    }

    it('首次检测命中 → 触发一次 retry 与提示', () => {
        const { guard } = setup();
        let retries = 0;
        let attempts = 0;
        const handled = guard.handle(song(), 1, 30, {
            onAttempt: () => (attempts += 1),
            retry: () => (retries += 1),
        });
        assert.equal(handled, true);
        assert.equal(retries, 1);
        assert.equal(attempts, 1);
    });

    it('同一次加载的重复进度回调只触发一次；换源后的新加载也不再触发（防止循环换源）', () => {
        const { guard } = setup();
        let retries = 0;
        const cb = { retry: () => (retries += 1) };
        assert.equal(guard.handle(song(), 5, 30, cb), true);
        assert.equal(guard.handle(song(), 5, 30.3, cb), false);
        // 换源后 resumeFromTruncation 复用同一 loadSeq；即使重置了加载序号，已换过的歌也不再换
        assert.equal(guard.handle(song(), 6, 30, cb), false);
        assert.equal(guard.handle(song(), 7, 29, cb), false);
        assert.equal(retries, 1);
    });

    it('切歌（reset）后另一首歌可重新触发；同一首歌手动重播也重新计一次机会', () => {
        const { guard } = setup();
        let retries = 0;
        const cb = { retry: () => (retries += 1) };
        assert.equal(guard.handle(song(), 1, 30, cb), true);
        guard.reset();
        assert.equal(guard.handle(song({ id: '2', title: '夜曲' }), 2, 30, cb), true);
        guard.reset();
        // 用户明确重播同一首：重新计机会
        assert.equal(guard.handle(song(), 3, 30, cb), true);
        assert.equal(retries, 3);
    });

    it('本地歌曲不处理', () => {
        const { guard } = setup();
        let retries = 0;
        assert.equal(
            guard.handle(song({ platform: LOCAL_PLUGIN_NAME }), 1, 30, {
                retry: () => (retries += 1),
            }),
            false,
        );
        assert.equal(retries, 0);
    });

    it('设置关闭不触发', () => {
        const { guard, setEnabled } = setup(false);
        let retries = 0;
        assert.equal(guard.handle(song(), 1, 30, { retry: () => (retries += 1) }), false);
        setEnabled(true);
        assert.equal(guard.handle(song(), 1, 30, { retry: () => (retries += 1) }), true);
        assert.equal(retries, 1);
    });

    it('用户手动切换音质后本次播放不再自动换源覆盖用户选择', () => {
        const { guard } = setup();
        let retries = 0;
        guard.markManualSelection(song());
        assert.equal(guard.handle(song(), 1, 30, { retry: () => (retries += 1) }), false);
        // 手动选择只影响这一首
        assert.equal(guard.handle(song({ id: '2' }), 2, 30, { retry: () => (retries += 1) }), true);
        assert.equal(retries, 1);
        guard.reset();
        assert.equal(guard.handle(song(), 3, 30, { retry: () => (retries += 1) }), true);
    });

    it('播放进度正常（非试听片段）不触发', () => {
        const { guard } = setup();
        let retries = 0;
        assert.equal(guard.handle(song(), 1, 240, { retry: () => (retries += 1) }), false);
        assert.equal(retries, 0);
    });
});

describe('fetchWithSimilarFallback：试听换源模式', () => {
    function deps(state: { failChangeOff: boolean; trialOn: boolean }): ISimilarSourceDeps {
        return {
            isEnabled: () => !state.failChangeOff,
            isTrialSwitchEnabled: () => state.trialOn,
            getPlugins: () => [
                { hash: 'h-kw', platform: 'kw' },
                { hash: 'h-tx', platform: 'tx' },
            ],
            search: async () => ({
                data: [{ platform: 'tx', id: '99', title: '晴天', artist: '周杰伦' }],
            }),
            getOwnSource: async () => ({
                url: 'https://kw/trial.mp3',
                origin: 'plugin',
                quality: 'standard',
            }),
            getMediaSource: async (params) =>
                params.hash === 'h-tx'
                    ? { url: 'https://tx/full.mp3', origin: 'plugin', quality: 'standard' }
                    : null,
        };
    }

    it('「播放失败时换源」关、「试听换源」开：仍会跨插件找完整版本，并标为 approximate', async () => {
        const d = deps({ failChangeOff: true, trialOn: true });
        const result = await fetchWithSimilarFallback(
            {
                hash: 'h-kw',
                musicItem: song(),
                quality: 'standard',
                qualityOrder: QUALITY_KEYS,
                qualityFallbackOrder: 'lower',
            },
            {
                allowSimilarFallback: true,
                similarOnly: true,
                trialSwitch: true,
                isStale: () => false,
            },
            d,
        );
        assert.equal(result?.url, 'https://tx/full.mp3');
        assert.equal(result?.approximate, true);
    });

    it('「试听换源」关：不换源，也没有本插件音源可取时返回 null', async () => {
        const d = deps({ failChangeOff: true, trialOn: false });
        const result = await fetchWithSimilarFallback(
            {
                hash: 'h-kw',
                musicItem: song(),
                quality: 'standard',
                qualityOrder: QUALITY_KEYS,
                qualityFallbackOrder: 'lower',
            },
            {
                allowSimilarFallback: true,
                similarOnly: true,
                trialSwitch: true,
                isStale: () => false,
            },
            d,
        );
        assert.equal(result, null);
    });

    it('本地歌曲即使试听开关开着也不换源', async () => {
        const d = deps({ failChangeOff: true, trialOn: true });
        const result = await fetchWithSimilarFallback(
            {
                hash: 'local',
                musicItem: song({ platform: LOCAL_PLUGIN_NAME }),
                quality: 'standard',
                qualityOrder: QUALITY_KEYS,
                qualityFallbackOrder: 'lower',
            },
            {
                allowSimilarFallback: true,
                similarOnly: true,
                trialSwitch: true,
                isStale: () => false,
            },
            d,
        );
        assert.equal(result, null);
    });

    it('已切歌（isStale）后不再继续找相似歌', async () => {
        const d = deps({ failChangeOff: true, trialOn: true });
        const result = await fetchWithSimilarFallback(
            {
                hash: 'h-kw',
                musicItem: song(),
                quality: 'standard',
                qualityOrder: QUALITY_KEYS,
                qualityFallbackOrder: 'lower',
            },
            {
                allowSimilarFallback: true,
                similarOnly: true,
                trialSwitch: true,
                isStale: () => true,
            },
            d,
        );
        assert.equal(result, null);
    });

    it('普通播放失败换源（非 trialSwitch）仍只受原开关控制', async () => {
        const d = deps({ failChangeOff: true, trialOn: true });
        const result = await fetchWithSimilarFallback(
            {
                hash: 'h-kw',
                musicItem: song(),
                quality: 'standard',
                qualityOrder: QUALITY_KEYS,
                qualityFallbackOrder: 'lower',
            },
            { allowSimilarFallback: true, similarOnly: true, isStale: () => false },
            d,
        );
        assert.equal(result, null, '原开关关闭时普通失败换源不生效');
    });
});
