/**
 * TXT 歌单匹配执行器（渲染进程 / 单测共用）
 *
 * 单首流程：聚合搜索（歌名 + 歌手）→ 打分取前 5 → 逐个探测可播放且非试听 → 决定 matched / review / missing；
 * 未自动匹配时再用纯歌名补搜一次并重新判定。
 * 依赖（插件搜索、可用性校验）由调用方注入，便于替换测试。
 */
import type { IPersistTrack, IPersistTrackResult } from '@appTypes/infra/playlistTextImport';
import { PLUGIN_SEARCH_TIMEOUT_MS } from '../common/constant';
import { buildTrackMatch, rankMusicCandidates } from '../common/matching';
import {
    filterPlayableCandidates,
    withTimeoutOrNull,
    type IPlayabilityDeps,
} from '../common/playability';

export interface IMatchRunnerDeps {
    /** 用「歌名 歌手」等关键词搜索所有已启用音乐插件，返回合并后的候选（已过滤非数组结果） */
    search(query: string): Promise<unknown[]>;
    /** 取当前可用的播放性校验依赖 */
    getPlayabilityDeps(): IPlayabilityDeps;
    /** 单次搜索超时（默认 8 秒），测试可缩短 */
    searchTimeoutMs?: number;
}

/** 把插件搜索返回的原始结果整理成候选数组：畸形结果一律当空 */
export function toSearchItems(result: unknown): IMusic.IMusicItem[] {
    const data = (result as { data?: unknown } | null | undefined)?.data;
    if (!Array.isArray(data)) return [];
    return data.filter((item): item is IMusic.IMusicItem => !!item && typeof item === 'object');
}

/**
 * 聚合多个已启用插件的音乐搜索：并行发出，单个插件超时 / 抛错只丢弃该插件的结果。
 * 返回每个插件的原始结果片段（`search` 的返回值），由 toSearchItems 统一整理。
 */
export function createAggregatedSearcher(
    pluginHashes: readonly string[],
    callSearch: (hash: string, query: string) => Promise<unknown>,
    timeoutMs = PLUGIN_SEARCH_TIMEOUT_MS,
): (query: string) => Promise<unknown[]> {
    return async (query: string) => {
        const pages = await Promise.all(
            pluginHashes.map(async (hash) => {
                try {
                    return await withTimeoutOrNull(callSearch(hash, query), timeoutMs);
                } catch {
                    // 单个音源不可用不应阻断整份歌单的匹配
                    return null;
                }
            }),
        );
        return pages.flatMap((page) => (page == null ? [] : toSearchItems(page)));
    };
}

/** 对一份候选集合做「打分 → 可播放性过滤 → 匹配判定」；保留全部打分候选供人工改选 */
export async function verifyTrackMatch(
    track: IPersistTrack,
    items: readonly unknown[],
    playabilityDeps: IPlayabilityDeps,
): Promise<IPersistTrackResult> {
    const ranked = rankMusicCandidates(track, items);
    if (ranked.length === 0) {
        return { track, candidates: [], status: 'missing' };
    }
    const playable = await filterPlayableCandidates(
        ranked.map((candidate) => candidate.item),
        playabilityDeps,
    );
    const decision = buildTrackMatch(track, playable);
    return {
        track,
        candidates: ranked,
        selected: decision.selected,
        status: decision.status,
    };
}

/** 匹配单首曲目：先「歌名 + 歌手」，未自动匹配再用纯歌名补搜 */
export async function matchOneTrack(
    track: IPersistTrack,
    deps: IMatchRunnerDeps,
): Promise<IPersistTrackResult> {
    const playability = deps.getPlayabilityDeps();
    const query = [track.title, track.artist].filter(Boolean).join(' ').trim() || track.title;
    let items: unknown[] = [];
    try {
        items = await deps.search(query);
    } catch {
        items = [];
    }
    let match = await verifyTrackMatch(track, items, playability);
    if (match.status !== 'matched' && track.title && query !== track.title.trim()) {
        try {
            const titleOnly = await deps.search(track.title);
            items = [...items, ...titleOnly];
            match = await verifyTrackMatch(track, items, playability);
        } catch {
            // 补搜失败保留第一次结果
        }
    }
    return match;
}
