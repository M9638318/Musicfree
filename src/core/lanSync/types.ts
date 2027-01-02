/** 局域网同步的公共类型 */
import type { LanSyncRole } from './protocol';
import type { IConfig } from '@/core/config';
import type { INativeLanSync, LanSyncPeer } from '@/native/lanSync';
import type { MusicItem } from '@/types';

export type LanSyncStatus = 'off' | 'starting' | 'ready' | 'error';

export type { LanSyncPeer };

export interface LanSyncPlayer {
    getCurrentMusic(): MusicItem | null;
    getPlaybackState(): string;
    getProgress(): { position: number; duration: number; buffered: number };
    /** 实时进度（直接问解码器）；缺省时退回 getProgress 的 500ms 镜像 */
    getProgressNow?: () => Promise<{
        position: number;
        duration: number;
        buffered: number;
    }>;
    getPlaybackRate(): number;
    play(item?: MusicItem): Promise<void>;
    pause(): Promise<void>;
    seekTo(seconds: number): Promise<void>;
    setPlaybackRate(rate: number): Promise<void>;
    /**
     * 仅调整解码输出速率（局域网同步追平用），不改用户偏好、不写会话、不推 UI；
     * 传 null 恢复为用户偏好速率。缺省时退回 setPlaybackRate。
     */
    setSyncRate?: (rate: number | null) => Promise<void>;
}

export interface LanSyncDeps {
    config: IConfig;
    native: INativeLanSync;
    player: LanSyncPlayer;
    now?: () => number;
}

export type { LanSyncRole };
