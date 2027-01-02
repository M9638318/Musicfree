/**
 * 局域网多设备同步的线协议（TCP 每行一条 JSON 文本，UTF-8）。
 * 纯计算模块，不碰原生与播放器，便于单测。
 */
import { isFiniteNumber, isNonEmptyString } from '@/utils/guards';

import type { MusicItem } from '@/types';

export type LanSyncRole = 'off' | 'master' | 'slave';

/** 跨设备传递的曲目身份 + 展示字段；不传插件私有 DTO */
export interface SyncSong {
    platform: string;
    id: string;
    title: string;
    artist: string;
    album: string;
    artwork: string;
    duration: number;
}

/** 主设备广播的权威播放状态 */
export interface StateFrame {
    t: 'state';
    masterId: string;
    song: SyncSong | null;
    state: string;
    /** 主设备发出该帧时的播放进度（毫秒） */
    positionMs: number;
    /** 主设备发出该帧时的 wall clock（Date.now()） */
    wallClockMs: number;
    /** 归一化媒体音量 0..1 */
    volume: number;
    rate: number;
    seq: number;
}

/** 角色切换指令：主设备可把某台从设备提拔为主，自己退为从 */
export interface SetRoleFrame {
    t: 'setRole';
    role: 'master' | 'slave';
    from: string;
}

/** 从设备回执：用于主设备面板显示同步状态 */
export interface AckFrame {
    t: 'ack';
    id: string;
    positionMs: number;
    wallClockMs: number;
    driftMs: number;
}

export type CommandFrame = StateFrame | SetRoleFrame | AckFrame;

export function isLanSyncRole(value: unknown): value is LanSyncRole {
    return value === 'off' || value === 'master' || value === 'slave';
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isSyncSong(value: unknown): value is SyncSong {
    return (
        isRecord(value) &&
        isNonEmptyString(value.platform) &&
        isNonEmptyString(value.id) &&
        typeof value.title === 'string' &&
        typeof value.artist === 'string' &&
        typeof value.album === 'string' &&
        typeof value.artwork === 'string' &&
        isFiniteNumber(value.duration)
    );
}

export function isStateFrame(value: unknown): value is StateFrame {
    return (
        isRecord(value) &&
        value.t === 'state' &&
        isNonEmptyString(value.masterId) &&
        (value.song === null || isSyncSong(value.song)) &&
        typeof value.state === 'string' &&
        isFiniteNumber(value.positionMs) &&
        isFiniteNumber(value.wallClockMs) &&
        isFiniteNumber(value.volume) &&
        isFiniteNumber(value.rate) &&
        isFiniteNumber(value.seq)
    );
}

export function isSetRoleFrame(value: unknown): value is SetRoleFrame {
    return (
        isRecord(value) &&
        value.t === 'setRole' &&
        (value.role === 'master' || value.role === 'slave') &&
        isNonEmptyString(value.from)
    );
}

export function isAckFrame(value: unknown): value is AckFrame {
    return (
        isRecord(value) &&
        value.t === 'ack' &&
        isNonEmptyString(value.id) &&
        isFiniteNumber(value.positionMs) &&
        isFiniteNumber(value.wallClockMs) &&
        isFiniteNumber(value.driftMs)
    );
}

/** 解析一行收到的数据；非本协议的帧（如 TCP identify 握手）返回 null */
export function parseCommand(json: string): CommandFrame | null {
    const value: unknown = (() => {
        try {
            return JSON.parse(json);
        } catch {
            return null;
        }
    })();
    if (!isRecord(value)) {
        return null;
    }
    if (isStateFrame(value) || isSetRoleFrame(value) || isAckFrame(value)) {
        return value;
    }
    return null;
}

/** 把本机曲目压成线上最小身份字段，避免插件私有 DTO 跨设备传输 */
export function toSyncSong(item: MusicItem): SyncSong {
    return {
        platform: item.platform,
        id: item.id,
        title: item.title ?? '',
        artist: item.artist ?? '',
        album: item.album ?? '',
        artwork: item.artwork ?? '',
        duration: Number.isFinite(item.duration) ? item.duration : 0,
    };
}

/** 从线协议还原为本地 MusicItem；其余字段由各设备自己的插件 / meta 补全 */
export function toMusicItem(song: SyncSong): MusicItem {
    return {
        platform: song.platform,
        id: song.id,
        title: song.title,
        artist: song.artist,
        album: song.album,
        artwork: song.artwork,
        duration: song.duration,
    };
}

/** 曲目身份键；与 utils/media 的 platform+id 规则一致 */
export function songKey(song: SyncSong): string {
    return `${song.platform}\u0000${song.id}`;
}

export function clampVolume(volume: number): number {
    return Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1;
}

/**
 * 按主设备的时钟推算此刻从设备应处的位置（毫秒）。
 * wallClockMs + leadMs 给从设备留出解码与起播的余量；用于起播对齐与漂移纠偏。
 */
export function expectedPositionMs(
    frame: Pick<StateFrame, 'positionMs' | 'wallClockMs'>,
    nowMs: number,
    leadMs = 0,
): number {
    return Math.max(0, frame.positionMs + (nowMs - frame.wallClockMs) + leadMs);
}
