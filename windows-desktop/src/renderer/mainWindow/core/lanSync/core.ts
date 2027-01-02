/**
 * 局域网多设备同步播放协调器核心（纯模块：不 import IPC 桥与播放器适配器，便于单测）。
 *
 * 与移动端 src/core/lanSync 保持同一线协议与对齐算法，两端可互为主从：
 * 各设备用自己的插件独立解码同一首歌；主设备持续把「曲目身份 + 播放状态 + 进度 + wall clock + 音量」
 * 广播给所有已连从设备，从设备按共同时钟推算目标位置、起播对齐并在漂移超阈值时纠偏。
 *
 * 两台设备的系统时钟未必一致（可能相差数秒），因此从设备会周期性向主设备发
 * NTP 式的四时间戳探测（ping/pong）估计「主时钟 - 本机时钟」偏移；所有目标位置推算
 * 都使用换算后的主设备时钟，绝不能用从设备本机时间直接减主设备的 wallClockMs。
 * 从设备起播后按实测漂移做两级纠偏——中等偏差用 ±3% 以内的变速追平（不中断解码、
 * 不重新缓冲），超过 SEEK_THRESHOLD_MS 才 seek；稳态目标误差 < 50ms。
 * 蓝牙耳机等输出链路自身的延迟差异属于物理延迟，不在软件对齐范围内。
 */
import { getDefaultStore } from 'jotai';

import { ClockSync } from './clockSync';
import {
    BROADCAST_IDLE_MS,
    BROADCAST_PLAYING_MS,
    FRAME_STALE_RESET_MS,
    PAUSED_DRIFT_THRESHOLD_MS,
    SEEK_COOLDOWN_MS,
    SEEK_THRESHOLD_MS,
    START_LEAD_MS,
    VOLUME_EPSILON,
} from './constants';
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
import {
    clockOffsetMsAtom,
    lanAvailableAtom,
    lastDriftMsAtom,
    lastSyncAtAtom,
    localIdAtom,
    localNameAtom,
    peersAtom,
    roleAtom,
    slaveCountAtom,
    statusAtom,
} from './store';
import { OutputRate, trimDeltaForDrift } from './trim';

import type { LanSyncDeps, LanSyncPlayer } from './types';

const store = getDefaultStore();

export type { LanSyncDeps, LanSyncPlayer, LanSyncStatus, PlaybackState } from './types';
export type { AckFrame, LanSyncRole, SetRoleFrame, StateFrame, SyncSong } from './protocol';
export {
    useLanSyncClockOffsetMs,
    useLanSyncLanAvailable,
    useLanSyncLastDriftMs,
    useLanSyncLastSyncAt,
    useLanSyncLocalId,
    useLanSyncLocalName,
    useLanSyncPeers,
    useLanSyncRole,
    useLanSyncSlaveCount,
    useLanSyncStatus,
} from './store';

export interface ILanSync {
    readonly available: boolean;
    setup(): void;
    dispose(): void;
    setRole(role: LanSyncRole): Promise<void>;
    /** 主设备在面板里把某台从设备提拔为主：先通知对端，再把自己退为从 */
    promotePeer(peerId: string): Promise<void>;
}

export class LanSync {
    readonly #native: LanSyncDeps['native'];
    readonly #player: LanSyncPlayer;
    readonly #now: () => number;
    readonly #getSavedRole: () => unknown;
    readonly #saveRole: (role: LanSyncRole) => void;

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
    /** 上一次纠偏 seek 的本机时刻；冷却期内不再 seek */
    #lastSeekAt: number | null = null;
    /** 输出速率控制器：主设备速率 + 本机追平偏移 */
    readonly #rate: OutputRate;

    /* ---- 从设备时钟校准 ---- */
    readonly #clock: ClockSync;

