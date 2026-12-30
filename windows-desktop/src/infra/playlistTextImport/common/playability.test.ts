import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    canPlayMusicItem,
    filterPlayableCandidates,
    isTrialMediaSource,
    withTimeoutOrNull,
    type IPlayabilityDeps,
} from './playability';

function music(partial: Partial<IMusic.IMusicItem> & { id: string }): IMusic.IMusicItem {
    return {
        platform: 'kw',
        title: '晴天',
        artist: '周杰伦',
        duration: 240_000,
        ...partial,
    } as IMusic.IMusicItem;
}

function makeDeps(overrides: Partial<IPlayabilityDeps> = {}): IPlayabilityDeps {
    return {
        supportsGetMediaSource: () => true,
        hasAnyGetMediaSource: () => true,
        getSourcePluginPlatforms: () => ['kw', 'wy', 'tx'],
        getMediaSource: async () => ({ url: 'https://cdn.example.com/song.mp3' }),
        probeAudioSize: async () => ({ totalBytes: 2_400_000, rangeSupported: true, isHls: false }),
        ...overrides,
    };
}

describe('播放可用性校验', () => {
    it('取到有效地址且探测正常 → 可播放', async () => {
        assert.equal(await canPlayMusicItem(music({ id: '1' }), makeDeps()), true);
    });

    it('所属插件取源失败时回退到其它已启用插件', async () => {
        const calls: string[] = [];
        const deps = makeDeps({
            getMediaSource: async (platform) => {
                calls.push(platform);
                if (platform === 'kw') throw new Error('failed');
                return { url: 'https://cdn.example.com/other.mp3' };
            },
        });
        assert.equal(await canPlayMusicItem(music({ id: '1' }), deps), true);
        assert.deepEqual(calls, ['kw', 'wy']);
    });

    it('所有插件都拿不到地址 → 不可播放', async () => {
        const deps = makeDeps({ getMediaSource: async () => null });
        assert.equal(await canPlayMusicItem(music({ id: '1' }), deps), false);
    });

    it('取源挂起超时 → 放弃并判不可播放，不阻断后续', async () => {
        const deps = makeDeps({
            getSourcePluginPlatforms: () => ['kw'],
            getMediaSource: () => new Promise(() => {}),
        });
        const start = Date.now();
        assert.equal(await canPlayMusicItem(music({ id: '1' }), deps, 30), false);
        assert.ok(Date.now() - start < 1000);
    });

    it('没有任何插件支持 getMediaSource 时不误杀候选', async () => {
        const deps = makeDeps({
            hasAnyGetMediaSource: () => false,
            getMediaSource: async () => null,
        });
        const items = [music({ id: '1' }), music({ id: '2' })];
        assert.deepEqual(await filterPlayableCandidates(items, deps), items);
    });

    it('插件直接给的 size 很小（30 秒试听）→ 判为试听不可播放', async () => {
        const deps = makeDeps({
            getMediaSource: async () => ({ url: 'https://cdn.example.com/a.mp3', size: 360_000 }),
        });
        assert.equal(await canPlayMusicItem(music({ id: '1' }), deps), false);
    });

    it('标称不足 2 分钟不做试听判断', async () => {
        const deps = makeDeps({
            getMediaSource: async () => ({ url: 'https://cdn.example.com/a.mp3', size: 360_000 }),
        });
        assert.equal(await canPlayMusicItem(music({ id: '1', duration: 60_000 }), deps), true);
    });

    it('HLS 地址不做 byte 探测，直接视为可播放', async () => {
        let probed = false;
        const deps = makeDeps({
            getMediaSource: async () => ({ url: 'https://cdn.example.com/hls/index.m3u8' }),
            probeAudioSize: async () => {
                probed = true;
                return null;
            },
        });
        assert.equal(await canPlayMusicItem(music({ id: '1' }), deps), true);
        assert.equal(probed, false);
    });

    it('Range 探测返回小文件 → 判为试听', async () => {
        const deps = makeDeps({
            probeAudioSize: async () => ({
                totalBytes: 360_000,
                rangeSupported: true,
                isHls: false,
            }),
        });
        assert.equal(await canPlayMusicItem(music({ id: '1' }), deps), false);
    });

    it('Range 探测超时 / 网络中断（null）→ 保守放行', async () => {
        const deps = makeDeps({ probeAudioSize: async () => null });
        assert.equal(await canPlayMusicItem(music({ id: '1' }), deps), true);
    });

    it('取源超时不受探测逻辑影响；非 http(s) 地址跳过探测', async () => {
        const deps = makeDeps({
            getMediaSource: async () => ({ url: 'file:///C:/music/a.mp3' }),
        });
        assert.equal(await canPlayMusicItem(music({ id: '1' }), deps), true);
    });

    it('filterPlayableCandidates：前几名都不可播时补查后备候选', async () => {
        const items = [1, 2, 3, 4, 5].map((id) => music({ id: String(id) }));
        const deps = makeDeps({
            getSourcePluginPlatforms: () => ['kw'],
            getMediaSource: async (_platform, item) =>
                item.id === '4' ? { url: 'https://cdn.example.com/4.mp3' } : null,
        });
        const playable = await filterPlayableCandidates(items, deps, 3);
        assert.deepEqual(
            playable.map((i) => i.id),
            ['4'],
        );
    });

    it('isTrialMediaSource：size 优先于网络探测', async () => {
        let probed = false;
        const started = await isTrialMediaSource(
            { url: 'https://cdn.example.com/a.mp3', size: 2_000_000 },
            240_000,
            {
                probeAudioSize: async () => {
                    probed = true;
                    return null;
                },
            },
        );
        assert.equal(started, false);
        assert.equal(probed, false);
    });

    it('withTimeoutOrNull：超时返回 null，异常返回 null，正常返回结果', async () => {
        assert.equal(await withTimeoutOrNull(new Promise(() => {}), 20), null);
        assert.equal(await withTimeoutOrNull(Promise.reject(new Error('x')), 50), null);
        assert.equal(await withTimeoutOrNull(Promise.resolve(7), 50), 7);
    });
});
