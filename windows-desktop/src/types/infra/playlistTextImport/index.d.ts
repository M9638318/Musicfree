/**
 * playlistTextImport — 类型约定（IPC / preload / 渲染进程共享）
 */
import type { IAudioSizeProbe } from '@common/trialDetect';

export type PlaylistTextEncodingName =
    'utf-8' | 'utf-8-bom' | 'utf-16le' | 'utf-16be' | 'gbk' | 'gb2312' | 'gb18030' | 'big5';

export type PlaylistTextOrderName = 'title-artist' | 'artist-title';

export interface IPlaylistTextFileResult {
    cancelled?: boolean;
    error?: 'too_large' | 'not_file' | 'read_failed';
    fileName?: string;
    text?: string;
    encoding?: PlaylistTextEncodingName;
    confidence?: number;
    size?: number;
}

export interface IProbeAudioSizeRequest {
    url: string;
    headers?: Record<string, string>;
    userAgent?: string;
    timeoutMs: number;
}

export interface IPersistTrack {
    lineNumber: number;
    title: string;
    artist?: string;
    album?: string;
}

export interface IPersistCandidate {
    item: IMusic.IMusicItem;
    score: number;
}

export type PersistedMatchStatus = 'matched' | 'review' | 'missing' | 'skipped';

export interface IPersistTrackResult {
    track: IPersistTrack;
    candidates: IPersistCandidate[];
    selected?: IMusic.IMusicItem;
    status: PersistedMatchStatus;
}

export type PlaylistImportStatus =
    'idle' | 'running' | 'paused' | 'done' | 'interrupted' | 'failed';

export interface IPersistedImportState {
    version: 1;
    status: PlaylistImportStatus;
    fileName: string;
    encoding?: PlaylistTextEncodingName;
    order: PlaylistTextOrderName;
    tracks: IPersistTrack[];
    results: Array<IPersistTrackResult | null>;
    /** 已处理（含手选 / 跳过）的曲目数 */
    completed: number;
    duplicates?: number;
    skippedLines?: number;
    updatedAt: number;
}

/** preload 暴露给渲染进程的接口 */
export interface IPlaylistTextImportMod {
    selectFile(): Promise<IPlaylistTextFileResult>;
    readFile(filePath: string): Promise<IPlaylistTextFileResult>;
    loadState(): Promise<IPersistedImportState | null>;
    saveState(state: IPersistedImportState): Promise<boolean>;
    clearState(): Promise<void>;
    probeAudioSize(request: IProbeAudioSizeRequest): Promise<IAudioSizeProbe | null>;
}
