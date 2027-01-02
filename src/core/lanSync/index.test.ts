/**
 * 局域网多设备同步：线协议解析与时钟推算、主设备广播、从设备起播/纠偏/音量同步、角色切换
 */
import {
    expectedPositionMs,
    isAckFrame,
    isSetRoleFrame,
    isStateFrame,
    parseCommand,
    toMusicItem,
    toSyncSong,
} from './protocol';

import { provideLanSync, useLanSyncRole, useLanSyncSlaveCount } from '.';

import type { LanSyncRole, StateFrame } from './protocol';
import type { INativeLanSync, LanSyncPeer } from '@/native/lanSync';
import type { MusicItem } from '@/types';

jest.mock('@/infra/uiMirror', () => {
    const { getDefaultStore } = jest.requireActual('jotai');
    return {
        publishToUi: (a: unknown, v: unknown) => getDefaultStore().set(a, v),
    };
});
jest.mock('jotai', () => {
    const actual = jest.requireActual('jotai');
    return {
        ...actual,
        useAtomValue: (a: unknown) => actual.getDefaultStore().get(a),
    };
});

type CmdListener = (e: { json: string; from: string }) => void;
type PeerListener = (e: { peers: LanSyncPeer[] }) => void;
type CountListener = (e: { count: number }) => void;
type LanListener = (e: { available: boolean }) => void;

const SONG: MusicItem = {
    platform: '示例源',
    id: 'song-1',
    title: '同一首歌',
    artist: '歌手',
    album: '专辑',
    artwork: '',
    duration: 240,
};

const PEER: LanSyncPeer = {
    id: 'peer-slave-1',
    name: '卧室手机',
    address: '192.168.1.22',
    port: 45678,
    role: 'slave',
    lastSeenMs: 1000,
};

function makeHarness(role: LanSyncRole = 'master') {
    let clock = 1_700_000_000_000;
    let current: MusicItem | null = SONG;
    let playbackState = 'playing';
    let position = 12.5;
    let rate = 1;
    let volume = 0.6;
    const sent: string[] = [];
    const peerCommands: Array<{ peerId: string; json: string }> = [];
    const listeners = {
        command: null as CmdListener | null,
        peers: null as PeerListener | null,
        connections: null as CountListener | null,
        lan: null as LanListener | null,
    };
    const configStore = new Map<string, unknown>([['lanSync.role', role]]);
    const config = {
        get: (k: string) => configStore.get(k),
        set: (k: string, v: unknown) => configStore.set(k, v),
    };
    const native: INativeLanSync = {
        available: true,
        start: jest.fn(async () => {}),
        stop: jest.fn(),
        setRole: jest.fn(async () => {}),
        getPeers: jest.fn(async () => [PEER]),
        getDeviceId: () => 'local-device',
        getDisplayName: () => '客厅手机',
        getVolume: jest.fn(async () => volume),
        setVolume: jest.fn(async v => {
            volume = v;
        }),
        sendState: jest.fn(async (json: string) => {
            sent.push(json);
            return 2;
        }),
        sendToPeer: jest.fn(async (peerId: string, json: string) => {
            peerCommands.push({ peerId, json });
        }),
        isLanAvailable: () => true,
        onPeers: cb => {
            listeners.peers = cb;
            return () => {};
        },
        onCommand: cb => {
            listeners.command = cb;
            return () => {};
        },
        onConnections: cb => {
            listeners.connections = cb;
            return () => {};
        },
        onLanChange: cb => {
            listeners.lan = cb;
            return () => {};
        },
    };
    const player = {
        getCurrentMusic: () => current,
        getPlaybackState: () => playbackState,
        getProgress: () => ({ position, duration: 240, buffered: 30 }),
        getPlaybackRate: () => rate,
        play: jest.fn(async (item?: MusicItem) => {
            if (item) {
                current = item;
            }
            playbackState = 'playing';
        }),
        pause: jest.fn(async () => {
            playbackState = 'paused';
        }),
        seekTo: jest.fn(async (sec: number) => {
            position = sec;
        }),
        setPlaybackRate: jest.fn(async (r: number) => {
            rate = r;
        }),
    };
    const api = provideLanSync({
        config: config as never,
        native,
        player,
        now: () => clock,
    });
    return {
        api,
        native,
        player,
        configStore,
        sent,
        peerCommands,
        listeners,
        setClock: (v: number) => {
            clock = v;
        },
        setCurrent: (v: MusicItem | null) => {
            current = v;
        },
        setPlaybackState: (v: string) => {
            playbackState = v;
        },
        setPosition: (v: number) => {
            position = v;
        },
        getVolume: () => volume,
        emitCommand: (json: string, from = 'remote-master') =>
            listeners.command?.({ json, from }),
    };
}

const baseFrame = (over: Partial<StateFrame> = {}): StateFrame => ({
    t: 'state',
    masterId: 'remote-master',
    song: toSyncSong(SONG),
    state: 'playing',
    positionMs: 30_000,
    wallClockMs: 1_700_000_000_000,
    volume: 0.8,
    rate: 1,
    seq: 1,
    ...over,
});

