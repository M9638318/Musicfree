/**
 * 局域网多设备同步的线协议（TCP 每行一条 JSON 文本，UTF-8）。
 * 与移动端 src/core/lanSync/protocol.ts 保持一致，两端可互为主从。
 * 纯计算模块，不碰 IPC 与播放器，便于单测。
 * IMusic / IMedia 等来自 src/types/*.d.ts 的全局声明命名空间。
 */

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
    /** 归一化播放器音量 0..1 */
    volume: number;
    rate: number;
    seq: number;
    /**
     * 完整曲目信息（含插件透传字段与内嵌音源，已剥离歌词大字段）。
     * 从设备必须用它与主设备播放同一份内容；为兼容旧版对端可缺省，缺省时退回 song 的基础字段。
     */
    music?: IMusic.IMusicItem | null;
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
    /** false 表示本次没有可信的实测值（刚切歌或时钟尚未校准），主设备不应展示该数值 */
    measured?: boolean;
    /** 回执时从设备是否已完成主从时钟校准 */
    clockSynced?: boolean;
}

/** 从设备向主设备发起的时钟探测（NTP 式四时间戳测偏移） */
export interface PingFrame {
    t: 'ping';
    /** 发起方（从设备）id */
    id: string;
    seq: number;
    /** 从设备本机时钟的发送时刻 */
    t0: number;
}

/** 主设备对时钟探测的应答 */
export interface PongFrame {
    t: 'pong';
    /** 应答方（主设备）id */
    id: string;
    /** 请求方（从设备）id */
    to: string;
    seq: number;
    t0: number;
    /** 主设备收到 ping 时的主设备时钟 */
    t1: number;
    /** 主设备发出 pong 时的主设备时钟 */
    t2: number;
}

export type CommandFrame = StateFrame | SetRoleFrame | AckFrame | PingFrame | PongFrame;

export function isLanSyncRole(value: unknown): value is LanSyncRole {
    return value === 'off' || value === 'master' || value === 'slave';
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0;
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value);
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
        isFiniteNumber(value.seq) &&
        (value.music === undefined || value.music === null || isRecord(value.music))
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
        isFiniteNumber(value.driftMs) &&
        (value.measured === undefined || typeof value.measured === 'boolean') &&
        (value.clockSynced === undefined || typeof value.clockSynced === 'boolean')
    );
}

export function isPingFrame(value: unknown): value is PingFrame {
    return (
        isRecord(value) &&
        value.t === 'ping' &&
        isNonEmptyString(value.id) &&
        isFiniteNumber(value.seq) &&
        isFiniteNumber(value.t0)
    );
}

