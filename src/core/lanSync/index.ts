/**
 * 局域网多设备同步播放协调器（Android-only，主 + 多从）。
 *
 * 各设备用自己的插件独立解码同一首歌；主设备持续把「曲目身份 + 播放状态 + 进度 + wall clock + 媒体音量」
 * 广播给所有已连从设备，从设备按共同时钟推算目标位置、起播对齐并在漂移超过阈值时纠偏。
 * 时钟对齐而非采样同源：实际误差受 Wi-Fi、蓝牙耳机与解码缓冲影响，通常 100～300ms。
 */
import { atom, useAtomValue } from 'jotai';

import { publishToUi } from '@/infra/uiMirror';
import {
    nativeLanSync,
    type INativeLanSync,
    type LanSyncPeer,
} from '@/native/lanSync';

import {
    clampVolume,
    expectedPositionMs,
    isLanSyncRole,
    parseCommand,
    songKey,
    toMusicItem,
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
const localIdAtom = atom<string>('');
const localNameAtom = atom<string>('');

export const useLanSyncRole = () => useAtomValue(roleAtom);
export const useLanSyncStatus = () => useAtomValue(statusAtom);
export const useLanSyncPeers = () => useAtomValue(peersAtom);
export const useLanSyncSlaveCount = () => useAtomValue(slaveCountAtom);
export const useLanSyncLanAvailable = () => useAtomValue(lanAvailableAtom);
export const useLanSyncLastSyncAt = () => useAtomValue(lastSyncAtAtom);
export const useLanSyncLastDriftMs = () => useAtomValue(lastDriftMsAtom);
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
    #lastVolume: number | null = null;
    #broadcastTimer: ReturnType<typeof setInterval> | null = null;
    #broadcasting = false;
    /** 串行化从设备的异步取词/起播/seek，杜绝旧帧覆盖新帧 */
    #applyChain: Promise<void> = Promise.resolve();

    constructor(deps: LanSyncDeps) {
        this.available = deps.native.available;
        this.#config = deps.config;
        this.#native = deps.native;
        this.#player = deps.player;
        this.#now = deps.now ?? Date.now;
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
            }
        } catch {
            publishToUi(statusAtom, 'error');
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
            const current = this.#player.getCurrentMusic();
            const progress = this.#player.getProgress();
            const volume = await this.#native.getVolume();
            const frame: StateFrame = {
                t: 'state',
                masterId: this.#native.getDeviceId(),
                song: current ? toSyncSong(current) : null,
                state: this.#player.getPlaybackState(),
                positionMs: Math.max(0, progress.position * 1000),
                wallClockMs: this.#now(),
                volume: clampVolume(volume),
                rate: this.#player.getPlaybackRate(),
                seq: ++this.#seq,
            };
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
        if (frame.t === 'ack') {
            if (this.#role === 'master') {
                publishToUi(lastDriftMsAtom, frame.driftMs);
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
        if (frame.seq <= this.#lastFrameSeq) {
            return;
        }
        this.#lastFrameSeq = frame.seq;
        this.#applyChain = this.#applyChain
            .then(() => this.#applyState(frame))
            .catch(() => {});
        await this.#applyChain;
    }

    async #applyState(frame: StateFrame): Promise<void> {
        const now = this.#now();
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
        const item = toMusicItem(frame.song);
        const key = songKey(frame.song);
        const sameSong =
            current != null && songKey(toSyncSong(current)) === key;
        if (!sameSong) {
            await this.#player.play(item);
            const targetMs = expectedPositionMs(
                frame,
                this.#now(),
                START_LEAD_MS,
            );
            if (targetMs > 0) {
                await this.#player.seekTo(targetMs / 1000);
            }
            this.#sendAck(frame, targetMs, now);
            return;
        }

        const progress = this.#player.getProgress();
        const positionMs = progress.position * 1000;
        if (frame.state === 'playing') {
            if (this.#player.getPlaybackState() !== 'playing') {
                await this.#player.play();
            }
            const targetMs = expectedPositionMs(frame, this.#now(), 0);
            const driftMs = targetMs - positionMs;
            if (Math.abs(driftMs) > DRIFT_THRESHOLD_MS) {
                await this.#player.seekTo(targetMs / 1000);
            }
            this.#sendAck(
                frame,
                Math.abs(driftMs) > DRIFT_THRESHOLD_MS ? targetMs : positionMs,
                now,
            );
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

    #sendAck(frame: StateFrame, positionMs: number, nowMs: number): void {
        const driftMs = Math.round(
            expectedPositionMs(frame, nowMs, 0) - positionMs,
        );
        publishToUi(lastDriftMsAtom, driftMs);
        this.#native
            .sendToPeer(
                frame.masterId,
                JSON.stringify({
                    t: 'ack',
                    id: this.#native.getDeviceId(),
                    positionMs,
                    wallClockMs: nowMs,
                    driftMs,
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
