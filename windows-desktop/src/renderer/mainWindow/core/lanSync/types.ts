/** 局域网同步的公共类型（桌面端） */
import type { ILanSyncEvent, ILanSyncLocalInfo, ILanSyncPeer } from '@appTypes/infra/lanSync';

import type { LanSyncRole } from './protocol';

export type LanSyncStatus = 'off' | 'starting' | 'ready' | 'error';

/** 播放器状态归一值（与移动端一致） */
export type PlaybackState = 'idle' | 'playing' | 'paused' | 'buffering' | 'stopped';

/** 桌面端播放器适配接口：协调器只依赖它，便于单测 */
export interface LanSyncPlayer {
    /** 当前曲目（可为精简条目；完整数据走 getRawMusic） */
    getCurrentMusic(): IMusic.IMusicItem | null;
    /** 当前曲目的完整数据（含插件透传字段与内嵌音源）；取不到时回退精简条目 */
    getRawMusic(): Promise<IMusic.IMusicItem | null>;
    getPlaybackState(): PlaybackState;
    /** 进度镜像（界面更新周期，略有滞后） */
    getProgress(): { position: number; duration: number; buffered: number };
    /** 实时进度（直接问解码器） */
    getProgressNow(): Promise<{
        position: number;
        duration: number;
        buffered: number;
    }>;
    getPlaybackRate(): number;
    getVolume(): number;
    play(item: IMusic.IMusicItem): Promise<void>;
    /** 恢复播放当前曲目（不切歌；无音源时由播放器自行重新加载） */
    resume(): Promise<void>;
    pause(): Promise<void>;
    seekTo(seconds: number): Promise<void>;
    setVolume(volume: number): Promise<void>;
    /** 用户显式设置播放速率（会持久化偏好） */
    setPlaybackRate(rate: number): Promise<void>;
    /**
     * 仅调整解码输出速率（局域网同步追平用），不改用户偏好、不持久化、不推 UI；
     * 传 null 恢复为用户偏好速率。
     */
    setSyncRate(rate: number | null): Promise<void>;
}

/** 传输层（主进程桥）接口；语义与移动端 native/lanSync 一致 */
export interface ILanSyncNative {
    readonly available: boolean;
    getDeviceId(): string;
    getDisplayName(): string;
    isLanAvailable(): Promise<boolean>;
    start(displayName: string, role: LanSyncRole): Promise<ILanSyncLocalInfo>;
    stop(): Promise<void>;
    setRole(role: LanSyncRole): Promise<void>;
    getPeers(): Promise<ILanSyncPeer[]>;
    sendState(json: string): Promise<number>;
    sendToPeer(peerId: string, json: string): Promise<void>;
    onEvent(cb: (event: ILanSyncEvent) => void): () => void;
}

export interface LanSyncDeps {
    native: ILanSyncNative;
    player: LanSyncPlayer;
    /** 读取持久化的角色 */
    getSavedRole?: () => unknown;
    /** 持久化角色 */
    saveRole?: (role: LanSyncRole) => void;
    now?: () => number;
}

export type { LanSyncRole };
