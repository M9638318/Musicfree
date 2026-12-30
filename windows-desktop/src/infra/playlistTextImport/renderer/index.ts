/* eslint-disable max-lines -- 导入任务的单例状态机集中在一个文件，便于保证状态与持久化一致 */
/**
 * playlistTextImport — 渲染进程状态与后台匹配任务
 *
 * - 模块级单例：离开导入页面后任务继续在后台运行，完成后状态落盘
 * - 任务进度通过主进程原子写入 userData/playlist-text-import.json；应用重启后转为「已中断」可断点续跑
 * - 使用桌面端已有的 pluginManager / playlistManager / 数据存储体系，不引入新的存储方案
 */
import { QUALITY_KEYS } from '@common/constant';
import { compositeKey } from '@common/mediaKey';
import pluginManager from '@infra/pluginManager/renderer';
import playlistManager from '@infra/playlist/renderer';
import type {
    IPersistedImportState,
    IPersistTrack,
    IPersistTrackResult,
    IPlaylistTextFileResult,
    IPlaylistTextImportMod,
    PlaylistImportStatus,
    PlaylistTextEncodingName,
    PlaylistTextOrderName,
} from '@appTypes/infra/playlistTextImport';
import {
    CONTEXT_BRIDGE_KEY,
    MATCH_CONCURRENCY,
    MAX_PLAYLIST_TRACKS,
    PERSIST_INTERVAL_MS,
    PERSIST_STEP,
} from '../common/constant';
import { parsePlaylistTextDetailed, type PlaylistTextOrder } from '../common/parse';
import { matchOneTrack, createAggregatedSearcher, type IMatchRunnerDeps } from './matchRunner';
import type { IPlayabilityDeps } from '../common/playability';
interface IMod {
    selectFile(): Promise<IPlaylistTextFileResult>;
    readFile(filePath: string): Promise<IPlaylistTextFileResult>;
    loadState(): Promise<IPersistedImportState | null>;
    saveState(state: IPersistedImportState): Promise<boolean>;
    clearState(): Promise<void>;
    probeAudioSize: IPlaylistTextImportMod['probeAudioSize'];
}
const mod = window[CONTEXT_BRIDGE_KEY as any] as unknown as IMod;
export type ImportErrorCode =
    | 'too_large'
    | 'not_file'
    | 'read_failed'
    | 'no_tracks'
    | 'too_many_tracks'
    | 'no_search_plugin'
    | 'match_failed';
export interface IImportState {
    status: PlaylistImportStatus;
    fileName: string;
    encoding?: PlaylistTextEncodingName;
    order: PlaylistTextOrderName;
    tracks: IPersistTrack[];
    results: Array<IPersistTrackResult | null>;
    completed: number;
    duplicates: number;
    skippedLines: number;
    /** 是否持有原文（仅本次会话；重启后切换行顺序需要重新选择文件） */
    rawTextAvailable: boolean;
    error?: ImportErrorCode;
}
const EMPTY_STATE: IImportState = {
    status: 'idle',
    fileName: '',
    order: 'title-artist',
    tracks: [],
    results: [],
    completed: 0,
    duplicates: 0,
    skippedLines: 0,
    rawTextAvailable: false,
};
let state: IImportState = { ...EMPTY_STATE };
let rawText = '';
let initialized = false;
let initPromise: Promise<void> | null = null;
let runToken = 0;
let lastPersistedCount = 0;
let lastPersistAt = 0;
let persistChain: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();

function emit(): void {
    for (const listener of listeners) {
        listener();
    }
}

export function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function getState(): IImportState {
    return state;
}

function bumpToken(): number {
    runToken += 1;
    return runToken;
}

function countProcessed(results: Array<IPersistTrackResult | null>): number {
    let count = 0;
    for (const result of results) {
        if (result) count += 1;
    }
    return count;
}

function toPersisted(current: IImportState): IPersistedImportState {
    return {
        version: 1,
        status: current.status,
        fileName: current.fileName,
        encoding: current.encoding,
        order: current.order,
        tracks: current.tracks,
        results: current.results,
        completed: current.completed,
        duplicates: current.duplicates,
        skippedLines: current.skippedLines,
        updatedAt: Date.now(),
    };
}

/** 串行落盘：只保留最新一份，避免并发写互相覆盖 */
function persist(current: IImportState = state): void {
    const payload = toPersisted(current);
    persistChain = persistChain.then(() => mod.saveState(payload)).catch(() => false);
}

/** 立即保存任务进度（「保存任务进度」按钮） */
export async function saveNow(): Promise<boolean> {
    const payload = toPersisted(state);
    persistChain = persistChain.then(() => mod.saveState(payload)).catch(() => false);
    const ok = await persistChain;
    return ok !== false;
}

