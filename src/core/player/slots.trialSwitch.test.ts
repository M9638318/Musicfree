/**
 * 试听片段自动换源：引擎实测时长远短于标称时长时，失效当前缓存并跨插件重发当前槽；
 * 同一槽只换一次，开关关 / 本地歌 / 缺标称时长都不触发
 */
const mockNative = { playWhenReady: false, stopped: false, state: 'idle' };

jest.mock('@/infra/device', () => ({ os: 'android' }));
jest.mock('@/native/audioEngine', () => ({
    audioEngine: {
        setup: jest.fn(async () => undefined),
        setAudio: jest.fn(async (_item: unknown, autoPlay: boolean) => {
            mockNative.playWhenReady = autoPlay;
            mockNative.stopped = false;
            mockNative.state = autoPlay ? 'playing' : 'paused';
        }),
        setNext: jest.fn(async () => undefined),
        reset: jest.fn(async () => undefined),
        play: jest.fn(async () => undefined),
        pause: jest.fn(async () => undefined),
        stop: jest.fn(async () => {
            mockNative.stopped = true;
            mockNative.state = 'stopped';
        }),
        getPlayWhenReady: jest.fn(
            async () => mockNative.playWhenReady && !mockNative.stopped,
        ),
        getState: jest.fn(async () => mockNative.state),
        seekTo: jest.fn(async () => undefined),
        setRate: jest.fn(async () => undefined),
        setSourceResolver: jest.fn(() => () => undefined),
        onAudioEnd: jest.fn(() => () => undefined),
        onStarted: jest.fn(() => () => undefined),
        onError: jest.fn(() => () => undefined),
        onEmbeddedArtwork: jest.fn(() => () => undefined),
        onRemote: jest.fn(() => () => undefined),
        onStateChange: jest.fn(() => () => undefined),
        onProgress: jest.fn(() => () => undefined),
    },
    AudioErrorCode: {
        Source: 'E_SOURCE',
        Unsupported: 'E_UNSUPPORTED',
        Resolve: 'E_RESOLVE',
        Decode: 'E_DECODE',
        Unknown: 'E_UNKNOWN',
    },
    isStoppedRejection: (e: unknown) =>
        (e as { code?: unknown } | null)?.code === 'E_STOPPED',
    PlaybackState: {
        Idle: 'idle',
        Playing: 'playing',
        Paused: 'paused',
        Stopped: 'stopped',
    },
    RemoteCommand: {
        Next: 'next',
        Prev: 'prev',
        Stop: 'stop',
        Play: 'play',
        Pause: 'pause',
    },
    StreamType: { Progressive: 'progressive', Hls: 'hls', Dash: 'dash' },
}));
jest.mock('@/infra/timer', () => ({
    delay: () => new Promise<void>(() => undefined),
}));
jest.mock('./sourceCache', () => ({
    sourceCacheKey: (item: { platform: string; id: string }, quality: string) =>
        `${item.platform}:${item.id}:${quality}`,
}));

import { audioEngine } from '@/native/audioEngine';
import { LOCAL_MEDIA_PLATFORM } from '@/utils/media';

import { PlayQueue } from './queue';
import { SlotController } from './slots';
import { RepeatMode } from './types';

import type { SlotHooks } from './slots';
import type { SourceResolver } from './sourceResolver';
import type { AudioItem } from '@/native/audioEngine';
import type { MusicItem } from '@/types';

const engine = audioEngine as jest.Mocked<typeof audioEngine>;

const A = {
    platform: 'demo',
    id: 'a',
    title: '曲 a',
    duration: 210_000,
} as MusicItem;

