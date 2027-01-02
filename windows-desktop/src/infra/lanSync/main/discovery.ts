/**
 * 局域网同步的 UDP 发现（主进程）：
 * UDP 组播 239.255.42.99:47821 + 广播 255.255.255.255:47821，每 1.2 秒发一次 hello，5 秒未见即摘除。
 * 与移动端 Android LanSyncTransport 的发现报文完全一致，可与手机互为主从。
 */
import { createSocket, type RemoteInfo, type Socket as UdpSocket } from 'dgram';
import os from 'os';

import {
    LAN_SYNC_BROADCAST_ADDR,
    LAN_SYNC_HELLO_INTERVAL_MS,
    LAN_SYNC_MULTICAST_ADDR,
    LAN_SYNC_PEER_TTL_MS,
    LAN_SYNC_PROTOCOL_VERSION,
    LAN_SYNC_UDP_PORT,
} from '../common/constant';

import type { ILanSyncPeer } from '@appTypes/infra/lanSync';

/** 本机在 hello 报文里的身份信息（每次发送时实时读取，角色切换后下一轮生效） */
export interface IHelloInfo {
    id: string;
    name: string;
    port: number;
    role: string;
}

export interface IDiscoveryCallbacks {
    onPeers: (peers: ILanSyncPeer[]) => void;
    onLanChange: (available: boolean) => void;
}

/** 是否存在可用的非回环 IPv4 网卡（有线 / Wi-Fi） */
function hasLanInterface(): boolean {
    const nets = os.networkInterfaces();
    return Object.values(nets).some((list) =>
        list?.some((info) => info.family === 'IPv4' && !info.internal),
    );
}

export class LanSyncDiscovery {
    private udp: UdpSocket | null = null;
    private peers = new Map<string, ILanSyncPeer>();
    private lastPeersSignature = '';
    private lastHelloAt = 0;
    private _lanAvailable = false;
    private readonly callbacks: IDiscoveryCallbacks;

    constructor(callbacks: IDiscoveryCallbacks) {
        this.callbacks = callbacks;
    }

    get lanAvailable(): boolean {
        return this._lanAvailable;
    }

    async start(getInfo: () => IHelloInfo): Promise<void> {
        this.getInfo = getInfo;
        this.udp = await this.openUdp();
    }

    stop(): void {
        this.peers.clear();
        this.lastPeersSignature = '';
        this.lastHelloAt = 0;
        try {
            this.udp?.close();
        } catch {
            /* 已关闭 */
        }
        this.udp = null;
        this.callbacks.onPeers([]);
    }

    getPeers(): ILanSyncPeer[] {
        return Array.from(this.peers.values())
            .map((peer) => ({ ...peer }))
            .sort((a, b) => a.name.localeCompare(b.name));
    }

    /** 由传输层定时器周期调用：摘除过期设备、变更通知、发 hello */
    tick(): void {
        this.updateLanAvailability();
        const now = Date.now();
        let changed = false;
        for (const [id, peer] of Array.from(this.peers)) {
            if (now - peer.lastSeenMs > LAN_SYNC_PEER_TTL_MS) {
                this.peers.delete(id);
                changed = true;
            }
        }
        if (changed) {
            this.emitPeers();
        }
        if (now - this.lastHelloAt >= LAN_SYNC_HELLO_INTERVAL_MS) {
            this.lastHelloAt = now;
            this.sendHello();
        }
    }

    // ─── 内部实现 ───

    private getInfo: () => IHelloInfo = () => ({
        id: '',
        name: '',
        port: 0,
        role: 'off',
    });

    private openUdp(): Promise<UdpSocket> {
        return new Promise((resolve, reject) => {
            const socket = createSocket({ type: 'udp4', reuseAddr: true });
            const onFail = (err: Error) => {
                try {
                    socket.close();
                } catch {
                    /* 已关闭 */
                }
                reject(err);
            };
            socket.once('error', onFail);
            socket.bind(LAN_SYNC_UDP_PORT, () => {
                socket.off('error', onFail);
                socket.on('error', () => {
                    /* 单个收包失败忽略 */
                });
                socket.on('message', (msg, rinfo) => this.handleMessage(msg, rinfo));
                try {
                    socket.addMembership(LAN_SYNC_MULTICAST_ADDR);
                } catch {
                    // 组播不可用时仅靠广播发现
                }
                try {
                    socket.setBroadcast(true);
                } catch {
                    /* 无广播权限时忽略 */
                }
                resolve(socket);
            });
        });
    }

    private sendHello(): void {
        const udp = this.udp;
        if (!udp) {
            return;
        }
        const info = this.getInfo();
        const payload = Buffer.from(
            JSON.stringify({
                t: 'hello',
                v: LAN_SYNC_PROTOCOL_VERSION,
                id: info.id,
                name: info.name,
                port: info.port,
                role: info.role,
            }),
            'utf-8',
        );
        for (const addr of [LAN_SYNC_MULTICAST_ADDR, LAN_SYNC_BROADCAST_ADDR]) {
            try {
                udp.send(payload, 0, payload.length, LAN_SYNC_UDP_PORT, addr, () => {
                    /* 发送失败不影响下一轮 */
                });
            } catch {
                /* 忽略单次发送异常 */
            }
        }
    }

    private handleMessage(msg: Buffer, rinfo: RemoteInfo): void {
        let obj: Record<string, unknown>;
        try {
            const parsed = JSON.parse(msg.toString('utf-8')) as unknown;
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
            obj = parsed as Record<string, unknown>;
        } catch {
            return;
        }
        if (obj.t !== 'hello' || obj.v !== LAN_SYNC_PROTOCOL_VERSION) {
            return;
        }
        const id = typeof obj.id === 'string' ? obj.id : '';
        const port = typeof obj.port === 'number' ? obj.port : 0;
        if (!id || id === this.getInfo().id || port <= 0) {
            return;
        }
        const name = typeof obj.name === 'string' && obj.name ? obj.name : 'MusicFree';
        const role = typeof obj.role === 'string' ? obj.role : 'off';
        const existing = this.peers.get(id);
        this.peers.set(id, {
            id,
            name: existing ? name || existing.name : name,
            address: rinfo.address,
            port,
            role,
            lastSeenMs: Date.now(),
        });
        this.emitPeers();
    }

    private updateLanAvailability(): void {
        const available = hasLanInterface();
        if (available === this._lanAvailable) {
            return;
        }
        this._lanAvailable = available;
        this.callbacks.onLanChange(available);
    }

    private emitPeers(): void {
        const list = this.getPeers();
        const signature = list
            .map((p) => `${p.id}:${p.role}:${p.name}:${p.address}:${p.port}`)
            .join('|');
        if (signature === this.lastPeersSignature) {
            return;
        }
        this.lastPeersSignature = signature;
        this.callbacks.onPeers(list);
    }
}
