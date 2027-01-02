/** 传输层适配：把 preload 的 IPC 桥包装成协调器依赖的 ILanSyncNative */
import lanSyncRenderer from '@infra/lanSync/renderer';

import type { ILanSyncEvent, ILanSyncLocalInfo } from '@appTypes/infra/lanSync';

import type { ILanSyncNative, LanSyncRole } from './types';

class IpcNative implements ILanSyncNative {
    readonly available = lanSyncRenderer.available;
    /** start 后缓存的设备身份；stop 只停传输，身份保留（与移动端一致） */
    #info: ILanSyncLocalInfo | null = null;

    getDeviceId(): string {
        return this.#info?.id ?? '';
    }

    getDisplayName(): string {
        return this.#info?.name ?? '';
    }

    async isLanAvailable(): Promise<boolean> {
        if (!this.available) {
            return false;
        }
        return lanSyncRenderer.isLanAvailable();
    }

    async start(displayName: string, role: LanSyncRole): Promise<ILanSyncLocalInfo> {
        if (!this.available) {
            throw new Error('LAN_SYNC_UNAVAILABLE');
        }
        this.#info = await lanSyncRenderer.start(displayName, role);
        return this.#info;
    }

    async stop(): Promise<void> {
        if (this.available) {
            await lanSyncRenderer.stop();
        }
    }

    async setRole(role: LanSyncRole): Promise<void> {
        if (this.available) {
            await lanSyncRenderer.setRole(role);
        }
    }

    async getPeers() {
        if (!this.available) {
            return [];
        }
        return lanSyncRenderer.getPeers();
    }

    async sendState(json: string): Promise<number> {
        if (!this.available) {
            return 0;
        }
        return lanSyncRenderer.sendState(json);
    }

    async sendToPeer(peerId: string, json: string): Promise<void> {
        if (!this.available) {
            throw new Error('LAN_SYNC_UNAVAILABLE');
        }
        return lanSyncRenderer.sendToPeer(peerId, json);
    }

    onEvent(cb: (event: ILanSyncEvent) => void): () => void {
        if (!this.available) {
            return () => {};
        }
        return lanSyncRenderer.onEvent(cb);
    }
}

export const ipcNative = new IpcNative();
