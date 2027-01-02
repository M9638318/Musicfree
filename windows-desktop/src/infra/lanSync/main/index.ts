/**
 * lanSync — 主进程层
 *
 * 职责：
 *  1. 装配 UDP 发现 + TCP 传输（LanSyncTransport，与移动端 Android 线协议一致）
 *  2. 注册 IPC handlers（renderer 经 preload 桥调用）
 *  3. 传输层事件转发到主窗口（peers / command / connections / lan）
 *
 * 所有音视频与播放逻辑都在 renderer 的协调器里，主进程只负责收发包。
 */
import { ipcMain } from 'electron';
import os from 'os';
import path from 'path';

import type { IWindowManager } from '@appTypes/main/windowManager';
import type { ILanSyncEvent, ILanSyncLocalInfo, LanSyncRole } from '@appTypes/infra/lanSync';
import { IPC } from '../common/constant';
import { LanSyncTransport } from './transport';

class LanSyncMain {
    private isSetup = false;
    private windowManager: IWindowManager | null = null;
    private transport: LanSyncTransport | null = null;

    public setup(deps: { windowManager: IWindowManager }): void {
        if (this.isSetup) return;
        this.isSetup = true;
        this.windowManager = deps.windowManager;

        // 设备身份存 userData，重装应用后 id 不变，便于对端识别
        const deviceIdFile = path.join(globalContext.appPath.userData, 'lan-sync-device-id.json');
        const transport = new LanSyncTransport(deviceIdFile);
        this.transport = transport;
        transport.setListener({
            onPeers: (peers) => this.push({ type: 'peers', peers }),
            onCommand: (json, from) => this.push({ type: 'command', json, from }),
            onConnections: (count) => this.push({ type: 'connections', count }),
            onLanChange: (available) => this.push({ type: 'lan', available }),
        });
        this.registerIpcHandlers();
    }

    private push(event: ILanSyncEvent): void {
        this.windowManager?.sendTo('main', IPC.EVENT, event);
    }

    private localInfo(): ILanSyncLocalInfo {
        const t = this.transport!;
        return {
            id: t.localId,
            name: t.localName,
            lanAvailable: t.lanAvailable,
        };
    }

    private registerIpcHandlers(): void {
        const t = () => this.transport!;

        ipcMain.handle(IPC.START, async (_evt, displayName: unknown, role: unknown) => {
            const name =
                typeof displayName === 'string' && displayName ? displayName : os.hostname();
            const target = typeof role === 'string' ? role : 'off';
            return t().start(name, target);
        });

        ipcMain.handle(IPC.STOP, async () => {
            t().stop();
        });

        ipcMain.handle(IPC.SET_ROLE, async (_evt, role: unknown) => {
            const target: LanSyncRole =
                role === 'master' || role === 'slave' || role === 'off' ? role : 'off';
            t().setRole(target);
        });

        ipcMain.handle(IPC.GET_PEERS, async () => t().getPeers());

        ipcMain.handle(IPC.SEND_STATE, async (_evt, json: unknown) => {
            if (typeof json !== 'string') return 0;
            return t().sendState(json);
        });

        ipcMain.handle(IPC.SEND_TO_PEER, async (_evt, peerId: unknown, json: unknown) => {
            if (typeof peerId !== 'string' || typeof json !== 'string') {
                throw new Error('LAN_SYNC_BAD_ARGS');
            }
            await t().sendToPeer(peerId, json);
        });

        ipcMain.handle(IPC.IS_LAN_AVAILABLE, async () => t().lanAvailable);
    }
}

export default new LanSyncMain();