    constructor(deps: LanSyncDeps) {
        this.#native = deps.native;
        this.#player = deps.player;
        this.#now = deps.now ?? Date.now;
        this.#getSavedRole = deps.getSavedRole ?? (() => 'off');
        this.#saveRole = deps.saveRole ?? (() => {});
        this.#rate = new OutputRate(deps.player);
        this.#clock = new ClockSync(
            {
                getDeviceId: () => this.#native.getDeviceId(),
                sendToPeer: (peerId, json) => this.#native.sendToPeer(peerId, json),
                getRole: () => this.#role,
                now: () => this.#now(),
            },
            (offset) => store.set(clockOffsetMsAtom, offset),
        );
    }

    setup(): void {
        if (!this.available || this.#started) {
            return;
        }
        this.#started = true;
        this.#unsubs.push(
            this.#native.onEvent((event) => {
                switch (event.type) {
                    case 'peers':
                        store.set(peersAtom, event.peers);
                        break;
                    case 'connections':
                        store.set(slaveCountAtom, event.count);
                        break;
                    case 'lan':
                        store.set(lanAvailableAtom, event.available);
                        break;
                    case 'command':
                        this.#handleCommand(event.json).catch(() => {});
                        break;
                }
            }),
        );
        store.set(lanAvailableAtom, false);
        this.#native
            .isLanAvailable()
            .then((ok) => store.set(lanAvailableAtom, ok))
            .catch(() => {});

        const saved = this.#getSavedRole();
        if (isLanSyncRole(saved) && saved !== 'off') {
            this.setRole(saved).catch(() => {
                store.set(statusAtom, 'error');
            });
        }
    }

    dispose(): void {
        if (!this.#started) {
            return;
        }
        this.#started = false;
        this.#unsubs.forEach((u) => u());
        this.#unsubs = [];
        this.#stopBroadcast();
        this.#clock.reset();
        this.#native.stop();
        this.#rate.restore().catch(() => {});
        store.set(roleAtom, 'off');
        store.set(statusAtom, 'off');
    }

    async setRole(role: LanSyncRole): Promise<void> {
        if (!this.available || !isLanSyncRole(role)) {
            return;
        }
        this.#role = role;
        this.#saveRole(role);
        store.set(roleAtom, role);
        // 角色切换后需要重新按新主设备的 seq 序号接受状态帧
        this.#lastFrameSeq = -1;
        this.#lastFrameAt = null;
        this.#lastSeekAt = null;
        this.#clock.reset();
        // 退出同步或换了角色：撤销上次同步留下的临时变速，用户偏好速率不随之改变
        await this.#rate.restore();
        if (role === 'off') {
            this.#stopBroadcast();
            this.#native.stop();
            store.set(statusAtom, 'off');
            store.set(slaveCountAtom, 0);
            store.set(lastDriftMsAtom, null);
            return;
        }
        store.set(statusAtom, 'starting');
        try {
            const info = await this.#native.start('', role);
            store.set(localIdAtom, info.id);
            store.set(localNameAtom, info.name);
            store.set(lanAvailableAtom, info.lanAvailable);
            store.set(statusAtom, 'ready');
            this.#lastVolume = this.#player.getVolume();
            this.#syncBroadcastTimer();
            if (role === 'master') {
                await this.#broadcastNow();
            } else {
                this.#clock.start();
            }
        } catch (e) {
            store.set(statusAtom, 'error');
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
        await new Promise((resolve) => setTimeout(resolve, 300));
        await this.setRole('slave');
    }

    get available(): boolean {
        return this.#native.available;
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
            // 先完成异步的完整曲目读取，再在同一时刻相邻采样进度与 wall clock，
            // 避免「取样时间」与「时间戳」之间夹着 await 造成系统性偏差。
            const volume = this.#player.getVolume();
            const current = this.#player.getCurrentMusic();
            // 从设备必须播放同一份内容：带上完整曲目（含插件透传字段 / 内嵌音源），歌词不入帧
            const full = current ? await this.#player.getRawMusic() : null;
            const syncItem = full ?? current;
            // 进度用实时值：界面进度镜像滞后会把最多一个更新周期的误差带进时间戳基准
            const progress = await this.#player.getProgressNow();
            const wallClockMs = this.#now();
            const state = this.#player.getPlaybackState();
            const rate = this.#player.getPlaybackRate();
            const frame: StateFrame = {
                t: 'state',
                masterId: this.#native.getDeviceId(),
                song: current ? toSyncSong(current) : null,
                music: syncItem ? toSyncItem(syncItem) : null,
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
            store.set(slaveCountAtom, count);
            store.set(lastSyncAtAtom, this.#now());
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
                store.set(
                    lastDriftMsAtom,
                    frame.measured === false || frame.clockSynced === false ? null : frame.driftMs,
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
        if (this.#lastFrameAt !== null && arrivedAt - this.#lastFrameAt > FRAME_STALE_RESET_MS) {
            this.#lastFrameSeq = -1;
        }
        // 换了主设备：新主设备的时钟体系不同，旧偏移作废并按它重新校准
        if (this.#clock.setMaster(frame.masterId)) {
            this.#lastFrameSeq = -1;
            this.#lastSeekAt = null;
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
        if (this.#lastVolume === null || Math.abs(this.#lastVolume - volume) >= VOLUME_EPSILON) {
            await this.#player.setVolume(volume);
            this.#lastVolume = volume;
        }
        // 主设备速率（含首帧）变化时跟随它；旧的本机追平偏移作废，按新速率重算
        await this.#rate.followMaster(frame.rate);

        if (!frame.song) {
            this.#lastSeekAt = null;
            if (current && this.#player.getPlaybackState() === 'playing') {
                await this.#player.pause();
            }
            await this.#rate.reset();
            return;
        }
        const item = frameMusicItem(frame);
        const key = songKey(frame.song);
        const sameSong = current != null && songKey(toSyncSong(current)) === key;
        if (!sameSong) {
            await this.#player.play(item);
            // 主设备处于暂停/停止时切歌，从设备只载入不自动出声
            if (frame.state !== 'playing') {
                await this.#player.pause();
            }
            const targetMs = expectedPositionMs(frame, this.#masterNow(), START_LEAD_MS);
            if (targetMs > 0) {
                await this.#player.seekTo(targetMs / 1000);
                // 起播定位后给解码器留出缓冲时间，避免随后几帧立刻再次纠偏
                this.#lastSeekAt = this.#now();
            }
            // 刚切歌/起播还没有可信的稳态误差，不把它当成 0ms 上报，等下一帧实测
            store.set(lastDriftMsAtom, null);
            this.#sendAck(frame, targetMs, 0, false);
            // 新曲目从主设备速率起跑，不残留上一首的追平偏移
            await this.#rate.reset();
            return;
        }

        const positionMs = (await this.#player.getProgressNow()).position * 1000;
        if (frame.state === 'playing') {
            const beforeResume = this.#player.getPlaybackState();
            const canResume =
                beforeResume === 'paused' ||
                beforeResume === 'stopped' ||
                beforeResume === 'idle' ||
                beforeResume === 'buffering';
            if (canResume) {
                await this.#player.resume().catch(() => {});
                this.#lastSeekAt = null;
            }
            const liveMs = (await this.#player.getProgressNow()).position * 1000;
            const targetMs = expectedPositionMs(frame, this.#masterNow(), 0);
            const driftMs = Math.round(targetMs - liveMs);
            // 只在真正稳态播放时纠偏：加载/缓冲中的进度不代表实际播放位置，
            // 此时 seek 只会打断缓冲让从设备反复卡顿
            const playing = this.#player.getPlaybackState() === 'playing';
            const cooling =
                this.#lastSeekAt !== null && this.#now() - this.#lastSeekAt < SEEK_COOLDOWN_MS;
            if (playing && Math.abs(driftMs) > SEEK_THRESHOLD_MS && !cooling) {
                // 大偏差（如主设备拖进度条）一次 seek 到位；先把追平速率撤回主设备速率
                await this.#rate.reset();
                await this.#player.seekTo(targetMs / 1000);
                this.#lastSeekAt = this.#now();
            } else if (playing) {
                // 中等偏差用 ±3% 以内的变速追平：不打断解码、不重新缓冲；
                // 偏差逐帧缩小，速率随之减小，进入滞回死区后恢复原速
                await this.#rate.setTrim(trimDeltaForDrift(driftMs, this.#rate.trimming));
            } else {
                // 加载 / 缓冲中不追平，速率回到主设备设定
                await this.#rate.reset();
            }
            // 无论本次是否纠偏，都上报「纠偏前」实际量到的偏差；
            // 把 seek 目标值当实测值上报会永远显示 0ms，掩盖真实漂移。
            this.#sendAck(frame, liveMs, driftMs, playing);
        } else {
            this.#lastSeekAt = null;
            if (this.#player.getPlaybackState() === 'playing') {
                await this.#player.pause();
            }
            if (
                Math.abs(positionMs - frame.positionMs) > PAUSED_DRIFT_THRESHOLD_MS &&
                frame.state !== 'stopped'
            ) {
                await this.#player.seekTo(frame.positionMs / 1000);
            }
            // 暂停时不追平，清除任何残余的变速
            await this.#rate.reset();
        }
    }

    #sendAck(frame: StateFrame, positionMs: number, driftMs: number, measured: boolean): void {
        if (measured && this.#clock.synced) {
            store.set(lastDriftMsAtom, driftMs);
        } else {
            store.set(lastDriftMsAtom, null);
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

/** 构造协调器实例（装配层与单测共用） */
export function createLanSync(deps: LanSyncDeps): LanSync {
    return new LanSync(deps);
}