/** 读取上次保存的任务（应用启动 / 首次进入导入页时调用） */
export function init(): Promise<void> {
    if (initialized) return initPromise ?? Promise.resolve();
    initialized = true;
    initPromise = (async () => {
        try {
            const saved = await mod.loadState();
            if (!saved || saved.version !== 1) return;
            const results = saved.tracks.map((_, index) => saved.results[index] ?? null);
            state = {
                status: saved.status === 'running' ? 'interrupted' : saved.status,
                fileName: saved.fileName ?? '',
                encoding: saved.encoding,
                order: saved.order === 'artist-title' ? 'artist-title' : 'title-artist',
                tracks: saved.tracks,
                results,
                completed: countProcessed(results),
                duplicates: saved.duplicates ?? 0,
                skippedLines: saved.skippedLines ?? 0,
                rawTextAvailable: false,
            };
            emit();
        } catch {
            // 读取失败按无任务处理
        }
    })();
    return initPromise;
}

function errorCodeFromFileResult(result: IPlaylistTextFileResult): ImportErrorCode | null {
    if (result.error === 'too_large') return 'too_large';
    if (result.error === 'not_file') return 'not_file';
    if (result.error === 'read_failed') return 'read_failed';
    return null;
}

/** 解析文本并开始新的导入任务；返回是否成功 */
function prepareText(
    fileName: string,
    text: string,
    encoding: PlaylistTextEncodingName | undefined,
    order: PlaylistTextOrderName,
): boolean {
    bumpToken();
    rawText = text;
    const parsed = parsePlaylistTextDetailed(text, order as PlaylistTextOrder);
    if (parsed.tracks.length === 0) {
        state = { ...EMPTY_STATE, order, error: 'no_tracks', rawTextAvailable: false };
        rawText = '';
        void mod.clearState().catch(() => {});
        emit();
        return false;
    }
    if (parsed.tracks.length > MAX_PLAYLIST_TRACKS) {
        state = { ...EMPTY_STATE, order, error: 'too_many_tracks', rawTextAvailable: false };
        rawText = '';
        void mod.clearState().catch(() => {});
        emit();
        return false;
    }
    state = {
        status: 'idle',
        fileName,
        encoding,
        order,
        tracks: parsed.tracks,
        results: parsed.tracks.map((): IPersistTrackResult | null => null),
        completed: 0,
        duplicates: parsed.duplicates,
        skippedLines: parsed.skippedLines,
        rawTextAvailable: true,
    };
    persist();
    emit();
    return true;
}

function applyFileResult(result: IPlaylistTextFileResult): boolean {
    if (result.cancelled) return false;
    const errorCode = errorCodeFromFileResult(result);
    if (errorCode) {
        bumpToken();
        rawText = '';
        state = { ...EMPTY_STATE, order: state.order, error: errorCode };
        void mod.clearState().catch(() => {});
        emit();
        return false;
    }
    if (typeof result.text !== 'string' || !result.fileName) {
        state = { ...state, error: 'read_failed' };
        emit();
        return false;
    }
    return prepareText(result.fileName, result.text, result.encoding, state.order);
}

/** 手动选择 TXT 文件（系统对话框在主进程弹出） */
export async function selectFile(): Promise<boolean> {
    if (state.status === 'running') return false;
    try {
        const result = await mod.selectFile();
        return applyFileResult(result);
    } catch {
        state = { ...state, error: 'read_failed' };
        emit();
        return false;
    }
}

/** 拖放 TXT 文件：由页面取到本地路径后调用 */
export async function importFilePath(filePath: string): Promise<boolean> {
    if (state.status === 'running') return false;
    try {
        const result = await mod.readFile(filePath);
        return applyFileResult(result);
    } catch {
        state = { ...state, error: 'read_failed' };
        emit();
        return false;
    }
}

/** 切换行顺序（歌名-歌手 / 歌手-歌名）；有原文时立即重新解析，否则需重新选择文件 */
export function setOrder(order: PlaylistTextOrderName): boolean {
    if (state.status === 'running') return false;
    if (state.order === order) return true;
    if (state.tracks.length > 0) {
        if (!rawText) {
            state = { ...EMPTY_STATE, order, error: undefined };
            void mod.clearState().catch(() => {});
            emit();
            return false;
        }
        const fileName = state.fileName;
        const encoding = state.encoding;
        state = { ...EMPTY_STATE, order };
        return prepareText(fileName, rawText, encoding, order);
    }
    state = { ...state, order };
    emit();
    return true;
}

// ─── 播放性校验依赖（渲染进程真实实现） ───

