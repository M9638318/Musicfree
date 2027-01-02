/**
 * 局域网多设备同步播放协调器（Android-only，主 + 多从）。
 *
 * 各设备用自己的插件独立解码同一首歌；主设备持续把「曲目身份 + 播放状态 + 进度 + wall clock + 媒体音量」
 * 广播给所有已连从设备，从设备按共同时钟推算目标位置、起播对齐并在漂移超过阈值时纠偏。
 *
 * 两台设备的系统时钟未必一致（可能相差数秒），因此从设备会周期性向主设备发
 * NTP 式的四时间戳探测（ping/pong）估计「主时钟 - 本机时钟」偏移；所有目标位置推算
 * 都使用换算后的主设备时钟，绝不能用从设备本机时间直接减主设备的 wallClockMs。
 * 时钟对齐而非采样同源：实际误差受 Wi-Fi、蓝牙耳机与解码缓冲影响，通常 100～300ms。
 */
import { atom, useAtomValue } from 'jotai';

import { publishToUi } from '@/infra/uiMirror';
import {
    nativeLanSync,
    type INativeLanSync,
    type LanSyncPeer,
} from '@/native/lanSync';

import { ClockSync } from './clockSync';
import {
    clampVolume,
    expectedPositionMs,
    frameMusicItem,
    isLanSyncRole,
    parseCommand,
    songKey,
    toSyncItem,
    toSyncSong,
    type LanSyncRole,
    type StateFrame,
} from './protocol';

import type { IConfig } from '@/core/config';
import type { MusicItem } from '@/types';

export type {
    AckFrame,
    LanSyncRole,
    SetRoleFrame,
    StateFrame,
    SyncSong,
} from './protocol';
export {
    expectedPositionMs,
    parseCommand,
    toMusicItem,
    toSyncSong,
} from './protocol';

/** 起播对齐给从设备留的解码余量（ms） */
const START_LEAD_MS = 400;
/** 超过该漂移才 seek，避免频繁微调造成卡顿 */
const DRIFT_THRESHOLD_MS = 250;
/** 主设备广播周期：播放中 500ms、暂停时 1000ms */
const BROADCAST_PLAYING_MS = 500;
const BROADCAST_IDLE_MS = 1000;
/** 音量变化小于该阈值不重复写系统媒体音量 */
const VOLUME_EPSILON = 0.015;
/** 超过该时长没有收到主设备状态帧，视为连接中断过，重新接受任意 seq */
const FRAME_STALE_RESET_MS = 5000;

export interface LanSyncPlayer {
    getCurrentMusic(): MusicItem | null;
    getPlaybackState(): string;
    getProgress(): { position: number; duration: number; buffered: number };
    getPlaybackRate(): number;
    play(item?: MusicItem): Promise<void>;
    pause(): Promise<void>;
    seekTo(seconds: number): Promise<void>;
    setPlaybackRate(rate: number): Promise<void>;
}

export interface LanSyncDeps {
    config: IConfig;
    native: INativeLanSync;
    player: LanSyncPlayer;
    now?: () => number;
}

export type LanSyncStatus = 'off' | 'starting' | 'ready' | 'error';

/* atom 保持模块私有，外部经 hooks 读、经 lanSync 写 */
const roleAtom = atom<LanSyncRole>('off');
const statusAtom = atom<LanSyncStatus>('off');
const peersAtom = atom<LanSyncPeer[]>([]);
const slaveCountAtom = atom<number>(0);
const lanAvailableAtom = atom<boolean>(false);
const lastSyncAtAtom = atom<number | null>(null);
const lastDriftMsAtom = atom<number | null>(null);
/** 从设备估算的「主设备时钟 - 本机时钟」偏移；null 表示尚未校准 */
const clockOffsetMsAtom = atom<number | null>(null);
const localIdAtom = atom<string>('');
const localNameAtom = atom<string>('');

