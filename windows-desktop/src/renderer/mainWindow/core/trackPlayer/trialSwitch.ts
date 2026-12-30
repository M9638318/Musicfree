/**
 * 试听片段自动换源：守门与判定（trackPlayer 内部，纯逻辑可单测）
 *
 * 覆盖场景与规则：
 * - 试听片段（实测时长远短于标称时长，见 @common/trialDetect）被识别后触发一次自动换源
 * - 本地歌曲不处理（任何换源都不参与）
 * - 每首歌每次播放最多自动换源一次：同一媒体换源后再次出现试听片段也不会循环换源
 * - 用户手动切换音质后，本次播放不再自动换源（不覆盖用户手动选择的音源）
 * - 正在换源 / 本次加载已发起过时忽略重复的时间进度回调
 * - 空结果、换源异常由调用方走原有播放失败处理（本模块不吞错、不改变普通失败路径）
 */
import { LOCAL_PLUGIN_NAME } from '@common/constant';
import { compositeKey } from '@common/mediaKey';
import { isTrialDuration } from '@common/trialDetect';

export interface ITrialDurationInput {
    /** 设置项：试听片段自动换源 开启 / 关闭 */
    enabled: boolean;
    isLocal: boolean;
    /** 播放器实测时长（秒）；Infinity / NaN / 0 都按未知处理 */
    actualSeconds: number | undefined | null;
    /** 标称时长（毫秒） */
    expectedMs: number | undefined | null;
}

/** 根据实测时长与标称时长判断此刻是否应触发试听换源 */
export function shouldTriggerTrialSwitch(input: ITrialDurationInput): boolean {
    if (!input.enabled || input.isLocal) {
        return false;
    }
    const actual = input.actualSeconds;
    if (typeof actual !== 'number' || !Number.isFinite(actual) || actual <= 0) {
        return false;
    }
    return isTrialDuration(actual * 1000, input.expectedMs);
}

export interface ITrialSwitchCallbacks {
    /** 确认触发自动换源（用于轻提示） */
    onAttempt?: () => void;
    /** 发起换源；返回的 Promise 由调用方自己的失败处理接管，异常不会回流到本模块 */
    retry: () => void;
}

export class TrialSwitchGuard {
    /** 本次播放中用户手动切换过音质的媒体键 */
    private manualKey: string | null = null;
    /** 本次播放中已经自动换过源的媒体键（防止循环换源） */
    private readonly switchedKeys = new Set<string>();
    /** 正在换源的那一次加载序号 */
    private claimedLoadSeq = -1;

    constructor(private readonly isEnabled: () => boolean) {}

    /** 切歌 / 重播 / 清空播放时调用：每次播放重新计一次机会 */
    reset(): void {
        this.manualKey = null;
        this.switchedKeys.clear();
        this.claimedLoadSeq = -1;
    }

    /** 用户手动切换音质：本次播放不再自动覆盖用户的选择 */
    markManualSelection(item: IMedia.IMediaBase | null): void {
        this.manualKey = item ? compositeKey(item.platform, String(item.id)) : null;
    }

    /**
     * 每次收到播放进度时调用。
     * @returns true 表示已接手并调用 retry() 发起自动换源
     */
    handle(
        item: (IMedia.IMediaBase & { duration?: number }) | null,
        loadSeq: number,
        actualSeconds: number | undefined | null,
        callbacks: ITrialSwitchCallbacks,
    ): boolean {
        if (!item || item.platform === LOCAL_PLUGIN_NAME) {
            return false;
        }
        const key = compositeKey(item.platform, String(item.id));
        if (this.manualKey === key) {
            return false;
        }
        if (this.switchedKeys.has(key)) {
            return false;
        }
        if (this.claimedLoadSeq === loadSeq) {
            return false;
        }
        const enabled = this.isEnabled();
        if (
            !shouldTriggerTrialSwitch({
                enabled,
                isLocal: false,
                actualSeconds,
                expectedMs: item.duration,
            })
        ) {
            return false;
        }
        this.claimedLoadSeq = loadSeq;
        this.switchedKeys.add(key);
        callbacks.onAttempt?.();
        callbacks.retry();
        return true;
    }
}
