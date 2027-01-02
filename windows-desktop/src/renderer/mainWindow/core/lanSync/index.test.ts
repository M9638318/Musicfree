/** 协调器（主从广播 / 对齐 / 变速追平）的单元测试 */
import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getDefaultStore } from 'jotai';

import { createLanSync } from './core';

type ILanSyncApi = ReturnType<typeof createLanSync>;
const activeApiRef: { current: ILanSyncApi | null } = { current: null };
import { lastDriftMsAtom, slaveCountAtom } from './store';
import type { ILanSyncNative, LanSyncPlayer, PlaybackState } from './types';
import type { ILanSyncEvent } from '@appTypes/infra/lanSync';

const store = getDefaultStore();

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

const SONG = {
    platform: 'kugou',
    id: '42',
    title: '歌名',
    artist: '歌手',
    album: '专辑',
    artwork: '',
    duration: 240,
};

interface ITestHarness {
    native: ReturnType<typeof makeNative>;
    player: ReturnType<typeof makePlayer>;
    api: ILanSyncApi;
    sent: string[];
    wall: number;
    emitCommand: (json: string, from?: string) => void;
}

function makeNative() {
    let handlers: ((e: ILanSyncEvent) => void)[] = [];
    const sent: string[] = [];
    const native: ILanSyncNative = {
        available: true,
        getDeviceId: () => 'pc-1',
        getDisplayName: () => 'DESKTOP',
        isLanAvailable: async () => true,
        start: async () => ({ id: 'pc-1', name: 'DESKTOP', lanAvailable: true }),
        stop: async () => {},
        setRole: async () => {},
        getPeers: async () => [],
        sendState: async (json) => {
            sent.push(json);
            return 1;
        },
        sendToPeer: async (_peerId, json) => {
            sent.push(json);
        },
        onEvent: (cb) => {
            handlers.push(cb);
            return () => {
                handlers = handlers.filter((h) => h !== cb);
            };
        },
    };
    return {
        native,
        sent,
        emitCommand(json: string, from = 'phone-1') {
            for (const h of [...handlers]) h({ type: 'command', json, from });
        },
        reset() {
            handlers = [];
        },
    };
}

function makePlayer() {
    let current: any = null;
    let position = 12.5;
    let state: PlaybackState = 'playing';
    let rate = 1;
    let volume = 0.6;
    let appliedSyncRate: number | null = null;
    const playedItems: any[] = [];
    const seekCalls: number[] = [];
    const player: LanSyncPlayer = {
        getCurrentMusic: () => current,
        getRawMusic: async () => current,
        getPlaybackState: () => state,
        getProgress: () => ({ position, duration: 240, buffered: 0 }),
        getProgressNow: async () => ({ position, duration: 240, buffered: 0 }),
        getPlaybackRate: () => rate,
        getVolume: () => volume,
        play: async (item) => {
            playedItems.push(item);
            current = item;
        },
        resume: async () => {
            state = 'playing';
        },
        pause: async () => {
            if (state === 'playing') state = 'paused';
        },
        seekTo: async (sec) => {
            position = sec;
            seekCalls.push(sec);
        },
        setVolume: async (v) => {
            volume = v;
        },
        setPlaybackRate: async (r) => {
            rate = r;
        },
        setSyncRate: async (r) => {
            appliedSyncRate = r;
        },
    };
    return {
        player,
        playedItems,
        seekCalls,
        getCurrent: () => current,
        setPosition: (v: number) => {
            position = v;
        },
        getPosition: () => position,
        setState: (v: PlaybackState) => {
            state = v;
        },
        getState: () => state,
        getSyncRate: () => appliedSyncRate,
        getVolume: () => volume,
    };
}

function makeHarness(): ITestHarness {
    const n = makeNative();
    const p = makePlayer();
    let wall = 1_700_000_000_000;
    const api = createLanSync({
        native: n.native,
        player: p.player,
        getSavedRole: () => 'off',
        saveRole: () => {},
        now: () => wall,
    });
    api.setup();
    activeApiRef.current = api;
    return {
        native: n,
        player: p,
        api,
        sent: n.sent,
        get wall() {
            return wall;
        },
        set wall(v: number) {
            wall = v;
        },
        emitCommand: n.emitCommand,
    };
}

