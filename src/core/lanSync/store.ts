/** 局域网同步的 UI 镜像状态：atoms 模块内私有，外部经 hooks 读、经协调器写 */
import { atom, useAtomValue } from 'jotai';

import type { LanSyncRole } from './protocol';
import type { LanSyncPeer, LanSyncStatus } from './types';

export const roleAtom = atom<LanSyncRole>('off');
export const statusAtom = atom<LanSyncStatus>('off');
export const peersAtom = atom<LanSyncPeer[]>([]);
export const slaveCountAtom = atom<number>(0);
export const lanAvailableAtom = atom<boolean>(false);
export const lastSyncAtAtom = atom<number | null>(null);
export const lastDriftMsAtom = atom<number | null>(null);
/** 从设备估算的「主设备时钟 - 本机时钟」偏移；null 表示尚未校准 */
export const clockOffsetMsAtom = atom<number | null>(null);
export const localIdAtom = atom<string>('');
export const localNameAtom = atom<string>('');

export const useLanSyncRole = () => useAtomValue(roleAtom);
export const useLanSyncStatus = () => useAtomValue(statusAtom);
export const useLanSyncPeers = () => useAtomValue(peersAtom);
export const useLanSyncSlaveCount = () => useAtomValue(slaveCountAtom);
export const useLanSyncLanAvailable = () => useAtomValue(lanAvailableAtom);
export const useLanSyncLastSyncAt = () => useAtomValue(lastSyncAtAtom);
export const useLanSyncLastDriftMs = () => useAtomValue(lastDriftMsAtom);
export const useLanSyncClockOffsetMs = () => useAtomValue(clockOffsetMsAtom);
export const useLanSyncLocalId = () => useAtomValue(localIdAtom);
export const useLanSyncLocalName = () => useAtomValue(localNameAtom);
