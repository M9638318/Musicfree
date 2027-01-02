/**
 * 局域网同步原生桥：包裹裸 codegen spec（`./specs/NativeLanSync`）。
 * Android-only：非 Android 时 available=false、方法 no-op、不注册监听；正式逻辑见 core/lanSync
 */
import { Platform } from 'react-native';

import Native, {
    type LanSyncCommandEvent,
    type LanSyncConnectionsEvent,
    type LanSyncLanEvent,
    type LanSyncPeer,
    type LanSyncPeersEvent,
} from './specs/NativeLanSync';

type Unsubscribe = () => void;

const available = Platform.OS === 'android' && Native != null;
const noop = () => {};

export type { LanSyncPeer };

export interface INativeLanSync {
    readonly available: boolean;
    start(displayName: string, role: string): Promise<void>;
    stop(): void;
    setRole(role: string): Promise<void>;
    getPeers(): Promise<LanSyncPeer[]>;
    getDeviceId(): string;
    getDisplayName(): string;
    getVolume(): Promise<number>;
    setVolume(volume: number): Promise<void>;
    sendState(json: string): Promise<number>;
    sendToPeer(peerId: string, json: string): Promise<void>;
    isLanAvailable(): boolean;
    onPeers(listener: (event: LanSyncPeersEvent) => void): Unsubscribe;
    onCommand(listener: (event: LanSyncCommandEvent) => void): Unsubscribe;
    onConnections(
        listener: (event: LanSyncConnectionsEvent) => void,
    ): Unsubscribe;
    onLanChange(listener: (event: LanSyncLanEvent) => void): Unsubscribe;
}

const bridge: INativeLanSync = available
    ? {
          available: true,
          start: (displayName, role) => Native!.start(displayName, role),
          stop: () => Native!.stop(),
          setRole: role => Native!.setRole(role),
          getPeers: () => Native!.getPeers(),
          getDeviceId: () => Native!.getDeviceId(),
          getDisplayName: () => Native!.getDisplayName(),
          getVolume: () => Native!.getVolume(),
          setVolume: volume => Native!.setVolume(volume),
          sendState: json => Native!.sendState(json),
          sendToPeer: (peerId, json) => Native!.sendToPeer(peerId, json),
          isLanAvailable: () => Native!.isLanAvailable(),
          onPeers: listener =>
              Native!.onPeers(listener) as unknown as Unsubscribe,
          onCommand: listener =>
              Native!.onCommand(listener) as unknown as Unsubscribe,
          onConnections: listener =>
              Native!.onConnections(listener) as unknown as Unsubscribe,
          onLanChange: listener =>
              Native!.onLanChange(listener) as unknown as Unsubscribe,
      }
    : {
          available: false,
          start: async () => {},
          stop: noop,
          setRole: async () => {},
          getPeers: async () => [],
          getDeviceId: () => '',
          getDisplayName: () => '',
          getVolume: async () => 1,
          setVolume: async () => {},
          sendState: async () => 0,
          sendToPeer: async () => {},
          isLanAvailable: () => false,
          onPeers: () => noop,
          onCommand: () => noop,
          onConnections: () => noop,
          onLanChange: () => noop,
      };

export const nativeLanSync: INativeLanSync = bridge;
