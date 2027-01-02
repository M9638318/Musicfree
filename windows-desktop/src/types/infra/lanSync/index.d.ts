/** 局域网同步角色：关闭 / 主设备 / 从设备 */
export type LanSyncRole = 'off' | 'master' | 'slave';

/** 局域网内发现的一台设备 */
export interface ILanSyncPeer {
    id: string;
    name: string;
    address: string;
    port: number;
    role: string;
    lastSeenMs: number;
}

/** 本机身份（start 后返回） */
export interface ILanSyncLocalInfo {
    id: string;
    name: string;
    lanAvailable: boolean;
}

/** 主进程推送给渲染进程的事件 */
export type ILanSyncEvent =
    | { type: 'peers'; peers: ILanSyncPeer[] }
    | { type: 'command'; json: string; from: string }
    | { type: 'connections'; count: number }
    | { type: 'lan'; available: boolean };
