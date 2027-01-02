/**
 * 从设备侧的时钟校准：用 NTP 式四时间戳 ping/pong 估算「主设备时钟 - 本机时钟」偏移，
 * 并负责周期重测与首次校准等待。
 * 主从系统时间可能相差数秒，目标位置推算必须使用换算后的主设备时钟，
 * 不能直接拿从设备的 Date.now() 减主设备的 wallClockMs。
 */
import {
    computeClockOffset,
    pickBestClockSample,
    type ClockSample,
    type LanSyncRole,
} from './protocol';

/** 从设备时钟探测周期：定期重测，兼容系统时间被调整 */
const CLOCK_PING_INTERVAL_MS = 5000;
/** 首次时钟校准最多等待时间，超时先按未校准继续播放，下一帧自动重试 */
const CLOCK_PING_TIMEOUT_MS = 160;
/** 参与「最优样本」筛选的最近探测次数 */
const CLOCK_SAMPLE_WINDOW = 8;
/** 往返耗时超过该值的样本视为网络抖动，丢弃 */
const MAX_CLOCK_RTT_MS = 1500;
/** 新样本偏移突变超过该值视为某端系统时间被修改，清空历史样本 */
const CLOCK_JUMP_MS = 1000;

export interface ClockSyncDeps {
    getDeviceId: () => string;
    sendToPeer: (peerId: string, json: string) => Promise<void>;
    getRole: () => LanSyncRole;
    now: () => number;
}

export class ClockSync {
    readonly #deps: ClockSyncDeps;
    readonly #onChange: (offsetMs: number | null) => void;
    #offsetMs = 0;
    #synced = false;
    #samples: ClockSample[] = [];
    #waiters = new Set<() => void>();
    #masterId: string | null = null;
    #pingSeq = 0;
    #pingTimer: ReturnType<typeof setInterval> | null = null;

    constructor(
        deps: ClockSyncDeps,
        onChange: (offsetMs: number | null) => void = () => {},
    ) {
        this.#deps = deps;
        this.#onChange = onChange;
    }

    /** 主设备时钟 - 本机时钟（ms） */
    get offsetMs(): number {
        return this.#offsetMs;
    }

    get synced(): boolean {
        return this.#synced;
    }

    /** 本机当前时刻换算为主设备时钟 */
    masterNow(localNow: number): number {
        return localNow + this.#offsetMs;
    }

    /** 清除样本与偏移（切换角色 / dispose），同时停掉周期探测并忘掉主设备 */
    reset(): void {
        this.#stopTimer();
        this.#masterId = null;
        this.clear();
    }

    /** 清空已测得的时钟偏移，等待下一次 ping/pong 重新校准（不停止周期探测） */
    clear(): void {
        this.#samples = [];
        this.#offsetMs = 0;
        this.#synced = false;
        this.#release();
        this.#onChange(null);
    }

    /** 启动从设备的周期探测（角色已就绪后调用） */
    start(): void {
        this.#stopTimer();
        if (this.#deps.getRole() !== 'slave') {
            return;
        }
        this.#pingTimer = setInterval(() => {
            this.#sendPing();
        }, CLOCK_PING_INTERVAL_MS);
    }

    /**
     * 学习当前主设备 id；首次见到只记录，更换主设备时清空旧偏移并按新主设备重新校准。
     * 返回是否发生了主设备更换。
     */
    setMaster(masterId: string): boolean {
        if (this.#masterId === masterId) {
            return false;
        }
        const changed = this.#masterId !== null;
        this.#masterId = masterId;
        if (changed) {
            this.clear();
        }
        return changed;
    }

    /** 记录一次 ping/pong 的四个时间戳，更新最优偏移并唤醒等待者 */
    record(t0: number, t1: number, t2: number, t3: number): void {
        const sample = computeClockOffset(t0, t1, t2, t3);
        if (
            !Number.isFinite(sample.rttMs) ||
            sample.rttMs < 0 ||
            sample.rttMs > MAX_CLOCK_RTT_MS
        ) {
            return;
        }
        // 系统时间被调整：历史样本全部作废，直接采用新样本
        if (
            this.#synced &&
            Math.abs(sample.offsetMs - this.#offsetMs) > CLOCK_JUMP_MS
        ) {
            this.#samples = [];
        }
        this.#samples.push(sample);
        if (this.#samples.length > CLOCK_SAMPLE_WINDOW) {
            this.#samples.shift();
        }
        const best = pickBestClockSample(this.#samples);
        if (!best) {
            return;
        }
        this.#offsetMs = best.offsetMs;
        this.#synced = true;
        this.#onChange(Math.round(best.offsetMs));
        this.#release();
    }

    /** 首次应用状态前等待一次校时结果；超时则先按未校准继续，下一帧自动重试 */
    async ensureSynced(): Promise<void> {
        if (this.#synced || this.#deps.getRole() !== 'slave') {
            return;
        }
        this.#sendPing();
        await this.#waitForSync(CLOCK_PING_TIMEOUT_MS);
    }

    #sendPing(): void {
        if (this.#deps.getRole() !== 'slave' || !this.#masterId) {
            return;
        }
        const seq = ++this.#pingSeq;
        this.#deps
            .sendToPeer(
                this.#masterId,
                JSON.stringify({
                    t: 'ping',
                    id: this.#deps.getDeviceId(),
                    seq,
                    t0: this.#deps.now(),
                }),
            )
            .catch(() => {});
    }

    #waitForSync(timeoutMs: number): Promise<void> {
        return new Promise<void>(resolve => {
            let settled = false;
            let timer: ReturnType<typeof setTimeout> | null = null;
            const finish = () => {
                if (settled) {
                    return;
                }
                settled = true;
                if (timer) {
                    clearTimeout(timer);
                }
                this.#waiters.delete(finish);
                resolve();
            };
            timer = setTimeout(finish, timeoutMs);
            this.#waiters.add(finish);
        });
    }

    #stopTimer(): void {
        if (this.#pingTimer) {
            clearInterval(this.#pingTimer);
            this.#pingTimer = null;
        }
    }

    #release(): void {
        const waiters = Array.from(this.#waiters);
        this.#waiters.clear();
        waiters.forEach(finish => finish());
    }
}