export const useLanSyncRole = () => useAtomValue(roleAtom);
export const useLanSyncStatus = () => useAtomValue(statusAtom);
export const useLanSyncPeers = () => useAtomValue(peersAtom);
export const useLanSyncSlaveCount = () => useAtomValue(slaveCountAtom);
export const useLanSyncLanAvailable = () => useAtomValue(lanAvailableAtom);
export const useLanSyncLastSyncAt = () => useAtomValue(lastSyncAtAtom);
export const useLanSyncLastDriftMs = () => useAtomValue(lastDriftMsAtom);
export const useLanSyncClockOffsetMs = () => useAtomValue(clockOffsetMsAtom);
export const useLanSyncLocalId = () => useAtomValue(localIdAtom);
export const useLanSyncLocalName = () => useAtomValue(localNameAtom);

export interface ILanSync {
    readonly available: boolean;
    setup(): void;
    dispose(): void;
    setRole(role: LanSyncRole): Promise<void>;
    /** 主设备在面板里把某台从设备提拔为主：先通知对端，再把自己退为从 */
    promotePeer(peerId: string): Promise<void>;
    getPeers(): Promise<LanSyncPeer[]>;
}

class LanSync implements ILanSync {
    readonly available: boolean;
    readonly #config: IConfig;
    readonly #native: INativeLanSync;
    readonly #player: LanSyncPlayer;
    readonly #now: () => number;

    #started = false;
    #unsubs: Array<() => void> = [];
    #role: LanSyncRole = 'off';
    #seq = 0;
    #lastFrameSeq = -1;
    /** 上一次收到状态帧的本机时刻；长时间断流后允许主设备 seq 重新从 1 开始 */
    #lastFrameAt: number | null = null;
    #lastVolume: number | null = null;
    #broadcastTimer: ReturnType<typeof setInterval> | null = null;
    #broadcastActive = false;
    #broadcasting = false;
    /** 串行化从设备的异步取词/起播/seek，杜绝旧帧覆盖新帧 */
    #applyChain: Promise<void> = Promise.resolve();

    /* ---- 从设备时钟校准 ---- */
    readonly #clock: ClockSync;

