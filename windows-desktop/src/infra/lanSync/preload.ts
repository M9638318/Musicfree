/**
 * lanSync — Preload 层
 *
 * 职责：纯桥接，通过 contextBridge 暴露局域网同步的传输接口与事件订阅。
 *
 * 暴露名称：'@infra/lan-sync'
 */
import { contextBridge, ipcRenderer } from 'electron';
import type {
    ILanSyncEvent,
    ILanSyncLocalInfo,
    ILanSyncPeer,
    LanSyncRole,
} from '@appTypes/infra/lanSync';
import { IPC, CONTEXT_BRIDGE_KEY } from './common/constant';

const mod = {
    start: (displayName: string, role: LanSyncRole): Promise<ILanSyncLocalInfo> =>
        ipcRenderer.invoke(IPC.START, displayName, role),

    stop: (): Promise<void> => ipcRenderer.invoke(IPC.STOP),

    setRole: (role: LanSyncRole): Promise<void> => ipcRenderer.invoke(IPC.SET_ROLE, role),

    getPeers: (): Promise<ILanSyncPeer[]> => ipcRenderer.invoke(IPC.GET_PEERS),

    sendState: (json: string): Promise<number> => ipcRenderer.invoke(IPC.SEND_STATE, json),

    sendToPeer: (peerId: string, json: string): Promise<void> =>
        ipcRenderer.invoke(IPC.SEND_TO_PEER, peerId, json),

    isLanAvailable: (): Promise<boolean> => ipcRenderer.invoke(IPC.IS_LAN_AVAILABLE),

    onEvent: (cb: (event: ILanSyncEvent) => void): (() => void) => {
        const handler = (_ipcEvt: unknown, event: ILanSyncEvent) => cb(event);
        ipcRenderer.on(IPC.EVENT, handler);
        return () => {
            ipcRenderer.removeListener(IPC.EVENT, handler);
        };
    },
};

contextBridge.exposeInMainWorld(CONTEXT_BRIDGE_KEY, mod);
