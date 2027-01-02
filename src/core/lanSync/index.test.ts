/**
 * 局域网多设备同步：线协议解析与时钟推算、主设备广播、从设备起播/纠偏/音量同步、角色切换
 */
import {
    computeClockOffset,
    expectedPositionMs,
    frameMusicItem,
    isAckFrame,
    isPingFrame,
    isPongFrame,
    isSetRoleFrame,
    isStateFrame,
    parseCommand,
    pickBestClockSample,
    toMusicItem,
    toSyncItem,
    toSyncSong,
} from './protocol';
import { effectiveRate, trimDeltaForDrift } from './trim';

import {
    provideLanSync,
    useLanSyncClockOffsetMs,
    useLanSyncLastDriftMs,
    useLanSyncRole,
    useLanSyncSlaveCount,
} from '.';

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
    /** 原生实时位置；与 500ms 镜像 position 分开，模拟镜像滞后 */
    let livePosition: number | null = null;
    let rate = 1;
    /** setSyncRate 最近一次下发的临时速率；null 表示已恢复用户偏好 */
    let syncRate: number | null = null;
    let volume = 0.6;
    const sent: string[] = [];
    const peerCommands: Array<{ peerId: string; json: string }> = [];
    /** 模拟主设备时钟比从设备本机时钟快多少（ms） */
    let masterClockSkew = 0;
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
            const cmd = JSON.parse(json) as {
                t?: string;
                id?: string;
                seq?: number;
                t0?: number;
            };
            if (cmd.t === 'ping') {
                // 模拟主设备收到 ping 后回 pong（主设备时钟 = 从设备本机时钟 + skew）
                setImmediate(() => {
                    const masterNow = clock + masterClockSkew;
                    listeners.command?.({
                        json: JSON.stringify({
                            t: 'pong',
                            id: peerId,
                            to: 'local-device',
                            seq: cmd.seq,
                            t0: cmd.t0,
                            t1: masterNow,
                            t2: masterNow,
                        }),
                        from: peerId,
                    });
                });
            }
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
        getProgressNow: jest.fn(async () => ({
            position: livePosition ?? position,
            duration: 240,
            buffered: 30,
        })),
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
            if (livePosition !== null) {
                livePosition = sec;
            }
        }),
        setPlaybackRate: jest.fn(async (r: number) => {
            rate = r;
        }),
        setSyncRate: jest.fn(async (r: number | null) => {
            syncRate = r;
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
        setMasterClockSkew: (v: number) => {
            masterClockSkew = v;
        },
        setCurrent: (v: MusicItem | null) => {
            current = v;
        },
        setPlaybackState: (v: string) => {
            playbackState = v;
        },
        setPosition: (v: number) => {
            position = v;
            if (livePosition !== null) {
                livePosition = v;
            }
        },
        setLivePosition: (v: number | null) => {
            livePosition = v;
        },
        getVolume: () => volume,
        getSyncRate: () => syncRate,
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

    it('四时间戳估算主从时钟偏移与往返耗时，并取最优样本', () => {
        // 从设备时钟比主设备慢 2000ms，网络往返 20ms（对称 10ms）
        const sample = computeClockOffset(1000, 3010, 3010, 1020);
        expect(sample.rttMs).toBe(20);
        expect(sample.offsetMs).toBe(2000);
        // 时钟一致时偏移为 0
        expect(computeClockOffset(1000, 1005, 1005, 1010).offsetMs).toBe(0);
        // 选往返耗时最小的样本
        const best = pickBestClockSample([
            { rttMs: 120, offsetMs: 2060 },
            { rttMs: 8, offsetMs: 2000 },
            { rttMs: 30, offsetMs: 1990 },
        ]);
        expect(best?.offsetMs).toBe(2000);
        expect(pickBestClockSample([])).toBeNull();
    });

    it('解析时钟探测与应答帧', () => {
        const ping = { t: 'ping', id: 'slave-1', seq: 3, t0: 100 };
        const pong = {
            t: 'pong',
            id: 'master-1',
            to: 'slave-1',
            seq: 3,
            t0: 100,
            t1: 2100,
            t2: 2100,
        };
        expect(isPingFrame(ping)).toBe(true);
        expect(isPingFrame({ ...ping, t0: 'bad' })).toBe(false);
        expect(isPongFrame(pong)).toBe(true);
        expect(isPongFrame({ ...pong, to: '' })).toBe(false);
        expect(parseCommand(JSON.stringify(ping))?.t).toBe('ping');
        expect(parseCommand(JSON.stringify(pong))?.t).toBe('pong');
    });

    it('完整曲目随帧下发时剥离歌词并还原插件私有字段', () => {
        const full: MusicItem = {
            ...SONG,
            url: 'https://cdn.example.com/a.mp3',
            source: { high: { url: 'https://cdn.example.com/a-hi.mp3' } },
            customTag: 'plugin-private',
            lyric: { lrc: 'line1' },
        };
        const stripped = toSyncItem(full);
        expect(stripped.lyric).toBeUndefined();
        expect(stripped.url).toBe('https://cdn.example.com/a.mp3');
        const restored = frameMusicItem({
            song: toSyncSong(full),
            music: JSON.parse(JSON.stringify(stripped)) as MusicItem,
        });
        expect(restored.customTag).toBe('plugin-private');
        expect(restored.source?.high?.url).toBe(
            'https://cdn.example.com/a-hi.mp3',
        );
        expect(restored.title).toBe(SONG.title);
        // 身份不一致或缺少 music 时回退基础字段
        const fallback = frameMusicItem({
            song: toSyncSong(full),
            music: { ...SONG, id: 'other-song', customTag: 'x' },
        });
        expect(fallback.id).toBe(SONG.id);
        expect(fallback.customTag).toBeUndefined();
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
        await new Promise(resolve => setTimeout(resolve, 60));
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
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(h.player.seekTo).toHaveBeenCalledWith(30.6);
        (h.player.seekTo as jest.Mock).mockClear();

        // 30.5s 与目标 30.6s 差 100ms → 不纠偏
        h.setPosition(30.5);
        h.emitCommand(JSON.stringify(baseFrame({ seq: 2 })));
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(h.player.seekTo).not.toHaveBeenCalled();

        h.emitCommand(JSON.stringify(baseFrame({ seq: 3, state: 'paused' })));
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(h.player.pause).toHaveBeenCalled();
        h.api.dispose();
    });

    it('忽略过期 seq 与自身广播，并接受主设备角色指派', async () => {
        const h = makeHarness('slave');
        h.api.setup();
        await Promise.resolve();
        h.emitCommand(JSON.stringify(baseFrame({ seq: 5 })));
        await new Promise(resolve => setTimeout(resolve, 60));
        h.emitCommand(JSON.stringify(baseFrame({ seq: 4 })));
        await new Promise(resolve => setTimeout(resolve, 60));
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

    it('主设备时钟比从设备快 2 秒时先校准时钟，再按正确位置起播', async () => {
        const h = makeHarness('slave');
        h.setMasterClockSkew(2_000);
        h.setCurrent(null);
        h.api.setup();
        await Promise.resolve();
        // 本机时钟比主设备慢 2 秒：wall=T 对应本机 T-2000；再过去 600ms
        h.setClock(1_700_000_000_000 - 2_000 + 600);
        h.emitCommand(JSON.stringify(baseFrame()));
        await new Promise(resolve => setTimeout(resolve, 60));
        // 未校准时会算成 30 + (T-1400-T) + 400 = 29.0s；校准后 30 + 600 + 400 = 31.0s
        expect(useLanSyncClockOffsetMs()).toBe(2_000);
        expect(h.player.seekTo).toHaveBeenCalledWith(31.0);
        h.api.dispose();
    });

    it('主设备响应从设备的时钟探测，返回主设备时钟的 t1/t2', async () => {
        const h = makeHarness('master');
        h.api.setup();
        await Promise.resolve();
        h.emitCommand(
            JSON.stringify({ t: 'ping', id: 'peer-slave-1', seq: 7, t0: 123 }),
        );
        await new Promise(resolve => setImmediate(resolve));
        const pong = h.peerCommands
            .map(c => JSON.parse(c.json) as Record<string, unknown>)
            .find(c => c.t === 'pong');
        expect(pong).toMatchObject({
            t: 'pong',
            id: 'local-device',
            to: 'peer-slave-1',
            seq: 7,
            t0: 123,
        });
        expect(typeof pong?.t1).toBe('number');
        expect(typeof pong?.t2).toBe('number');
        h.api.dispose();
    });

    it('纠偏时上报的是实测偏差而不是 seek 后的 0ms', async () => {
        const h = makeHarness('slave');
        h.api.setup();
        await Promise.resolve();
        h.setPosition(30.2);
        h.setClock(1_700_000_000_600);
        h.emitCommand(JSON.stringify(baseFrame()));
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(h.player.seekTo).toHaveBeenCalledWith(30.6);
        expect(useLanSyncLastDriftMs()).toBe(400);
        const ack = h.peerCommands
            .map(c => JSON.parse(c.json) as Record<string, unknown>)
            .find(c => c.t === 'ack');
        expect(ack).toMatchObject({
            t: 'ack',
            driftMs: 400,
            measured: true,
            clockSynced: true,
        });
        h.api.dispose();
    });

    it('从设备用主设备下发的完整曲目信息播放，且暂停切歌时不自动出声', async () => {
        const h = makeHarness('slave');
        h.setCurrent(null);
        h.api.setup();
        await Promise.resolve();
        h.setClock(1_700_000_000_600);
        const full: MusicItem = {
            ...SONG,
            url: 'https://cdn.example.com/private.mp3',
            pluginExtra: 'keep-me',
        };
        h.emitCommand(
            JSON.stringify(
                baseFrame({ music: toSyncItem(full), state: 'paused' }),
            ),
        );
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(h.player.play).toHaveBeenCalledWith(
            expect.objectContaining({
                id: SONG.id,
                url: 'https://cdn.example.com/private.mp3',
                pluginExtra: 'keep-me',
            }),
        );
        expect(h.player.pause).toHaveBeenCalled();
        h.api.dispose();
    });

    it('断流超时或更换主设备后重新接受主设备从 1 开始的 seq', async () => {
        const h = makeHarness('slave');
        h.api.setup();
        await Promise.resolve();
        h.emitCommand(
            JSON.stringify(baseFrame({ seq: 100, masterId: 'old-master' })),
        );
        await new Promise(resolve => setTimeout(resolve, 60));
        (h.player.seekTo as jest.Mock).mockClear();
        // 旧主设备的低序号帧被忽略
        h.emitCommand(JSON.stringify(baseFrame({ seq: 2 })));
        await new Promise(resolve => setImmediate(resolve));
        expect(h.player.seekTo).not.toHaveBeenCalled();
        // 新主设备 seq 从 1 开始：能正常跟随并重新校准时钟
        h.setMasterClockSkew(1_500);
        h.setClock(1_700_000_000_600);
        h.emitCommand(
            JSON.stringify(baseFrame({ seq: 1, masterId: 'new-master' })),
        );
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(h.player.seekTo).toHaveBeenCalledWith(30.6);
        expect(useLanSyncClockOffsetMs()).toBe(1_500);
        h.api.dispose();
    });

    it('进度镜像滞后时按原生实时位置判断，不误触发 seek', async () => {
        const h = makeHarness('slave');
        h.api.setup();
        await Promise.resolve();
        // 镜像还停在 12.5s，实时位置已到 30.05s，目标 30.2s → 实际只差 150ms
        h.setPosition(12.5);
        h.setLivePosition(30.05);
        h.setClock(1_700_000_000_200);
        h.emitCommand(JSON.stringify(baseFrame()));
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(h.player.seekTo).not.toHaveBeenCalled();
        expect(useLanSyncLastDriftMs()).toBe(150);
        const ack = h.peerCommands
            .map(c => JSON.parse(c.json) as Record<string, unknown>)
            .find(c => c.t === 'ack');
        expect(ack).toMatchObject({ measured: true, driftMs: 150 });
        h.api.dispose();
    });

    it('纠偏后冷却期内不重复 seek，冷却结束才允许再次纠偏', async () => {
        const h = makeHarness('slave');
        h.api.setup();
        await Promise.resolve();
        h.setClock(1_700_000_000_600);
        h.emitCommand(JSON.stringify(baseFrame()));
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(h.player.seekTo).toHaveBeenCalledTimes(1);
        (h.player.seekTo as jest.Mock).mockClear();

        // 冷却期内即使偏差 600ms 也不再 seek（例如流媒体还在重新缓冲）
        h.setPosition(30.0);
        h.emitCommand(JSON.stringify(baseFrame({ seq: 2 })));
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(h.player.seekTo).not.toHaveBeenCalled();

        // 超过冷却时间后恢复纠偏
        h.setClock(1_700_000_003_600);
        h.setPosition(33.0);
        h.emitCommand(JSON.stringify(baseFrame({ seq: 3 })));
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(h.player.seekTo).toHaveBeenCalledWith(33.6);
        h.api.dispose();
    });

    it('从设备处于缓冲/加载中不 seek、不重复 play，也不上报虚假的稳态偏差', async () => {
        const h = makeHarness('slave');
        h.api.setup();
        await Promise.resolve();
        h.setPlaybackState('buffering');
        h.setPosition(20);
        h.setClock(1_700_000_000_600);
        h.emitCommand(JSON.stringify(baseFrame()));
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(h.player.seekTo).not.toHaveBeenCalled();
        expect(h.player.play).not.toHaveBeenCalled();
        const ack = h.peerCommands
            .map(c => JSON.parse(c.json) as Record<string, unknown>)
            .find(c => c.t === 'ack');
        expect(ack).toMatchObject({ measured: false });
        expect(useLanSyncLastDriftMs()).toBeNull();
        h.api.dispose();
    });

    it('主设备广播使用原生实时进度，不把 500ms 镜像滞后写进时间戳', async () => {
        const h = makeHarness('master');
        h.api.setup();
        await Promise.resolve();
        (h.sent as string[]).length = 0;
        h.setPosition(12.5);
        h.setLivePosition(20.0);
        // 把角色重设为 master 会立即广播一次
        await h.api.setRole('master');
        const frame = JSON.parse(h.sent[h.sent.length - 1]!) as StateFrame;
        expect(frame.positionMs).toBe(20_000);
        h.api.dispose();
    });

    it('变速追平：偏差按比例换算速率偏移，带迟滞避免在死区边界反复开关', () => {
        // 死区内不动
        expect(trimDeltaForDrift(30, false)).toBe(0);
        expect(trimDeltaForDrift(-30, false)).toBe(0);
        // 期望 3 秒追平：偏移 = 偏差 / 3000，最大 3%
        expect(trimDeltaForDrift(60, false)).toBeCloseTo(0.02, 5);
        expect(trimDeltaForDrift(150, false)).toBeCloseTo(0.03, 5);
        expect(trimDeltaForDrift(600, false)).toBeCloseTo(0.03, 5);
        expect(trimDeltaForDrift(-150, false)).toBeCloseTo(-0.03, 5);
        // 迟滞：已在追平时要降到 20ms 以内才停，30ms（滞回区）仍继续
        expect(trimDeltaForDrift(30, true)).toBeCloseTo(0.01, 5);
        expect(trimDeltaForDrift(20, true)).toBe(0);
        // 有效速率保留 3 位小数并限幅
        expect(effectiveRate(1, 0.03)).toBe(1.03);
        expect(effectiveRate(1.2, -0.03)).toBe(1.17);
        expect(effectiveRate(2, 0.03)).toBe(2);
        expect(effectiveRate(0.5, -0.03)).toBe(0.5);
    });

    it('中等偏差不 seek，改用 ±3% 变速逐帧收敛到 20ms 内后恢复原速，且不改用户偏好速率', async () => {
        const h = makeHarness('slave');
        h.api.setup();
        await Promise.resolve();
        const baseWall = 1_700_000_000_000;
        let clock = baseWall + 500; // 主设备位置 30.5s
        let pos = 30.35; // 落后 150ms
        let applied = 1;
        (h.player.setSyncRate as jest.Mock).mockImplementation(
            async (r: number | null) => {
                applied = r ?? 1;
            },
        );
        h.setClock(clock);
        h.setPosition(pos);
        h.emitCommand(JSON.stringify(baseFrame({ seq: 1 })));
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(h.player.seekTo).not.toHaveBeenCalled();
        expect(h.player.setSyncRate).toHaveBeenCalledWith(1.03);
        expect(h.player.getPlaybackRate()).toBe(1);
        expect(useLanSyncLastDriftMs()).toBe(150);

        for (let i = 2; i <= 14; i += 1) {
            clock += 500;
            pos += 0.5 * applied;
            h.setClock(clock);
            h.setPosition(pos);
            h.emitCommand(JSON.stringify(baseFrame({ seq: i })));
            await new Promise(resolve => setTimeout(resolve, 60));
        }
        expect(h.player.seekTo).not.toHaveBeenCalled();
        // 进入死区并恢复原速
        expect(Math.abs(useLanSyncLastDriftMs() ?? 999)).toBeLessThanOrEqual(
            25,
        );
        expect(applied).toBe(1);
        // setPlaybackRate 从未被同步调用（用户偏好不被 1.03 污染）
        expect(h.player.setPlaybackRate).not.toHaveBeenCalled();
        h.api.dispose();
    });

    it('从设备超前时反向减速追平', async () => {
        const h = makeHarness('slave');
        h.api.setup();
        await Promise.resolve();
        h.setPosition(30.65);
        h.setClock(1_700_000_000_500);
        h.emitCommand(JSON.stringify(baseFrame()));
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(h.player.seekTo).not.toHaveBeenCalled();
        expect(h.getSyncRate()).toBe(0.97);
        expect(useLanSyncLastDriftMs()).toBe(-150);
        h.api.dispose();
    });

    it('冷却期内大偏差用变速追平，主设备自身变速时叠加而不是覆盖', async () => {
        const h = makeHarness('slave');
        h.api.setup();
        await Promise.resolve();
        h.setClock(1_700_000_000_600);
        h.setPosition(30.2);
        h.emitCommand(JSON.stringify(baseFrame()));
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(h.player.seekTo).toHaveBeenCalledWith(30.6);
        (h.player.seekTo as jest.Mock).mockClear();

        // 冷却期内再次落后 600ms：不再 seek，改用 +3% 追平
        h.setPosition(30.0);
        h.emitCommand(JSON.stringify(baseFrame({ seq: 2 })));
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(h.player.seekTo).not.toHaveBeenCalled();
        expect(h.getSyncRate()).toBe(1.03);

        // 主设备切到 1.2x：从设备跟随 1.2x 并叠加追平偏移
        h.emitCommand(JSON.stringify(baseFrame({ seq: 3, rate: 1.2 })));
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(h.getSyncRate()).toBe(1.23);

        // 主设备切回 1.0x 且偏差仍在死区内：速率回到 1.0x
        h.setPosition(30.58);
        h.emitCommand(JSON.stringify(baseFrame({ seq: 4, rate: 1 })));
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(h.getSyncRate()).toBe(1);
        h.api.dispose();
    });

    it('暂停时清除追平变速，退出同步时恢复用户偏好速率', async () => {
        const h = makeHarness('slave');
        h.api.setup();
        await Promise.resolve();
        h.setPosition(30.35);
        h.setClock(1_700_000_000_500);
        h.emitCommand(JSON.stringify(baseFrame()));
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(h.getSyncRate()).toBe(1.03);

        h.emitCommand(JSON.stringify(baseFrame({ seq: 2, state: 'paused' })));
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(h.player.pause).toHaveBeenCalled();
        expect(h.getSyncRate()).toBe(1);
        expect(h.player.getPlaybackRate()).toBe(1);

        // 再次进入追平后关闭同步，应恢复到用户偏好（传 null）
        h.setPlaybackState('playing');
        h.setPosition(30.35);
        h.setClock(1_700_000_001_500);
        h.emitCommand(
            JSON.stringify(
                baseFrame({ seq: 3, wallClockMs: 1_700_000_001_000 }),
            ),
        );
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(h.getSyncRate()).toBe(1.03);
        await h.api.setRole('off');
        expect(h.player.setSyncRate).toHaveBeenLastCalledWith(null);
        expect(h.player.getPlaybackRate()).toBe(1);
        h.api.dispose();
    });
});
