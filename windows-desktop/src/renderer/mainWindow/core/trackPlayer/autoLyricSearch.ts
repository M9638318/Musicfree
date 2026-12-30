/**
 * 歌词缺失时自动跨插件搜索（默认关闭，设置项 lyric.autoSearchLyric）
 *
 * 规则与 Android 一致：只按用户插件顺序在支持歌词搜索的插件里找，不回头用当前插件；
 * 单个插件 5 秒、整次 15 秒；切歌 / 重新取词（isStale）立即停止；不覆盖用户手动关联的歌词（调用方判断）。
 * 搜索候选复用「跨插件找同一首歌」的匹配规则（pickSimilarMusic），宁缺毋滥。
 */
import { pickSimilarMusic, similarSearchTitle } from './similarMusic';

export interface IAutoLyricSearchPlugin {
    hash: string;
    platform: string;
}

export interface IAutoLyricSearchDeps {
    /** 已启用、支持搜索歌词的插件，按用户顺序；函数内会跳过当前歌曲所在 platform */
    getPlugins(): ReadonlyArray<IAutoLyricSearchPlugin>;
    /** 在指定插件里搜歌词（第一页） */
    search(hash: string, query: string): Promise<unknown>;
    /** 取匹配到的歌词条目所属插件的歌词（走 getLyric 适配器，含校验） */
    getLyric(match: IMusic.IMusicItem): Promise<ILyric.ILyricSource | null>;
    /** 已切歌或已有更新取词请求：立即停止 */
    isStale(): boolean;
    /** 当前时间（测试可注入） */
    now?(): number;
}

export interface IAutoLyricSearchOptions {
    /** 单个插件阶段（搜索 / 取词）的时限 */
    stepTimeoutMs: number;
    /** 整次自动搜索的总时限 */
    budgetMs: number;
}

export const AUTO_LYRIC_STEP_TIMEOUT_MS = 5000;
export const AUTO_LYRIC_BUDGET_MS = 15000;
const TIMEOUT = Symbol('timeout');

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMEOUT> {
    if (ms <= 0) return Promise.resolve(TIMEOUT);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<typeof TIMEOUT>((resolve) => {
        timer = setTimeout(() => resolve(TIMEOUT), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** 判断一份歌词源是否真的有可用内容 */
export function hasUsableLyric(source: ILyric.ILyricSource | null | undefined): boolean {
    if (!source) return false;
    if (Array.isArray(source.lines) && source.lines.length > 0) return true;
    return Boolean(
        (typeof source.rawLrc === 'string' && source.rawLrc.trim()) ||
        (typeof source.lrc === 'string' && source.lrc.trim()),
    );
}

/** 插件搜索结果里的前两条候选（字段畸形的一律丢弃） */
function toLyricCandidates(result: unknown): IMusic.IMusicItem[] {
    const data = (result as { data?: unknown } | null | undefined)?.data;
    if (!Array.isArray(data)) return [];
    return data
        .slice(0, 2)
        .filter((item): item is IMusic.IMusicItem => !!item && typeof item === 'object');
}

/**
 * 在当前插件以外的歌词插件里自动找这首歌的歌词。
 * 命中返回歌词源与来源 platform；找不到 / 超时 / 全部失败返回 null。
 */
export async function searchLyricAcrossPlugins(
    target: IMusic.IMusicItem,
    deps: IAutoLyricSearchDeps,
    options: IAutoLyricSearchOptions = {
        stepTimeoutMs: AUTO_LYRIC_STEP_TIMEOUT_MS,
        budgetMs: AUTO_LYRIC_BUDGET_MS,
    },
): Promise<{ lyric: ILyric.ILyricSource; match: IMusic.IMusicItem; platform: string } | null> {
    const query = similarSearchTitle(target);
    if (!query) return null;
    const now = deps.now ?? Date.now;
    const deadline = now() + options.budgetMs;

    let plugins: ReadonlyArray<IAutoLyricSearchPlugin>;
    try {
        plugins = deps.getPlugins();
    } catch {
        return null;
    }

    for (const plugin of plugins) {
        if (plugin.platform === target.platform) continue;
        if (deps.isStale()) return null;
        const remaining = deadline - now();
        if (remaining <= 0) return null;

        // 搜索：超时 / 抛错 / 畸形结果都只当这个插件没找到
        let searched: unknown = null;
        try {
            const result = await withTimeout(
                deps.search(plugin.hash, query),
                Math.min(options.stepTimeoutMs, remaining),
            );
            if (result !== TIMEOUT) searched = result;
        } catch {
            searched = null;
        }
        if (deps.isStale()) return null;
        if (searched === null) continue;

        const match = pickSimilarMusic(target, toLyricCandidates(searched));
        if (!match) continue;
        if (deps.isStale()) return null;

        const remainForLyric = deadline - now();
        if (remainForLyric <= 0) return null;
        try {
            const lyric = await withTimeout(
                deps.getLyric(match),
                Math.min(options.stepTimeoutMs, remainForLyric),
            );
            if (lyric !== TIMEOUT && hasUsableLyric(lyric)) {
                if (deps.isStale()) return null;
                return { lyric: lyric as ILyric.ILyricSource, match, platform: plugin.platform };
            }
        } catch {
            // 该插件的歌词获取失败：继续下一个
        }
    }
    return null;
}
