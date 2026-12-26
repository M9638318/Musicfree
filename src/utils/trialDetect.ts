/**
 * 试听片段判定
 *
 * 部分音源对 VIP / 付费歌曲返回 30 秒左右的试听音频：URL 有效、能正常播放，
 * 只是播到试听结尾就结束，播放器看不出错误。这里用「引擎实测时长」和「音频字节数」
 * 两条独立线索识别这类片段，供播放期自动换源与 TXT 匹配阶段过滤复用。
 */

/** 试听片段自身时长上限（30 秒试听常见，放宽到 90 秒以覆盖长试听） */
export const TRIAL_MAX_ACTUAL_MS = 90_000;
/** 低于该标称时长的曲目不做试听判定，避免误伤短视频 / 音效 / 播客片段 */
export const TRIAL_MIN_EXPECTED_MS = 120_000;
/** 实测时长不得达到标称时长的 60%，否则视为完整曲目 */
export const TRIAL_MAX_DURATION_RATIO = 0.6;

/** 按 96 kbps（12 KB/s）保守估算音频时长上限；音乐平台在线流极少低于该码率 */
const ESTIMATED_BYTES_PER_SECOND = 12_000;
/** 即使按最低码率算也不到 60 秒的音频，必然是试听片段 */
const TRIAL_MAX_ESTIMATED_SECONDS = 60;

function isPositiveFinite(value: number | undefined | null): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * 按实测时长判定试听片段：标称 2 分钟以上、实测 ≤ 90 秒且不足标称 60%。
 * 任一时长缺失都保守放行，绝不误伤正常短歌。
 */
export function isTrialDuration(
    actualMs: number | undefined | null,
    expectedMs: number | undefined | null,
): boolean {
    if (!isPositiveFinite(actualMs) || !isPositiveFinite(expectedMs)) {
        return false;
    }
    if (actualMs > TRIAL_MAX_ACTUAL_MS || expectedMs < TRIAL_MIN_EXPECTED_MS) {
        return false;
    }
    return actualMs < expectedMs * TRIAL_MAX_DURATION_RATIO;
}

/** 解析 `Content-Range: bytes 0-0/480000` 里的资源总字节数 */
export function parseContentRangeTotal(
    header: string | null | undefined,
): number | null {
    if (!header) {
        return null;
    }
    const match = /^bytes\s+\d+-\d+\/(\d+)\s*$/i.exec(header.trim());
    if (!match) {
        return null;
    }
    const total = Number(match[1]);
    return Number.isFinite(total) && total > 0 ? total : null;
}

/**
 * 按音频总字节数判定试听片段：标称 2 分钟以上，且按 96 kbps 估算都放不满 60 秒。
 * 用于不实际播放就筛掉「30 秒试听」的候选。
 */
export function isTrialByteSize(
    totalBytes: number | undefined | null,
    expectedMs: number | undefined | null,
): boolean {
    if (!isPositiveFinite(totalBytes) || !isPositiveFinite(expectedMs)) {
        return false;
    }
    if (expectedMs < TRIAL_MIN_EXPECTED_MS) {
        return false;
    }
    return (
        totalBytes / ESTIMATED_BYTES_PER_SECOND < TRIAL_MAX_ESTIMATED_SECONDS
    );
}