function buildPlayabilityDeps(): IPlayabilityDeps {
    return {
        supportsGetMediaSource: (platform) =>
            pluginManager.isSupportFeatureMethod(platform, 'getMediaSource'),
        hasAnyGetMediaSource: () => pluginManager.getSupportedPlugin('getMediaSource').length > 0,
        getSourcePluginPlatforms: () =>
            pluginManager.getSortedSupportedPlugin('getMediaSource').map((p) => p.platform),
        getMediaSource: async (platform, item, quality) => {
            const plugin = pluginManager.getPluginByPlatform(platform);
            if (!plugin) return null;
            const result = await pluginManager.adapters.getMediaSource({
                hash: plugin.hash,
                musicItem: item,
                quality,
                qualityOrder: QUALITY_KEYS,
                qualityFallbackOrder: 'lower',
            });
            return result ?? null;
        },
        probeAudioSize: (source, timeoutMs) => mod.probeAudioSize({ ...source, timeoutMs }),
    };
}

function buildRunnerDeps(): IMatchRunnerDeps {
    const plugins = pluginManager.getSortedSearchablePlugins('music');
    return {
        search: createAggregatedSearcher(
            plugins.map((p) => p.hash),
            (hash, query) =>
                pluginManager.callPluginMethod({
                    hash,
                    method: 'search',
                    args: [query, 1, 'music'],
                }),
        ),
        getPlayabilityDeps: buildPlayabilityDeps,
    };
}

// ─── 后台匹配 ───

function maybePersist(): void {
    const now = Date.now();
    if (
        state.completed - lastPersistedCount >= PERSIST_STEP ||
        now - lastPersistAt >= PERSIST_INTERVAL_MS
    ) {
        persist();
        lastPersistedCount = state.completed;
        lastPersistAt = now;
    }
}

function waitWhilePaused(token: number): Promise<void> {
    return new Promise((resolve) => {
        const check = () => {
            if (token !== runToken) {
                resolve();
                return;
            }
            if (state.status !== 'paused') {
                resolve();
                return;
            }
            setTimeout(check, 80);
        };
        check();
    });
}

async function runWorkers(token: number): Promise<void> {
    let cursor = 0;
    const total = state.tracks.length;
    const worker = async () => {
        while (true) {
            if (token !== runToken) return;
            if (state.status === 'paused') {
                await waitWhilePaused(token);
                if (token !== runToken) return;
            }
            if (state.status !== 'running') return;

            // 找下一首尚未处理的曲目（跳过已完成、已手选、已跳过的）
            let index = -1;
            while (cursor < total) {
                if (state.results[cursor] == null) {
                    index = cursor;
                    cursor += 1;
                    break;
                }
                cursor += 1;
            }
            if (index < 0) return;

            const track = state.tracks[index];
            let result: IPersistTrackResult;
            try {
                result = await matchOneTrack(track, buildRunnerDeps());
            } catch {
                result = { track, candidates: [], status: 'missing' };
            }
            if (token !== runToken) return;
            // 匹配期间用户可能已手动跳过 / 改选：不覆盖已有结果
            if (state.results[index] != null) continue;
            const results = state.results.slice();
            results[index] = result;
            state = {
                ...state,
                results,
                completed: countProcessed(results),
            };
            maybePersist();
            emit();
        }
    };

    const pendingCount = state.results.filter((r) => r == null).length;
    const workerCount = Math.max(1, Math.min(MATCH_CONCURRENCY, pendingCount));
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    if (token !== runToken) return;
    if (state.status === 'running') {
        state = { ...state, status: 'done', completed: countProcessed(state.results) };
        persist();
        emit();
    }
}

function launch(): 'ok' | 'no_search_plugin' | 'busy' {
    if (state.status === 'running') return 'busy';
    if (state.tracks.length === 0) return 'busy';
    if (pluginManager.getSortedSearchablePlugins('music').length === 0) {
        state = { ...state, error: 'no_search_plugin' };
        emit();
        return 'no_search_plugin';
    }
    const token = bumpToken();
    state = { ...state, status: 'running', error: undefined };
    lastPersistedCount = state.completed;
    lastPersistAt = Date.now();
    persist();
    emit();
    void runWorkers(token).catch(() => {
        if (token !== runToken) return;
        state = { ...state, status: 'failed', error: 'match_failed' };
        persist();
        emit();
    });
    return 'ok';
}

/** 开始匹配（从当前未处理的位置开始；全部已处理时等同重新匹配） */
export async function startMatching(): Promise<'ok' | 'no_search_plugin' | 'busy'> {
    await init();
    await pluginManager.whenReady().catch(() => {});
    if (state.results.length > 0 && state.results.every((r) => r != null)) {
        return retryAll();
    }
    return launch();
}

