import { showToast } from '@/components/overlay';
import { pluginManager, type Plugin } from '@/core/plugin';
import { t } from '@/i18n';
import { getObject, getOrCreateMMKV, setObject } from '@/infra/storage';

import { matchPlaylistTracks, type PlaylistTrackMatch } from './matching';

import type { PlaylistTextTrack } from './parse';
import type { MusicItem } from '@/types';

const STORAGE_ID = 'playlist-text-import';
const STATE_KEY = 'backgroundMatch';
/** 每完成多少首或间隔多久落一次盘，避免逐首写大 JSON 卡 UI */
const PERSIST_STEP = 5;
const PERSIST_INTERVAL_MS = 1000;

export type MatchStatus =
    | 'idle'
    | 'running'
    | 'done'
    | 'interrupted'
    | 'failed';

export interface MatchState {
    status: MatchStatus;
    fileName: string;
    tracks: PlaylistTextTrack[];
    results: (PlaylistTrackMatch | undefined)[];
    completed: number;
}

type PersistedState = Omit<MatchState, 'results'> & {
    results: (PlaylistTrackMatch | null)[];
};

const EMPTY_STATE: MatchState = {
    status: 'idle',
    fileName: '',
    tracks: [],
    results: [],
    completed: 0,
};

function store() {
    return getOrCreateMMKV(STORAGE_ID);
}

function persist(state: MatchState): void {
    setObject(store(), STATE_KEY, {
        ...state,
        results: state.results.map(result => result ?? null),
    } satisfies PersistedState);
}

function load(): MatchState {
    const raw = getObject<PersistedState>(store(), STATE_KEY);
    if (!raw || !Array.isArray(raw.tracks) || !Array.isArray(raw.results)) {
        return EMPTY_STATE;
    }
    const results = raw.tracks.map(
        (_, index) => raw.results[index] ?? undefined,
    );
    return {
        // 进程重启后不可能还有任务在跑，转为可断点续跑的 interrupted
        status: raw.status === 'running' ? 'interrupted' : raw.status,
        fileName: raw.fileName ?? '',
        tracks: raw.tracks,
        results,
        completed: results.filter(Boolean).length,
    };
}

let state: MatchState = load();
/** 递增令牌：选了新文件或重跑时让旧任务的回调全部失效 */
let runToken = 0;
let lastPersistedCount = 0;
const listeners = new Set<() => void>();

function emit(): void {
    for (const listener of listeners) {
        listener();
    }
}

export function subscribeMatch(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function getMatchState(): MatchState {
    return state;
}

/** 选好文件、解析完成后调用：记录文件并作废此前任务 */
export function prepareFile(
    fileName: string,
    tracks: PlaylistTextTrack[],
): void {
    runToken += 1;
    state = {
        status: 'idle',
        fileName,
        tracks,
        results: Array.from({ length: tracks.length }, () => undefined),
        completed: 0,
    };
    persist(state);
    emit();
}

function getPlugins(): Plugin[] | undefined {
    const plugins = pluginManager.getSearchablePlugins('music');
    if (plugins.length === 0) {
        showToast(t('playlistTextImport.noSearchPlugin'), { type: 'info' });
        return undefined;
    }
    return plugins;
}

/** 发起匹配；返回后页面可随时退出，任务继续在应用内运行 */
function launch(plugins: Plugin[], resume: boolean): boolean {
    const token = ++runToken;
    const results = resume
        ? state.results
        : Array.from({ length: state.tracks.length }, () => undefined);
    const completed = resume ? state.completed : 0;
    state = { ...state, status: 'running', results, completed };
    persist(state);
    emit();

    lastPersistedCount = completed;
    let lastPersistAt = Date.now();

    void matchPlaylistTracks(
        state.tracks,
        plugins,
        nextCompleted => {
            if (token !== runToken) {
                return;
            }
            state = { ...state, completed: nextCompleted };
            if (
                nextCompleted - lastPersistedCount >= PERSIST_STEP ||
                Date.now() - lastPersistAt >= PERSIST_INTERVAL_MS
            ) {
                persist(state);
                lastPersistedCount = nextCompleted;
                lastPersistAt = Date.now();
            }
            emit();
        },
        resume ? results : undefined,
    )
        .then(finalResults => {
            if (token !== runToken) {
                return;
            }
            const matched = finalResults.filter(
                result => result?.selected != null,
            ).length;
            state = {
                ...state,
                status: 'done',
                results: finalResults,
                completed: finalResults.length,
            };
            persist(state);
            emit();
            showToast(
                t('playlistTextImport.matchCompletedToast', {
                    matched,
                    total: finalResults.length,
                }),
                { type: 'success' },
            );
        })
        .catch(() => {
            if (token !== runToken) {
                return;
            }
            state = { ...state, status: 'failed' };
            persist(state);
            emit();
            showToast(t('playlistTextImport.matchFailed'), { type: 'error' });
        });
    return true;
}

export function startMatching(): boolean {
    if (state.status === 'running' || state.tracks.length === 0) {
        return false;
    }
    const plugins = getPlugins();
    return plugins ? launch(plugins, false) : false;
}

/** 进程被杀或中断后，只补跑尚未完成的曲目 */
export function resumeMatching(): boolean {
    if (state.status === 'running' || state.tracks.length === 0) {
        return false;
    }
    const plugins = getPlugins();
    return plugins ? launch(plugins, true) : false;
}

export function selectCandidate(index: number, item?: MusicItem): void {
    const results = state.results.map((entry, entryIndex) => {
        if (entryIndex !== index || !entry) {
            return entry;
        }
        return item
            ? { ...entry, selected: item, status: 'matched' as const }
            : {
                  ...entry,
                  selected: undefined,
                  status:
                      entry.candidates.length > 0
                          ? ('review' as const)
                          : ('missing' as const),
              };
    });
    state = { ...state, results };
    persist(state);
    emit();
}

export function clearMatchingResults(): void {
    runToken += 1;
    state = {
        ...state,
        status: 'idle',
        results: Array.from({ length: state.tracks.length }, () => undefined),
        completed: 0,
    };
    persist(state);
    emit();
}
