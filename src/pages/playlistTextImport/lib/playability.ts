/**
 * TXT 歌单匹配结果的播放可用性校验
 *
 * 仅按歌名/歌手打分会把「搜得到但拿不到音源」的曲目也算进歌单，播放时才发现全是失败。
 * 这里在匹配阶段调用候选所属插件的 getMediaSource 探测一次，确认能拿到有效播放地址才保留；
 * 探测失败、超时或抛错都按不可播放处理，安静降级到下一个候选，不阻断整份歌单。
 */
import type { Plugin } from '@/core/plugin';
import type { MediaSource, MusicItem, QualityKey } from '@/types';

/** 单次取源超时：比完整播放器的多档回退短，避免拖慢整份歌单 */
const DEFAULT_TIMEOUT_MS = 4000;
/** 用标准音质代表这首是否可播：绝大多数插件各音质返回同一地址 */
const PROBE_QUALITY: QualityKey = 'standard';
/** 单个候选最多回退到几个插件（优先候选所属插件，再试其它已启用插件） */
const MAX_PLUGINS = 2;
/** 默认优先校验的高分候选数 */
const DEFAULT_TOP_CANDIDATES = 3;

function hasPlayableUrl(source: MediaSource | null | undefined): boolean {
    return typeof source?.url === 'string' && source.url.trim().length > 0;
}

/** 兼容 Set 与旧测试/旧插件里的数组形态 */
function supportsGetMediaSource(plugin: Plugin): boolean {
    const methods = plugin.supportedMethods;
    if (!methods) {
        return false;
    }
    return typeof methods.has === 'function'
        ? methods.has('getMediaSource')
        : (methods as unknown as string[]).includes('getMediaSource');
}

/** 把可能挂起的插件调用包成带超时的 Promise；超时 / 抛错都返回 null */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
    return new Promise(resolve => {
        let settled = false;
        const timer = setTimeout(() => {
            if (!settled) {
                settled = true;
                resolve(null);
            }
        }, ms);
        Promise.resolve(promise).then(
            value => {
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

/** 确认这首候选歌能拿到可播放的音频地址 */
export async function canPlayMusicItem(
    item: MusicItem,
    plugins: readonly Plugin[],
    timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<boolean> {
    // 搜索结果自带可用音源时无需再探测
    if (
        item.source &&
        Object.values(item.source).some(source => hasPlayableUrl(source))
    ) {
        return true;
    }
    const sourcePlugins = plugins.filter(supportsGetMediaSource);
    // 没有任何能取音源的插件（例如只有搜索插件）时不误杀候选
    if (sourcePlugins.length === 0) {
        return true;
    }
    const owner = sourcePlugins.find(p => p.platform === item.platform);
    const ordered = [
        ...(owner ? [owner] : []),
        ...sourcePlugins.filter(p => p !== owner),
    ].slice(0, MAX_PLUGINS);

    for (const plugin of ordered) {
        const result = await withTimeout(
            plugin.methods.getMediaSource(item, PROBE_QUALITY),
            timeoutMs,
        );
        if (hasPlayableUrl(result)) {
            return true;
        }
    }
    return false;
}

/**
 * 从按分数排序的候选里挑出可播放的；前几名都不可播放时再补查少量后备候选。
 * 返回空数组表示这首歌在当前音源下确实拿不到播放地址。
 */
export async function filterPlayableCandidates(
    items: readonly MusicItem[],
    plugins: readonly Plugin[],
    maxCandidates = DEFAULT_TOP_CANDIDATES,
    timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<MusicItem[]> {
    if (items.length === 0) {
        return [];
    }
    if (!plugins.some(supportsGetMediaSource)) {
        return [...items];
    }
    const top = items.slice(0, maxCandidates);
    const topFlags = await Promise.all(
        top.map(item => canPlayMusicItem(item, plugins, timeoutMs)),
    );
    const playable = top.filter((_, index) => topFlags[index]);
    if (playable.length > 0 || items.length <= maxCandidates) {
        return playable;
    }
    // 高分候选都不可播时再看两名后备，避免单首误判
    const rest = items.slice(maxCandidates, maxCandidates + 2);
    const restFlags = await Promise.all(
        rest.map(item => canPlayMusicItem(item, plugins, timeoutMs)),
    );
    return rest.filter((_, index) => restFlags[index]);
}