/** 暂停：当前进行中的歌曲完成后停下，不再领取新曲目 */
export function pauseMatching(): void {
    if (state.status !== 'running') return;
    state = { ...state, status: 'paused' };
    persist();
    emit();
}

/** 继续匹配（暂停 / 应用重启后的中断恢复） */
export function resumeMatching(): 'ok' | 'no_search_plugin' | 'busy' {
    if (state.status === 'running') return 'busy';
    if (state.tracks.length === 0) return 'busy';
    if (state.results.every((r) => r != null)) return 'busy';
    return launch();
}

/** 重新匹配：清空全部结果后从第一首开始 */
export async function retryAll(): Promise<'ok' | 'no_search_plugin' | 'busy'> {
    if (state.status === 'running') return 'busy';
    await pluginManager.whenReady().catch(() => {});
    bumpToken();
    state = {
        ...state,
        status: 'idle',
        results: state.tracks.map((): IPersistTrackResult | null => null),
        completed: 0,
        error: undefined,
    };
    persist();
    emit();
    return launch();
}

/** 重新匹配单首 */
export async function rematchTrack(index: number): Promise<void> {
    if (state.status === 'running') return;
    const track = state.tracks[index];
    if (!track) return;
    const token = runToken;
    const results = state.results.slice();
    results[index] = null;
    state = { ...state, results, completed: countProcessed(results) };
    emit();
    let result: IPersistTrackResult;
    try {
        result = await matchOneTrack(track, buildRunnerDeps());
    } catch {
        result = { track, candidates: [], status: 'missing' };
    }
    if (token !== runToken) return;
    if (state.results[index] != null) {
        // 匹配期间状态被其它操作更新（如重新匹配 / 跳过），以新状态为准
        return;
    }
    const next = state.results.slice();
    next[index] = result;
    state = { ...state, results: next, completed: countProcessed(next) };
    persist();
    emit();
}

/** 手选候选（传 undefined 取消选择回到待确认 / 未匹配） */
export function selectCandidate(index: number, item?: IMusic.IMusicItem): void {
    const current = state.results[index];
    if (!current) return;
    const results = state.results.slice();
    if (item) {
        results[index] = { ...current, selected: item, status: 'matched' };
    } else {
        results[index] = {
            ...current,
            selected: undefined,
            status: current.candidates.length > 0 ? 'review' : 'missing',
        };
    }
    state = { ...state, results };
    persist();
    emit();
}

/** 跳过一首歌（不计入最终歌单，也不再匹配它） */
export function skipTrack(index: number): void {
    const track = state.tracks[index];
    if (!track) return;
    const results = state.results.slice();
    const current = results[index];
    results[index] = {
        track,
        candidates: current?.candidates ?? [],
        selected: undefined,
        status: 'skipped',
    };
    state = { ...state, results, completed: countProcessed(results) };
    persist();
    emit();
}

/** 取消跳过，恢复到未处理状态 */
export function unskipTrack(index: number): void {
    if (state.status === 'running') return;
    const track = state.tracks[index];
    if (!track) return;
    const results = state.results.slice();
    const current = results[index];
    if (current?.status !== 'skipped') return;
    results[index] = null;
    state = { ...state, results, completed: countProcessed(results) };
    persist();
    emit();
}

/** 按 TXT 原始顺序，把已匹配（且未被跳过）的歌曲写入新建的本地歌单 */
export async function createLocalPlaylist(): Promise<{
    playlistId: string;
    added: number;
    duplicates: number;
} | null> {
    const items: IMusic.IMusicItem[] = [];
    const seen = new Set<string>();
    let duplicates = 0;
    for (const result of state.results) {
        const item = result?.selected;
        if (!item || result?.status === 'skipped') continue;
        const key = compositeKey(item.platform, String(item.id));
        if (seen.has(key)) {
            duplicates += 1;
            continue;
        }
        seen.add(key);
        items.push(item);
    }
    if (items.length === 0) return null;
    const fileTitle = state.fileName.replace(/\.txt$/i, '').trim();
    const title = fileTitle || 'TXT 歌单';
    const playlist = await playlistManager.addPlaylist(title);
    const result = await playlistManager.addMusicToPlaylist(items, playlist.id);
    return { playlistId: playlist.id, added: result.added, duplicates };
}

/** 清空当前任务（也删除持久化文件） */
export function clearAll(): void {
    bumpToken();
    rawText = '';
    state = { ...EMPTY_STATE, order: state.order };
    void mod.clearState().catch(() => {});
    emit();
}
export function clearError(): void {
    if (!state.error) return;
    state = { ...state, error: undefined };
    emit();
}

export type { IPersistTrack, IPersistTrackResult };
