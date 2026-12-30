/**
 * TXT 歌单匹配结果的播放可用性校验
 *
 * 仅按歌名 / 歌手打分会把「搜得到但拿不到音源」以及「只给 30 秒试听」的曲目也算进歌单，
 * 播放时才发现全是失败或放半截。这里在匹配阶段调用候选所属插件的 getMediaSource 探测一次，
 * 确认能拿到有效播放地址，且按音频字节数估算排掉明显的试听片段；
 * 探测失败、超时或抛错都按不可播放处理，安静降级到下一个候选，不阻断整份歌单。
 *
 * 依赖由调用方注入（渲染进程用 pluginManager + 主进程 Range 探测），便于单测替换。
 */
import {
    isHlsUrl,
    isTrialByteSize,
    isTrialProbe,
    TRIAL_MIN_EXPECTED_MS,
    type IAudioSizeProbe,
} from '@common/trialDetect';

export interface IPlayabilitySource {
    url?: string;
    headers?: Record<string, string>;
    userAgent?: string;
    size?: number;
}

export interface IPlayabilityDeps {
    /** 候选所属 platform 是否有插件支持 getMediaSource */
    supportsGetMediaSource(platform: string): boolean;
    /** 是否有任一插件支持 getMediaSource（一个都没有时不误杀候选） */
    hasAnyGetMediaSource(): boolean;
    /** 允许用来回退取音源的插件 platform 列表（已启用、按用户顺序，前面优先） */
    getSourcePluginPlatforms(): readonly string[];
    /** 调用指定 platform 的插件取音源 */
    getMediaSource(
        platform: string,
        item: IMusic.IMusicItem,
        quality: IMusic.IQualityKey,
    ): Promise<IPlayabilitySource | null>;
    /** 主进程 Range 探测音频总字节数；网络失败 / 超时返回 null */
    probeAudioSize(
        source: { url: string; headers?: Record<string, string>; userAgent?: string },
        timeoutMs: number,
    ): Promise<IAudioSizeProbe | null>;
}

/** 单次取源超时：比完整播放器的多档回退短，避免拖慢整份歌单 */
export const PLAYABILITY_TIMEOUT_MS = 4000;
/** Range 探测音频大小的超时；网络不通就保守放行 */
export const SIZE_PROBE_TIMEOUT_MS = 2500;
/** 用标准音质代表这首是否可播：绝大多数插件各音质返回同一地址 */
const PROBE_QUALITY: IMusic.IQualityKey = 'standard';
/** 单个候选最多回退到几个插件（优先候选所属插件，再试其它已启用插件） */
const MAX_PLUGINS = 2;
/** 默认优先校验的高分候选数 */
export const DEFAULT_TOP_CANDIDATES = 3;

function hasPlayableUrl(source: IPlayabilitySource | null | undefined): boolean {
    return typeof source?.url === 'string' && source.url.trim().length > 0;
}

/** 把可能挂起的调用包成带超时的 Promise；超时 / 抛错都返回 null */
export function withTimeoutOrNull<T>(promise: Promise<T>, ms: number): Promise<T | null> {
    return new Promise((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
            if (!settled) {
                settled = true;
                resolve(null);
            }
        }, ms);
        Promise.resolve(promise).then(
            (value) => {
                if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    resolve(value);
                }
            },
            () => {
                if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    resolve(null);
                }
            },
        );
    });
}

/** 拿到这首候选第一个可播的音频地址：优先所属插件，再试其它已启用插件（最多 2 个） */
export async function probeMediaSource(
    item: IMusic.IMusicItem,
    deps: IPlayabilityDeps,
    timeoutMs = PLAYABILITY_TIMEOUT_MS,
): Promise<IPlayabilitySource | null> {
    const platforms = deps.getSourcePluginPlatforms().filter((p) => deps.supportsGetMediaSource(p));
    const owner = platforms.filter((p) => p === item.platform);
    const ordered = [...owner, ...platforms.filter((p) => p !== item.platform)].slice(
        0,
        MAX_PLUGINS,
    );
    for (const platform of ordered) {
        const result = await withTimeoutOrNull(
            deps.getMediaSource(platform, item, PROBE_QUALITY),
            timeoutMs,
        );
        if (hasPlayableUrl(result)) {
            return result;
        }
    }
    return null;
}

/**
 * 判断音源是否为试听片段：
 * - 标称不足 2 分钟：不判
 * - 插件直接给了 size：按 96kbps 估算
 * - HLS / 非 http(s)（file: 等）：不做字节估算（交给播放期实测时长）
 * - 其余：主进程发 1 字节 Range 请求看 Content-Range / Content-Length；超时或中断保守放行
 */
export async function isTrialMediaSource(
    source: IPlayabilitySource,
    expectedDurationMs: number | undefined,
    deps: Pick<IPlayabilityDeps, 'probeAudioSize'>,
    timeoutMs = SIZE_PROBE_TIMEOUT_MS,
): Promise<boolean> {
    if (!expectedDurationMs || expectedDurationMs < TRIAL_MIN_EXPECTED_MS) {
        return false;
    }
    if (typeof source.size === 'number' && source.size > 0) {
        return isTrialByteSize(source.size, expectedDurationMs);
    }
    const url = source.url?.trim();
    if (!url || !/^https?:\/\//i.test(url) || isHlsUrl(url)) {
        return false;
    }
    const probe = await withTimeoutOrNull(
        deps.probeAudioSize(
            { url, headers: source.headers, userAgent: source.userAgent },
            timeoutMs,
        ),
        timeoutMs + 200,
    );
    return isTrialProbe(probe, expectedDurationMs);
}

/** 确认这首候选歌能拿到完整可播放的音频地址 */
export async function canPlayMusicItem(
    item: IMusic.IMusicItem,
    deps: IPlayabilityDeps,
    timeoutMs = PLAYABILITY_TIMEOUT_MS,
): Promise<boolean> {
    const source = await probeMediaSource(item, deps, timeoutMs);
    if (!source) {
        // 没有任何能取音源的插件（例如只有搜索插件）时不误杀候选
        return !deps.hasAnyGetMediaSource();
    }
    try {
        if (await isTrialMediaSource(source, item.duration, deps)) {
            return false;
        }
    } catch {
        // 探测异常保守放行
    }
    return true;
}

/**
 * 从按分数排序的候选里挑出可播放、非试听的；前几名都不可用时再补查少量后备候选。
 * 返回空数组表示这首歌在当前音源下确实拿不到完整版。
 */
export async function filterPlayableCandidates(
    items: readonly IMusic.IMusicItem[],
    deps: IPlayabilityDeps,
    maxCandidates = DEFAULT_TOP_CANDIDATES,
    timeoutMs = PLAYABILITY_TIMEOUT_MS,
): Promise<IMusic.IMusicItem[]> {
    if (items.length === 0) {
        return [];
    }
    if (!deps.hasAnyGetMediaSource()) {
        return [...items];
    }
    const top = items.slice(0, maxCandidates);
    const topFlags = await Promise.all(top.map((item) => canPlayMusicItem(item, deps, timeoutMs)));
    const playable = top.filter((_, index) => topFlags[index]);
    if (playable.length > 0 || items.length <= maxCandidates) {
        return playable;
    }
    // 高分候选都不可播时再看两名后备，避免单首误判
    const rest = items.slice(maxCandidates, maxCandidates + 2);
    const restFlags = await Promise.all(
        rest.map((item) => canPlayMusicItem(item, deps, timeoutMs)),
    );
    return rest.filter((_, index) => restFlags[index]);
}