function makeController(enabled: boolean, item: MusicItem = A) {
    const queue = new PlayQueue();
    queue.replace([item]);
    const hooks: SlotHooks = {
        getRepeatMode: () => RepeatMode.Queue,
        getPreferredQuality: () => 'standard',
        stopOnError: () => false,
        onCurrentChange: jest.fn(),
        onPlaybackStarted: jest.fn(),
        onEmbeddedArtwork: jest.fn(),
        onStateChange: jest.fn(),
        onProgress: jest.fn(),
        onPauseAfterCurrentChange: jest.fn(),
        onError: jest.fn(),
        trialSwitchEnabled: () => enabled,
        onTrialSwitch: jest.fn(),
    };
    const resolve = jest.fn(async (..._args: unknown[]) => ({
        ok: true as const,
        source: {
            source: { url: 'https://demo/a.mp3' },
            streamType: 'progressive',
            quality: 'standard',
        },
    }));
    const invalidate = jest.fn();
    const controller = new SlotController({
        resolver: {
            resolve,
            similarFallbackEnabled: () => false,
        } as unknown as SourceResolver,
        cache: { getStreamType: () => undefined, invalidate } as never,
        queue,
        hooks,
    });
    return { controller, hooks, resolve, invalidate };
}

function current(): AudioItem {
    const call = engine.setAudio.mock.calls.at(-1);
    if (!call) {
        throw new Error('setAudio 未调用');
    }
    return call[0];
}

/** 模拟原生进度回调 */
async function progress(durationMs: number): Promise<void> {
    const onProgress = engine.onProgress.mock.calls.at(-1)?.[0] as
        | ((
              p: { position: number; duration: number },
              slotId: number,
          ) => Promise<void>)
        | undefined;
    const slotId = current().slotId;
    if (slotId === undefined) {
        throw new Error('current slotId 缺失');
    }
    await onProgress?.({ position: 2_000, duration: durationMs }, slotId);
    for (let i = 0; i < 30; i++) {
        await Promise.resolve();
    }
}

beforeEach(() => {
    jest.clearAllMocks();
    Object.assign(mockNative, {
        playWhenReady: false,
        stopped: false,
        state: 'idle',
    });
});

describe('试听片段自动换源', () => {
    it('实测 30 秒、标称 3 分半：失效缓存并跨插件换源，同一槽只换一次', async () => {
        const { controller, hooks, resolve, invalidate } = makeController(true);
        await controller.setup();
        await controller.play(A);
        expect(resolve).toHaveBeenCalledTimes(0);

        await progress(30_000);

        expect(engine.setAudio).toHaveBeenCalledTimes(2);
        expect(invalidate).toHaveBeenCalledTimes(1);
        expect(hooks.onTrialSwitch).toHaveBeenCalledTimes(1);
        expect(hooks.onProgress).toHaveBeenCalledTimes(1);

        const pull = engine.setSourceResolver.mock.calls.at(-1)?.[0];
        await pull?.(current());
        expect(resolve).toHaveBeenCalledWith(
            A,
            'standard',
            expect.objectContaining({
                similarOnly: true,
                allowTrialSwitch: true,
            }),
        );

        await progress(30_000);
        expect(engine.setAudio).toHaveBeenCalledTimes(2);
        expect(hooks.onTrialSwitch).toHaveBeenCalledTimes(1);
    });

    it('开关关闭时不换源', async () => {
        const { controller, hooks } = makeController(false);
        await controller.setup();
        await controller.play(A);

        await progress(30_000);

        expect(engine.setAudio).toHaveBeenCalledTimes(1);
        expect(hooks.onTrialSwitch).not.toHaveBeenCalled();
    });

    it('完整时长不误判', async () => {
        const { controller, hooks } = makeController(true);
        await controller.setup();
        await controller.play(A);

        await progress(210_000);

        expect(engine.setAudio).toHaveBeenCalledTimes(1);
        expect(hooks.onTrialSwitch).not.toHaveBeenCalled();
    });

    it('本地音乐不走试听换源', async () => {
        const local = {
            ...A,
            platform: LOCAL_MEDIA_PLATFORM,
        } as MusicItem;
        const { controller, hooks } = makeController(true, local);
        await controller.setup();
        await controller.play(local);

        await progress(30_000);

        expect(engine.setAudio).toHaveBeenCalledTimes(1);
        expect(hooks.onTrialSwitch).not.toHaveBeenCalled();
    });
});
