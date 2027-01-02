/**
 * 局域网多设备同步播放原生契约（Android only）。
 * UDP 组播/广播发现 + TCP 长连接下发播放状态与角色指令；播放本身仍由各设备自己的 AudioEngine 解码。
 * 只由 src/native/lanSync.ts 包裹使用，原生实现见 android/.../lanSync/
 */
import {
    TurboModuleRegistry,
    type CodegenTypes,
    type TurboModule,
} from 'react-native';

export interface LanSyncPeer {
    id: string;
    name: string;
    address: string;
    port: number;
    /** off | master | slave */
    role: string;
    /** 最近一次收到广播的毫秒时间戳（System.currentTimeMillis） */
    lastSeenMs: number;
}

export interface LanSyncPeersEvent {
    peers: LanSyncPeer[];
}

export interface LanSyncCommandEvent {
    /** JSON 文本，结构见 core/lanSync/protocol.ts */
    json: string;
    from: string;
}

export interface LanSyncConnectionsEvent {
    /** 主设备已连上的从设备数 */
    count: number;
}

export interface LanSyncLanEvent {
    available: boolean;
}

export interface Spec extends TurboModule {
    /** 启动发现与 TCP 监听；幂等。displayName 为本设备展示名 */
    start(displayName: string, role: string): Promise<void>;
    /** 停止全部 socket 并释放 Wi-Fi / 唤醒锁 */
    stop(): void;
    setRole(role: string): Promise<void>;
    getPeers(): Promise<LanSyncPeer[]>;
    getDeviceId(): string;
    getDisplayName(): string;
    /** 系统媒体音量归一化 0..1 */
    getVolume(): Promise<number>;
    setVolume(volume: number): Promise<void>;
    /** 主设备向所有已连从设备下发一条 JSON，返回成功送达的从设备数 */
    sendState(json: string): Promise<number>;
    /** 向指定设备下发一条 JSON（角色切换指令） */
    sendToPeer(peerId: string, json: string): Promise<void>;
    isLanAvailable(): boolean;

    readonly onPeers: CodegenTypes.EventEmitter<LanSyncPeersEvent>;
    readonly onCommand: CodegenTypes.EventEmitter<LanSyncCommandEvent>;
    readonly onConnections: CodegenTypes.EventEmitter<LanSyncConnectionsEvent>;
    readonly onLanChange: CodegenTypes.EventEmitter<LanSyncLanEvent>;
}

export default TurboModuleRegistry.get<Spec>('NativeLanSync');
