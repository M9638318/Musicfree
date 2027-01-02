/** 局域网同步的 UI 镜像状态：atoms 单例 store，外部经 hooks 读、经协调器写 */
import { atom, useAtomValue, type PrimitiveAtom } from 'jotai';

import type { ILanSyncPeer } from '@appTypes/infra/lanSync';

import type { LanSyncRole } from './protocol';
import type { LanSyncStatus } from './types';

export const roleAtom: PrimitiveAtom<LanSyncRole> = atom('off' as LanSyncRole);
export const statusAtom: PrimitiveAtom<LanSyncStatus> = atom('off' as LanSyncStatus);
export const peersAtom: PrimitiveAtom<ILanSyncPeer[]> = atom([] as ILanSyncPeer[]);
export const slaveCountAtom: PrimitiveAtom<number> = atom(0);
export const lanAvailableAtom: PrimitiveAtom<boolean> = atom(false);
export const lastSyncAtAtom: PrimitiveAtom<number | null> = atom(null as number | null);
export const lastDriftMsAtom: PrimitiveAtom<number | null> = atom(null as number | null);
/** 从设备估算的「主设备时钟 - 本机时钟」偏移；null 表示尚未校准 */
export const clockOffsetMsAtom: PrimitiveAtom<number | null> = atom(null as number | null);
export const localIdAtom: PrimitiveAtom<string> = atom('');
export const localNameAtom: PrimitiveAtom<string> = atom('');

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
