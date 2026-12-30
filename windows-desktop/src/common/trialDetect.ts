/**
 * 试听片段判定（纯函数）
 *
 * 部分音源对 VIP / 付费歌曲返回 30 秒左右的试听音频：URL 有效、能正常播放，
 * 只是播到试听结尾就结束，播放器看不出错误。这里用三条独立线索识别这类片段：
 * 1. 播放器实测时长 vs 标称时长（主判据，覆盖直链与 HLS）
 * 2. 音频总字节数估算（HTTP Range / Content-Range，匹配阶段预筛）
 * 3. 标称时长缺失 / 播放器元数据不完整时保守放行，绝不误伤正常短歌
 *
 * 规则与 Android 增强版 utils/trialDetect 保持一致：
 * TRIAL_MAX_ACTUAL_MS = 90000、TRIAL_MIN_EXPECTED_MS = 120000、TRIAL_MAX_DURATION_RATIO = 0.6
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
 * 任一时长缺失（NaN / Infinity / 0）都保守放行，绝不误伤正常短歌。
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

/**
 * 是否为 HLS（m3u8）地址：分段清单没有稳定的单一资源长度，
 * 不能用 Range / Content-Length 估算字节数，只能交给播放器实测时长判断
 */
export function isHlsUrl(url: string | undefined | null): boolean {
    if (typeof url !== 'string') return false;
    const path = url.split(/[?#]/, 1)[0]?.toLowerCase() ?? '';
    return path.endsWith('.m3u8') || path.endsWith('.m3u');
}

/** 解析 `Content-Range: bytes 0-0/480000` 或 `bytes *\/480000` 里的资源总字节数 */
export function parseContentRangeTotal(header: string | null | undefined): number | null {
    if (!header) {
        return null;
    }
    const match = /^bytes\s+(?:\d+-\d+|\*)\/(\d+)\s*$/i.exec(header.trim());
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
    return totalBytes / ESTIMATED_BYTES_PER_SECOND < TRIAL_MAX_ESTIMATED_SECONDS;
}

/** 一次音频大小探测的结果（主进程发 Range 请求后回传，或直接来自插件给的 size） */
export interface IAudioSizeProbe {
    /** 音频总字节数；拿不到时为 null */
    totalBytes: number | null;
    /** 服务器是否按 Range 返回了部分内容（206 / 416）；false 表示 Range 不支持，按 200 的整体长度估算 */
    rangeSupported: boolean;
    /** 是否 HLS 清单（分段音频，不做字节估算） */
    isHls: boolean;
}

/**
 * 把一次 HTTP 探测响应整理成 IAudioSizeProbe：
 * - 206：优先 Content-Range 的总长度，缺失时退回插件给的 size
 * - 416：`Content-Range: bytes *\/total`
 * - 200：服务器忽略了 Range，返回的是完整体，用 Content-Length 作为总长度（仍是保守估算）
 * - 3xx / 其它：拿不到总长度
 * 网络中断 / 超时由调用方传 null，按「无法判断」保守放行。
 */
export function interpretSizeProbe(input: {
    url?: string | null;
    status?: number | null;
    contentRange?: string | null;
    contentLength?: number | string | null;
    fallbackSize?: number | null;
}): IAudioSizeProbe {
    const isHls = isHlsUrl(input.url);
    if (isHls) {
        return { totalBytes: null, rangeSupported: false, isHls: true };
    }
    const fallback = isPositiveFinite(input.fallbackSize) ? input.fallbackSize : null;
    const status = input.status ?? 0;
    const contentRangeTotal = parseContentRangeTotal(input.contentRange);
    if (status === 206) {
        return {
            totalBytes: contentRangeTotal ?? fallback,
            rangeSupported: true,
            isHls: false,
        };
    }
    if (status === 416) {
        return {
            totalBytes: contentRangeTotal ?? fallback,
            rangeSupported: true,
            isHls: false,
        };
    }
    if (status === 200) {
        const length =
            typeof input.contentLength === 'number'
                ? input.contentLength
                : Number(input.contentLength ?? NaN);
        return {
            totalBytes: isPositiveFinite(length) ? length : fallback,
            rangeSupported: false,
            isHls: false,
        };
    }
    return { totalBytes: fallback, rangeSupported: false, isHls: false };
}

/** 根据探测结果判定试听片段；HLS / 无总长度时返回 false（保守放行） */
export function isTrialProbe(
    probe: IAudioSizeProbe | null | undefined,
    expectedMs: number | undefined | null,
): boolean {
    if (!probe || probe.isHls) {
        return false;
    }
    return isTrialByteSize(probe.totalBytes, expectedMs);
}
