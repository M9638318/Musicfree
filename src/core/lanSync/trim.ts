/** 变速追平：用 ±3% 以内的播放速率微调吸收中等偏差，避免 seek 造成的流媒体卡顿 */
import {
    DRIFT_DEADBAND_MS,
    DRIFT_TRIM_STOP_MS,
    TRIM_CATCHUP_MS,
    TRIM_MAX_DELTA,
    TRIM_MIN_DELTA,
} from './constants';

import type { LanSyncPlayer } from './types';

/**
 * 由实测偏差计算本机速率偏移（相对主设备速率，正数=加速、负数=减速）。
 * 偏差在死区内返回 0；已追平时带迟滞，降到 DRIFT_TRIM_STOP_MS 以内才停，
 * 否则停在滞回区里会被逐帧判定为「未追平 → 启动 → 又进死区 → 停止」来回切速率。
 */
export function trimDeltaForDrift(driftMs: number, trimming: boolean): number {
    const abs = Math.abs(driftMs);
    if (abs <= (trimming ? DRIFT_TRIM_STOP_MS : DRIFT_DEADBAND_MS)) {
        return 0;
    }
    const delta = Math.min(
        TRIM_MAX_DELTA,
        Math.max(TRIM_MIN_DELTA, abs / TRIM_CATCHUP_MS),
    );
    return driftMs > 0 ? delta : -delta;
}

/** 主设备速率 + 本机追平偏移 → 实际输出速率；保留 3 位小数，限幅在 0.5x～2x */
export function effectiveRate(masterRate: number, trimDelta: number): number {
    const raw = Math.min(2, Math.max(0.5, masterRate + trimDelta));
    return Math.round(raw * 1000) / 1000;
}

/**
 * 从设备输出速率控制器：维护「主设备速率 + 本机追平偏移」，只在下发值变化时调原生。
 * 优先走 setSyncRate（不改用户偏好 / 不持久化）；缺省回退 setPlaybackRate。
 */
export class OutputRate {
    readonly #player: LanSyncPlayer;
    /** 主设备广播的速率；null 表示尚未收到主设备状态帧 */
    #masterRate: number | null = null;
    /** 本机追平偏移（如 +0.03 / -0.03） */
    #trimDelta = 0;
    /** 最近一次下发给解码器的速率；null 表示尚未设置过临时速率 */
    #appliedRate: number | null = null;

    constructor(player: LanSyncPlayer) {
        this.#player = player;
    }

    /** 是否正在变速追平 */
    get trimming(): boolean {
        return this.#trimDelta !== 0;
    }

    /** 跟随主设备速率（含首帧）：速率变了则旧追平偏移作废并按新速率重算 */
    async followMaster(rate: number): Promise<void> {
        if (
            this.#masterRate !== null &&
            Math.abs(this.#masterRate - rate) <= 0.01
        ) {
            return;
        }
        this.#masterRate = rate;
        this.#trimDelta = 0;
        await this.#apply(true);
    }

    /** 更新追平偏移并应用；只在下发值变化时才调用原生 */
    async setTrim(delta: number): Promise<void> {
        if (delta === this.#trimDelta) {
            return;
        }
        this.#trimDelta = delta;
        await this.#apply();
    }

    /** 清除追平偏移，回到主设备速率（没有在追平时什么都不做） */
    async reset(): Promise<void> {
        await this.setTrim(0);
    }

    /** 退出同步 / 切换角色：撤销临时速率，恢复为用户偏好速率 */
    async restore(): Promise<void> {
        const applied = this.#appliedRate;
        this.#masterRate = null;
        this.#trimDelta = 0;
        this.#appliedRate = null;
        const setSyncRate = this.#player.setSyncRate;
        if (applied === null || !setSyncRate) {
            return;
        }
        try {
            await setSyncRate.call(this.#player, null);
        } catch {
            // 恢复失败时下次同步会重新下发
        }
    }

    async #apply(force = false): Promise<void> {
        const rate = effectiveRate(this.#masterRate ?? 1, this.#trimDelta);
        if (!force && this.#appliedRate === rate) {
            return;
        }
        this.#appliedRate = rate;
        try {
            const setSyncRate = this.#player.setSyncRate;
            if (setSyncRate) {
                await setSyncRate.call(this.#player, rate);
            } else {
                await this.#player.setPlaybackRate(rate);
            }
        } catch {
            // 变速失败不影响后续对齐
        }
    }
}