export function isPongFrame(value: unknown): value is PongFrame {
    return (
        isRecord(value) &&
        value.t === 'pong' &&
        isNonEmptyString(value.id) &&
        isNonEmptyString(value.to) &&
        isFiniteNumber(value.seq) &&
        isFiniteNumber(value.t0) &&
        isFiniteNumber(value.t1) &&
        isFiniteNumber(value.t2)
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
    if (
        isStateFrame(value) ||
        isSetRoleFrame(value) ||
        isAckFrame(value) ||
        isPingFrame(value) ||
        isPongFrame(value)
    ) {
        return value;
    }
    return null;
}

/** 把本机曲目压成线上最小身份字段，避免插件私有 DTO 跨设备传输 */
export function toSyncSong(item: IMusic.IMusicItem): SyncSong {
    return {
        platform: String(item.platform),
        id: String(item.id),
        title: item.title ?? '',
        artist: item.artist ?? '',
        album: item.album ?? '',
        artwork: typeof item.artwork === 'string' ? item.artwork : '',
        duration: Number.isFinite(item.duration) ? item.duration : 0,
    };
}

/** 从线协议还原为本地曲目；其余字段由本机自己的插件 / 数据库补全 */
export function toMusicItem(song: SyncSong): IMusic.IMusicItem {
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

/** 歌词等大字段不必随每次状态广播跨设备传输（从设备播放时不依赖它们） */
const SYNC_ITEM_OMIT_KEYS = ['lrc', 'rawLrc', 'rawLrcTxt', 'lyric'] as const;

/** 生成随帧下发的完整曲目：保留插件透传字段与内嵌音源，剔除歌词大文本 */
export function toSyncItem(item: IMusic.IMusicItem): IMusic.IMusicItem {
    const copy: Record<string, unknown> = { ...item };
    for (const key of SYNC_ITEM_OMIT_KEYS) {
        delete copy[key];
    }
    return copy as IMusic.IMusicItem;
}

/**
 * 还原帧里要播放的曲目：
 * 优先使用主设备下发的完整 music（保证音源 / 插件字段一致），
 * 其身份必须与 song 匹配；缺失时退回仅含基础字段的 toMusicItem（旧版主设备）。
 */
export function frameMusicItem(frame: Pick<StateFrame, 'song' | 'music'>): IMusic.IMusicItem {
    const base = toMusicItem(frame.song!);
    const full = frame.music;
    if (
        !full ||
        typeof full !== 'object' ||
        full.platform !== base.platform ||
        String(full.id) !== String(base.id)
    ) {
        return base;
    }
    const out: Record<string, unknown> = { ...base, ...full };
    out.platform = base.platform;
    out.id = base.id;
    out.title = typeof full.title === 'string' && full.title ? full.title : base.title;
    out.artist = typeof full.artist === 'string' ? full.artist : base.artist;
    out.album = typeof full.album === 'string' ? full.album : base.album;
    out.artwork = typeof full.artwork === 'string' ? full.artwork : base.artwork;
    out.duration =
        typeof full.duration === 'number' && Number.isFinite(full.duration)
            ? full.duration
            : base.duration;
    return out as IMusic.IMusicItem;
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
 * nowMasterMs 必须是换算到主设备时钟体系下的当前时刻（本机时钟 + 时钟偏移），
 * 不能用两台设备各自的 Date.now() 直接比较，否则系统时间相差多少目标位置就会偏多少。
 * leadMs 给从设备留出解码与起播的余量；用于起播对齐与漂移纠偏。
 */
export function expectedPositionMs(
    frame: Pick<StateFrame, 'positionMs' | 'wallClockMs'>,
    nowMasterMs: number,
    leadMs = 0,
): number {
    return Math.max(0, frame.positionMs + (nowMasterMs - frame.wallClockMs) + leadMs);
}

export interface ClockSample {
    /** 一次探测的往返耗时（ms） */
    rttMs: number;
    /** 主设备时钟 - 本机时钟（ms） */
    offsetMs: number;
}

/**
 * 由一次 ping/pong 的四个时间戳估算主从时钟偏移：
 * t0 从设备发出、t1 主设备收到、t2 主设备发出、t3 从设备收到（均为各自本机时钟）。
 * 假设上下行网络延迟近似对称，offset = ((t1 - t0) + (t2 - t3)) / 2，rtt = (t3 - t0) - (t2 - t1)。
 */
export function computeClockOffset(t0: number, t1: number, t2: number, t3: number): ClockSample {
    const rttMs = Math.max(0, t3 - t0 - (t2 - t1));
    const offsetMs = (t1 - t0 + (t2 - t3)) / 2;
    return { rttMs, offsetMs };
}

/** 在样本里挑往返耗时最小的一次，其对称误差最小 */
export function pickBestClockSample(samples: ClockSample[]): ClockSample | null {
    let best: ClockSample | null = null;
    for (const sample of samples) {
        if (!Number.isFinite(sample.rttMs) || !Number.isFinite(sample.offsetMs)) {
            continue;
        }
        if (!best || sample.rttMs < best.rttMs) {
            best = sample;
        }
    }
    return best;
}
