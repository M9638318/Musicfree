/**
 * 局域网多设备同步的对外装配层：
 * 把纯协调器（./core）与默认依赖（IPC 桥、trackPlayer 适配器、localStorage 持久化）组装起来，
 * 并对外 re-export 类型与 hooks。测试请直接用 ./core。
 */
import { syncKV } from '@renderer/common/kvStore';

import { createLanSync } from './core';
import { ipcNative } from './ipcNative';
import { lanSyncPlayer } from './playerAdapter';

import type { LanSyncDeps, LanSyncRole } from './types';

/** 默认持久化：localStorage 同步 KV（与播放器的音量 / 倍速同机制） */
const ROLE_KV_KEY = 'lanSync.role';

export type { LanSyncRole } from './protocol';
export type { LanSyncDeps, LanSyncPlayer, LanSyncStatus, PlaybackState } from './types';
export type { AckFrame, SetRoleFrame, StateFrame, SyncSong } from './protocol';
export {
    useLanSyncClockOffsetMs,
    useLanSyncLanAvailable,
    useLanSyncLastDriftMs,
    useLanSyncLastSyncAt,
    useLanSyncLocalId,
    useLanSyncLocalName,
    useLanSyncPeers,
    useLanSyncRole,
    useLanSyncSlaveCount,
    useLanSyncStatus,
} from './store';

export interface ILanSync {
    readonly available: boolean;
    setup(): void;
    dispose(): void;
    setRole(role: LanSyncRole): Promise<void>;
    /** 主设备在面板里把某台从设备提拔为主：先通知对端，再把自己退为从 */
    promotePeer(peerId: string): Promise<void>;
}

let impl: ILanSync | null = null;

/** 单例门面；真实依赖由 bootstrap 经 provideLanSync 注入 */
export const lanSync: ILanSync = {
    get available() {
        return impl?.available ?? false;
    },
    setup() {
        impl?.setup();
    },
    dispose() {
        impl?.dispose();
    },
    setRole(role) {
        return impl?.setRole(role) ?? Promise.resolve();
    },
    promotePeer(peerId) {
        return impl?.promotePeer(peerId) ?? Promise.resolve();
    },
};

/** 在 bootstrap 中注入真实依赖（缺省用 IPC 桥 + trackPlayer 适配器） */
export function provideLanSync(deps?: Partial<LanSyncDeps>): ILanSync {
    impl?.dispose();
    impl = createLanSync({
        native: deps?.native ?? ipcNative,
        player: deps?.player ?? lanSyncPlayer,
        getSavedRole: deps?.getSavedRole ?? (() => syncKV.get(ROLE_KV_KEY)),
        saveRole: deps?.saveRole ?? ((role) => syncKV.set(ROLE_KV_KEY, role)),
        now: deps?.now,
    });
    return lanSync;
}
