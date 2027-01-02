/**
 * lanSync — 渲染进程层
 *
 * 无状态，仅封装 preload 暴露的 API 为类型安全的函数。
 * 协调器（@renderer/mainWindow/core/lanSync）把它当作「原生层」使用，
 * 接口语义与移动端 native/lanSync 保持一致。
 *
 * preload 桥延迟获取：模块可能在测试等无 window 环境被加载，此时桥不可用。
 */
import type {
    ILanSyncEvent,
    ILanSyncLocalInfo,
    ILanSyncPeer,
    LanSyncRole,
} from '@appTypes/infra/lanSync';
import { CONTEXT_BRIDGE_KEY } from './common/constant';

interface IMod {
    start(displayName: string, role: LanSyncRole): Promise<ILanSyncLocalInfo>;
    stop(): Promise<void>;
    setRole(role: LanSyncRole): Promise<void>;
    getPeers(): Promise<ILanSyncPeer[]>;
    sendState(json: string): Promise<number>;
    sendToPeer(peerId: string, json: string): Promise<void>;
    isLanAvailable(): Promise<boolean>;
    onEvent(cb: (event: ILanSyncEvent) => void): () => void;
}

function getMod(): IMod | null {
    if (typeof window === 'undefined') return null;
    return ((window as any)[CONTEXT_BRIDGE_KEY] as unknown as IMod) ?? null;
}

/** 事件订阅句柄集合；setup 前先缓冲事件，避免早到的 command / peers 丢失 */
class LanSyncRenderer {
    /** preload 桥是否可用（打包环境必须 true；测试 / SSR 下可能缺桥） */
    public get available(): boolean {
        return !!getMod();
    }

    public async start(displayName: string, role: LanSyncRole): Promise<ILanSyncLocalInfo> {
        const mod = getMod();
        if (!mod) throw new Error('LAN_SYNC_BRIDGE_UNAVAILABLE');
        return mod.start(displayName, role);
    }

    public async stop(): Promise<void> {
        await getMod()?.stop();
    }

    public async setRole(role: LanSyncRole): Promise<void> {
        await getMod()?.setRole(role);
    }

    public async getPeers(): Promise<ILanSyncPeer[]> {
        const mod = getMod();
        if (!mod) return [];
        return mod.getPeers();
    }

    public async sendState(json: string): Promise<number> {
        const mod = getMod();
        if (!mod) return 0;
        return mod.sendState(json);
    }

    public async sendToPeer(peerId: string, json: string): Promise<void> {
        const mod = getMod();
        if (!mod) throw new Error('LAN_SYNC_BRIDGE_UNAVAILABLE');
        return mod.sendToPeer(peerId, json);
    }

    public async isLanAvailable(): Promise<boolean> {
        const mod = getMod();
        if (!mod) return false;
        return mod.isLanAvailable();
    }

    public onEvent(cb: (event: ILanSyncEvent) => void): () => void {
        const mod = getMod();
        if (!mod) return () => {};
        return mod.onEvent(cb);
    }
}

const lanSyncRenderer = new LanSyncRenderer();
export default lanSyncRenderer;