describe('lanSync 协议', () => {
    it('只接受合法的状态/角色/回执帧，忽略握手与垃圾输入', () => {
        expect(parseCommand('not json')).toBeNull();
        expect(parseCommand('{"t":"identify","id":"x"}')).toBeNull();
        expect(isStateFrame(baseFrame())).toBe(true);
        expect(isStateFrame({ ...baseFrame(), positionMs: 'bad' })).toBe(false);
        expect(
            isSetRoleFrame({ t: 'setRole', role: 'master', from: 'a' }),
        ).toBe(true);
        expect(isSetRoleFrame({ t: 'setRole', role: 'off', from: 'a' })).toBe(
            false,
        );
        expect(
            isAckFrame({
                t: 'ack',
                id: 'a',
                positionMs: 1,
                wallClockMs: 2,
                driftMs: 3,
            }),
        ).toBe(true);
    });

    it('按共同 wall clock 推算目标位置并按曲目身份还原 MusicItem', () => {
        expect(
            expectedPositionMs(
                { positionMs: 10_000, wallClockMs: 1000 },
                2500,
                400,
            ),
        ).toBe(11_900);
        const item = toMusicItem(toSyncSong(SONG));
        expect(item.platform).toBe(SONG.platform);
        expect(item.id).toBe(SONG.id);
        expect(item.duration).toBe(SONG.duration);
    });
});

describe('lanSync 协调器', () => {
    it('恢复持久化的主设备角色并广播权威状态与从设备数', async () => {
        const h = makeHarness('master');
        h.api.setup();
        await new Promise(resolve => setImmediate(resolve));
        expect(h.native.start).toHaveBeenCalledWith('客厅手机', 'master');
        expect(useLanSyncRole()).toBe('master');
        expect(useLanSyncSlaveCount()).toBe(2);
        const frame = JSON.parse(h.sent[0]!) as StateFrame;
        expect(frame.t).toBe('state');
        expect(frame.song?.id).toBe(SONG.id);
        expect(frame.positionMs).toBe(12_500);
        expect(frame.masterId).toBe('local-device');
        h.api.dispose();
    });

    it('从设备遇到不同曲目时起播并按共同时钟定位，且同步媒体音量', async () => {
        const h = makeHarness('slave');
        h.setCurrent(null);
        h.api.setup();
        await Promise.resolve();
        h.setClock(1_700_000_000_600);
        h.emitCommand(JSON.stringify(baseFrame()));
        await new Promise(resolve => setImmediate(resolve));
        expect(h.player.play).toHaveBeenCalledWith(
            expect.objectContaining({ id: SONG.id }),
        );
        expect(h.player.seekTo).toHaveBeenCalledWith(31.0);
        expect(h.native.setVolume).toHaveBeenCalledWith(0.8);
        expect(h.getVolume()).toBe(0.8);
        h.api.dispose();
    });

    it('同曲目小漂移不 seek，大漂移才纠偏；暂停帧让从设备暂停', async () => {
        const h = makeHarness('slave');
        h.api.setup();
        await Promise.resolve();
        // 30s + 600ms - 30.2s = 400ms > 250ms → 纠偏
        h.setPosition(30.2);
        h.setClock(1_700_000_000_600);
        h.emitCommand(JSON.stringify(baseFrame()));
        await new Promise(resolve => setImmediate(resolve));
        expect(h.player.seekTo).toHaveBeenCalledWith(30.6);
        (h.player.seekTo as jest.Mock).mockClear();

        // 30.5s 与目标 30.6s 差 100ms → 不纠偏
        h.setPosition(30.5);
        h.emitCommand(JSON.stringify(baseFrame({ seq: 2 })));
        await new Promise(resolve => setImmediate(resolve));
        expect(h.player.seekTo).not.toHaveBeenCalled();

        h.emitCommand(JSON.stringify(baseFrame({ seq: 3, state: 'paused' })));
        await new Promise(resolve => setImmediate(resolve));
        expect(h.player.pause).toHaveBeenCalled();
        h.api.dispose();
    });

    it('忽略过期 seq 与自身广播，并接受主设备角色指派', async () => {
        const h = makeHarness('slave');
        h.api.setup();
        await Promise.resolve();
        h.emitCommand(JSON.stringify(baseFrame({ seq: 5 })));
        await new Promise(resolve => setImmediate(resolve));
        h.emitCommand(JSON.stringify(baseFrame({ seq: 4 })));
        await new Promise(resolve => setImmediate(resolve));
        expect(h.player.seekTo).toHaveBeenCalledTimes(1);

        h.emitCommand(
            JSON.stringify({
                t: 'setRole',
                role: 'master',
                from: 'remote-master',
            }),
        );
        await new Promise(resolve => setImmediate(resolve));
        expect(useLanSyncRole()).toBe('master');
        expect(h.native.start).toHaveBeenLastCalledWith('客厅手机', 'master');
        h.api.dispose();
    });

    it('主设备面板提拔某台从设备后自己退为从设备', async () => {
        const h = makeHarness('master');
        h.api.setup();
        await Promise.resolve();
        await h.api.promotePeer(PEER.id);
        expect(h.peerCommands).toContainEqual({
            peerId: PEER.id,
            json: JSON.stringify({
                t: 'setRole',
                role: 'master',
                from: 'local-device',
            }),
        });
        expect(useLanSyncRole()).toBe('slave');
        h.api.dispose();
    });

    it('切换为 off 时停掉原生发现与广播', async () => {
        const h = makeHarness('master');
        h.api.setup();
        await Promise.resolve();
        await h.api.setRole('off');
        expect(h.native.stop).toHaveBeenCalled();
        expect(useLanSyncRole()).toBe('off');
        h.api.dispose();
    });
});