function baseFrame(h: ITestHarness, patch: Record<string, unknown> = {}): Record<string, unknown> {
    const current = h.player.getCurrent();
    return {
        t: 'state',
        masterId: 'phone-1',
        song: current ? current : { ...SONG },
        state: 'playing',
        positionMs: 30_500,
        wallClockMs: h.wall,
        volume: 0.8,
        rate: 1,
        seq: 1,
        music: null,
        ...patch,
    };
}

/** 等协调器发出 ping 后立即回 pong，完成时钟校准 */
async function syncClock(h: ITestHarness): Promise<void> {
    for (let i = 0; i < 20; i += 1) {
        const ping = h.sent.map((s) => JSON.parse(s) as any).find((f) => f.t === 'ping');
        if (ping) {
            const t1 = h.wall;
            h.emitCommand(
                JSON.stringify({
                    t: 'pong',
                    id: 'phone-1',
                    to: 'pc-1',
                    seq: ping.seq,
                    t0: ping.t0,
                    t1,
                    t2: t1,
                }),
            );
            await delay(20);
            return;
        }
        await delay(10);
    }
    throw new Error('clock ping was not sent');
}

describe('lanSync coordinator', () => {
    beforeEach(() => {
        store.set(lastDriftMsAtom, null);
        store.set(slaveCountAtom, 0);
    });

    afterEach(() => {
        // 失败的用例也要停掉广播 / 时钟定时器，避免测试进程挂住
        activeApiRef.current?.dispose();
        activeApiRef.current = null;
    });

    it('主设备周期广播状态帧：身份、完整曲目（剔歌词）、进度、音量、速率', async () => {
        const h = makeHarness();
        h.player.setState('playing');
        (h.player as any).setCurrent?.();
        // 直接通过 play 载入一首歌
        await h.player.player.play({ ...SONG, rawLrc: '[00:00] x', url: 'http://a/b.mp3' });
        await h.api.setRole('master');
        await delay(60);
        const frames = h.sent.map((s) => JSON.parse(s) as any).filter((f) => f.t === 'state');
        assert.ok(frames.length >= 1);
        const frame = frames[frames.length - 1]!;
        assert.equal(frame.masterId, 'pc-1');
        assert.equal(frame.song.platform, 'kugou');
        assert.equal(frame.song.id, '42');
        assert.equal(frame.music.url, 'http://a/b.mp3');
        assert.equal(frame.music.rawLrc, undefined);
        assert.equal(frame.volume, 0.6);
        assert.equal(frame.rate, 1);
        assert.equal(frame.state, 'playing');
        assert.ok(frame.seq >= 1);
        await h.api.setRole('off');
    });

    it('从设备收到状态帧：切歌、时钟校准、起播定位并上报 ack', async () => {
        const h = makeHarness();
        await h.api.setRole('slave');
        h.emitCommand(JSON.stringify(baseFrame(h)));
        await syncClock(h);
        await delay(60);
        // 载入了主设备下发的完整曲目
        assert.equal(h.player.playedItems.length, 1);
        const item = h.player.playedItems[0];
        assert.equal(item.platform, 'kugou');
        assert.equal(item.id, '42');
        // 起播定位到目标位置：30500 + (masterNow - wallClock) + 400 ≈ 30900
        assert.ok(h.player.seekCalls.length >= 1);
        const firstSeek = h.player.seekCalls[0];
        assert.ok(Math.abs(firstSeek - 30.9) < 0.05, `seek=${firstSeek}`);
        // 刚切歌无实测值：不把 0ms 当实测上报
        assert.equal(store.get(lastDriftMsAtom), null);
        const ack = h.sent.map((s) => JSON.parse(s) as any).find((f) => f.t === 'ack');
        assert.ok(ack);
        assert.equal(ack.measured, false);
        await h.api.setRole('off');
    });

    it('从设备稳态中等偏差用变速追平，不 seek；进入死区恢复原速', async () => {
        const h = makeHarness();
        await h.api.setRole('slave');
        // 预置同一首歌（跳过切歌分支）
        await h.player.player.play({ ...SONG });
        h.player.setPosition(30.5);
        h.emitCommand(JSON.stringify(baseFrame(h)));
        await syncClock(h);
        await delay(60);

        // 主设备在 30500ms，本机落后 150ms → +3% 追平
        h.player.setPosition(30.35);
        h.emitCommand(JSON.stringify(baseFrame(h, { seq: 2, wallClockMs: h.wall })));
        await delay(60);
        assert.equal(h.player.seekCalls.length, 0);
        assert.equal(h.player.getSyncRate(), 1.03);
        assert.equal(store.get(lastDriftMsAtom), 150);

        // 追平后进入死区（偏差 10ms < 20ms 滞回下限）：恢复原速
        h.player.setPosition(30.49);
        h.emitCommand(JSON.stringify(baseFrame(h, { seq: 3, wallClockMs: h.wall })));
        await delay(60);
        assert.equal(h.player.getSyncRate(), 1);
        assert.ok(Math.abs(store.get(lastDriftMsAtom) ?? 999) <= 25);
        await h.api.setRole('off');
        assert.equal(h.player.getSyncRate(), null);
    });

    it('从设备大偏差（超过 300ms）直接 seek 一次到位', async () => {
        const h = makeHarness();
        await h.api.setRole('slave');
        await h.player.player.play({ ...SONG });
        h.player.setPosition(30.5);
        h.emitCommand(JSON.stringify(baseFrame(h)));
        await syncClock(h);
        await delay(60);
        // 主设备拖了进度条：目标 40s，本机还在 30.2s
        h.player.setPosition(30.2);
        h.emitCommand(
            JSON.stringify(baseFrame(h, { seq: 2, positionMs: 40_000, wallClockMs: h.wall })),
        );
        await delay(60);
        assert.ok(h.player.seekCalls.some((sec) => Math.abs(sec - 40) < 0.1));
        assert.equal(h.player.getSyncRate(), 1);
        await h.api.setRole('off');
    });

    it('主设备暂停时从设备跟着暂停；退出同步恢复用户偏好速率', async () => {
        const h = makeHarness();
        await h.api.setRole('slave');
        await h.player.player.play({ ...SONG });
        h.player.setPosition(30.5);
        h.emitCommand(JSON.stringify(baseFrame(h)));
        await syncClock(h);
        await delay(60);
        // 先制造 150ms 偏差进入追平
        h.player.setPosition(30.35);
        h.emitCommand(JSON.stringify(baseFrame(h, { seq: 2, wallClockMs: h.wall })));
        await delay(60);
        assert.equal(h.player.getSyncRate(), 1.03);
        // 主设备暂停 → 从设备暂停 + 清除追平
        h.emitCommand(
            JSON.stringify(baseFrame(h, { seq: 3, state: 'paused', wallClockMs: h.wall })),
        );
        await delay(60);
        assert.equal(h.player.getState(), 'paused');
        assert.equal(h.player.getSyncRate(), 1);
        await h.api.setRole('off');
        assert.equal(h.player.getSyncRate(), null);
    });

    it('主设备收到从设备 ack 时刷新偏差显示，未实测的不显示', async () => {
        const h = makeHarness();
        h.player.setState('playing');
        await h.player.player.play({ ...SONG });
        await h.api.setRole('master');
        await delay(40);
        h.emitCommand(
            JSON.stringify({
                t: 'ack',
                id: 'phone-1',
                positionMs: 30_000,
                wallClockMs: h.wall,
                driftMs: 120,
                measured: true,
                clockSynced: true,
            }),
        );
        await delay(20);
        assert.equal(store.get(lastDriftMsAtom), 120);
        h.emitCommand(
            JSON.stringify({
                t: 'ack',
                id: 'phone-1',
                positionMs: 30_000,
                wallClockMs: h.wall,
                driftMs: 120,
                measured: false,
            }),
        );
        await delay(20);
        assert.equal(store.get(lastDriftMsAtom), null);
        await h.api.setRole('off');
    });
});