    constructor(deps: LanSyncDeps) {
        this.available = deps.native.available;
        this.#config = deps.config;
        this.#native = deps.native;
        this.#player = deps.player;
        this.#now = deps.now ?? Date.now;
        this.#clock = new ClockSync(
            {
                getDeviceId: () => this.#native.getDeviceId(),
                sendToPeer: (peerId, json) =>
                    this.#native.sendToPeer(peerId, json),
                getRole: () => this.#role,
                now: () => this.#now(),
            },
            offset => publishToUi(clockOffsetMsAtom, offset),
        );
    }

    setup(): void {
        if (!this.available || this.#started) {
            return;
        }
        this.#started = true;
        this.#unsubs.push(
            this.#native.onPeers(event => {
                publishToUi(peersAtom, event.peers);
            }),
            this.#native.onConnections(event => {
                publishToUi(slaveCountAtom, event.count);
            }),
            this.#native.onLanChange(event => {
                publishToUi(lanAvailableAtom, event.available);
            }),
            this.#native.onCommand(event => {
                this.#handleCommand(event.json).catch(() => {});
            }),
        );
        publishToUi(localIdAtom, this.#native.getDeviceId());
        publishToUi(localNameAtom, this.#native.getDisplayName());
        publishToUi(lanAvailableAtom, this.#native.isLanAvailable());

        const saved = this.#config.get('lanSync.role');
        if (isLanSyncRole(saved) && saved !== 'off') {
            this.setRole(saved).catch(() => {
                publishToUi(statusAtom, 'error');
            });
        }
    }

    dispose(): void {
        if (!this.#started) {
            return;
        }
        this.#started = false;
        this.#unsubs.forEach(u => u());
        this.#unsubs = [];
        this.#stopBroadcast();
        this.#clock.reset();
        this.#native.stop();
        publishToUi(roleAtom, 'off');
        publishToUi(statusAtom, 'off');
    }

    async setRole(role: LanSyncRole): Promise<void> {
        if (!this.available || !isLanSyncRole(role)) {
            return;
        }
        this.#role = role;
        this.#config.set('lanSync.role', role);
        publishToUi(roleAtom, role);
        // 角色切换后需要重新按新主设备的 seq 序号接受状态帧
        this.#lastFrameSeq = -1;
        this.#lastFrameAt = null;
        this.#clock.reset();
        if (role === 'off') {
            this.#stopBroadcast();
            this.#native.stop();
            publishToUi(statusAtom, 'off');
            publishToUi(slaveCountAtom, 0);
            publishToUi(lastDriftMsAtom, null);
            return;
        }
        publishToUi(statusAtom, 'starting');
        try {
            await this.#native.start(
                this.#native.getDisplayName() || 'MusicFree',
                role,
            );
            publishToUi(localIdAtom, this.#native.getDeviceId());
            publishToUi(localNameAtom, this.#native.getDisplayName());
            publishToUi(statusAtom, 'ready');
            this.#lastVolume = await this.#native.getVolume().catch(() => null);
            this.#syncBroadcastTimer();
            if (role === 'master') {
                await this.#broadcastNow();
            } else {
                this.#clock.start();
            }
        } catch (e) {
            publishToUi(statusAtom, 'error');
            throw e;
        }
    }

    async promotePeer(peerId: string): Promise<void> {
        if (this.#role !== 'master') {
            return;
        }
        await this.#native.sendToPeer(
            peerId,
            JSON.stringify({
                t: 'setRole',
                role: 'master',
                from: this.#native.getDeviceId(),
            }),
        );
        // 短暂延迟让对端先完成主设备切换，避免两边同时短暂互连
        await new Promise(resolve => setTimeout(resolve, 300));
        await this.setRole('slave');
    }

    getPeers(): Promise<LanSyncPeer[]> {
        return this.#native.getPeers();
    }

    // ---------------- 主设备广播 ----------------

    #syncBroadcastTimer(): void {
        this.#stopBroadcast();
        if (this.#role !== 'master' || !this.#started) {
            return;
        }
        const active = this.#player.getPlaybackState() === 'playing';
        this.#broadcastActive = active;
        this.#broadcastTimer = setInterval(
            () => {
                this.#broadcastNow().catch(() => {});
            },
            active ? BROADCAST_PLAYING_MS : BROADCAST_IDLE_MS,
        );
    }

    #stopBroadcast(): void {
        if (this.#broadcastTimer) {
            clearInterval(this.#broadcastTimer);
            this.#broadcastTimer = null;
        }
    }

    async #broadcastNow(): Promise<void> {
        if (this.#role !== 'master' || this.#broadcasting) {
            return;
        }
        this.#broadcasting = true;
        try {
            // 先完成异步的音量读取，再在同一时刻相邻采样进度与 wall clock，
            // 避免「取样时间」与「时间戳」之间夹着 await 造成系统性偏差。
            const volume = await this.#native.getVolume();
            const current = this.#player.getCurrentMusic();
            const progress = this.#player.getProgress();
            const state = this.#player.getPlaybackState();
            const rate = this.#player.getPlaybackRate();
            const wallClockMs = this.#now();
            const frame: StateFrame = {
                t: 'state',
                masterId: this.#native.getDeviceId(),
                song: current ? toSyncSong(current) : null,
                // 从设备必须播放同一份内容：带上完整曲目（含插件透传字段 / 内嵌音源），歌词不入帧
                music: current ? toSyncItem(current) : null,
                state,
                positionMs: Math.max(0, progress.position * 1000),
                wallClockMs,
                volume: clampVolume(volume),
                rate,
                seq: ++this.#seq,
            };
            // 播放/暂停切换时及时调整广播周期（播放中 500ms、暂停 1000ms）
            const active = state === 'playing';
            if (this.#broadcastTimer && active !== this.#broadcastActive) {
                this.#syncBroadcastTimer();
            }
            const count = await this.#native.sendState(JSON.stringify(frame));
            publishToUi(slaveCountAtom, count);
            publishToUi(lastSyncAtAtom, this.#now());
        } finally {
            this.#broadcasting = false;
        }
    }

    // ---------------- 从设备对齐 ----------------

    async #handleCommand(json: string): Promise<void> {
        const frame = parseCommand(json);
        if (!frame) {
            return;
        }
        if (frame.t === 'ping') {
            if (this.#role !== 'master') {
                return;
            }
            // 立即回 pong：t1 收到时刻、t2 发出时刻，均为本机（主设备）时钟
            const t1 = this.#now();
            const t2 = this.#now();
            this.#native
                .sendToPeer(
                    frame.id,
                    JSON.stringify({
                        t: 'pong',
                        id: this.#native.getDeviceId(),
                        to: frame.id,
                        seq: frame.seq,
                        t0: frame.t0,
                        t1,
                        t2,
                    }),
                )
                .catch(() => {});
            return;
        }
        if (frame.t === 'pong') {
            if (
                this.#role !== 'slave' ||
                frame.to !== this.#native.getDeviceId() ||
                frame.id === this.#native.getDeviceId()
            ) {
                return;
            }
            this.#clock.record(frame.t0, frame.t1, frame.t2, this.#now());
            return;
        }
        if (frame.t === 'ack') {
            if (this.#role === 'master') {
                publishToUi(
                    lastDriftMsAtom,
                    frame.measured === false || frame.clockSynced === false
                        ? null
                        : frame.driftMs,
                );
            }
            return;
        }
        if (frame.t === 'setRole') {
            if (frame.role === 'master' && this.#role === 'slave') {
                await this.setRole('master');
            } else if (frame.role === 'slave' && this.#role === 'master') {
                await this.setRole('slave');
            }
            return;
        }
        if (this.#role !== 'slave') {
            return;
        }
        if (frame.masterId === this.#native.getDeviceId()) {
            return;
        }
        const arrivedAt = this.#now();
        // 主设备重启（seq 从 1 重来）或更换主设备后，旧序号不能把新帧全部挡掉
        if (
            this.#lastFrameAt !== null &&
            arrivedAt - this.#lastFrameAt > FRAME_STALE_RESET_MS
        ) {
            this.#lastFrameSeq = -1;
        }
        // 换了主设备：新主设备的时钟体系不同，旧偏移作废并按它重新校准
        if (this.#clock.setMaster(frame.masterId)) {
            this.#lastFrameSeq = -1;
        }
        if (frame.seq <= this.#lastFrameSeq) {
            return;
        }
        this.#lastFrameSeq = frame.seq;
        this.#lastFrameAt = arrivedAt;
        this.#applyChain = this.#applyChain
            .then(async () => {
                // 首次应用状态前先校准主从时钟，避免按错误的时钟基准定位/纠偏
                await this.#clock.ensureSynced();
                await this.#applyState(frame);
            })
            .catch(() => {});
        await this.#applyChain;
    }

    /** 本机当前时刻换算到主设备时钟体系 */
    #masterNow(): number {
        return this.#clock.masterNow(this.#now());
    }

    async #applyState(frame: StateFrame): Promise<void> {
        const current = this.#player.getCurrentMusic();
        const volume = clampVolume(frame.volume);
        if (
            this.#lastVolume === null ||
            Math.abs(this.#lastVolume - volume) >= VOLUME_EPSILON
        ) {
            await this.#native.setVolume(volume);
            this.#lastVolume = volume;
        }
        if (Math.abs(this.#player.getPlaybackRate() - frame.rate) > 0.01) {
            await this.#player.setPlaybackRate(frame.rate).catch(() => {});
        }

        if (!frame.song) {
            if (current && this.#player.getPlaybackState() === 'playing') {
                await this.#player.pause();
            }
            return;
        }
        const item = frameMusicItem(frame);
        const key = songKey(frame.song);
        const sameSong =
            current != null && songKey(toSyncSong(current)) === key;
        if (!sameSong) {
            await this.#player.play(item);
            // 主设备处于暂停/停止时切歌，从设备只载入不自动出声
            if (frame.state !== 'playing') {
                await this.#player.pause();
            }
            const targetMs = expectedPositionMs(
                frame,
                this.#masterNow(),
                START_LEAD_MS,
            );
            if (targetMs > 0) {
                await this.#player.seekTo(targetMs / 1000);
            }
            // 刚切歌/起播还没有可信的稳态误差，不把它当成 0ms 上报，等下一帧实测
            publishToUi(lastDriftMsAtom, null);
            this.#sendAck(frame, targetMs, 0, false);
            return;
        }

        let positionMs = this.#player.getProgress().position * 1000;
        if (frame.state === 'playing') {
            if (this.#player.getPlaybackState() !== 'playing') {
                await this.#player.play();
                positionMs = this.#player.getProgress().position * 1000;
            }
            const targetMs = expectedPositionMs(frame, this.#masterNow(), 0);
            const driftMs = Math.round(targetMs - positionMs);
            if (Math.abs(driftMs) > DRIFT_THRESHOLD_MS) {
                await this.#player.seekTo(targetMs / 1000);
            }
            // 无论本次是否纠偏，都上报「纠偏前」实际量到的偏差；
            // 把 seek 目标值当实测值上报会永远显示 0ms，掩盖真实漂移。
            this.#sendAck(frame, positionMs, driftMs, true);
        } else {
            if (this.#player.getPlaybackState() === 'playing') {
                await this.#player.pause();
            }
            if (
                Math.abs(positionMs - frame.positionMs) >
                    DRIFT_THRESHOLD_MS * 2 &&
                frame.state !== 'stopped'
            ) {
                await this.#player.seekTo(frame.positionMs / 1000);
            }
        }
    }

    #sendAck(
        frame: StateFrame,
        positionMs: number,
        driftMs: number,
        measured: boolean,
    ): void {
        if (measured && this.#clock.synced) {
            publishToUi(lastDriftMsAtom, driftMs);
        } else {
            publishToUi(lastDriftMsAtom, null);
        }
        this.#native
            .sendToPeer(
                frame.masterId,
                JSON.stringify({
                    t: 'ack',
                    id: this.#native.getDeviceId(),
                    positionMs,
                    wallClockMs: this.#now(),
                    driftMs,
                    measured,
                    clockSynced: this.#clock.synced,
                }),
            )
            .catch(() => {});
    }
}

let impl: LanSync | null = null;

/** 单例门面；真实依赖由 app container 经 provideLanSync 注入 */
export const lanSync: ILanSync = {
    get available() {
        return impl?.available ?? false;
    },
    setup() {
        impl?.setup();
    },
    dispose() {
        impl?.dispose();
    },
    setRole(role) {
        return impl?.setRole(role) ?? Promise.resolve();
    },
    promotePeer(peerId) {
        return impl?.promotePeer(peerId) ?? Promise.resolve();
    },
    getPeers() {
        return impl?.getPeers() ?? Promise.resolve([]);
    },
};

/** 在 app container 中注入真实依赖（config / player） */
export function provideLanSync(deps: {
    config: IConfig;
    player: LanSyncPlayer;
    native?: INativeLanSync;
    now?: () => number;
}): ILanSync {
    impl?.dispose();
    impl = new LanSync({
        config: deps.config,
        player: deps.player,
        native: deps.native ?? nativeLanSync,
        now: deps.now,
    });
    return lanSync;
}
