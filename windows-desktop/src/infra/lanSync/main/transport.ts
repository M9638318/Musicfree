/**
 * 局域网同步传输层（主进程，Node 原生实现，与移动端 Android LanSyncTransport 线协议一致）
 *
 * 发现：UDP 组播 + 广播（见 ./discovery），主设备与从设备彼此可见。
 * 下发：主设备与各从设备建立 TCP 长连接，按行发送 JSON 文本（换行结尾）；
 *       首帧为 identify 身份声明；主设备每帧写入全部已连从设备，从设备只接受来自主设备的帧。
 * 兼容：与 Android 端互为主从，协议字段完全一致。
 */
import { randomUUID } from 'crypto';
import { connect, createServer, type Server, type Socket } from 'net';
import fs from 'fs';
import os from 'os';

import { LAN_SYNC_CONNECT_TIMEOUT_MS, LAN_SYNC_HELLO_INTERVAL_MS } from '../common/constant';
import { LanSyncDiscovery } from './discovery';

import type { ILanSyncLocalInfo, ILanSyncPeer, LanSyncRole } from '@appTypes/infra/lanSync';

/** 传输层事件回调（由 main/index 转发成 IPC 事件） */
export interface ILanSyncTransportListener {
    onPeers: (peers: ILanSyncPeer[]) => void;
    onCommand: (json: string, from: string) => void;
    onConnections: (count: number) => void;
    onLanChange: (available: boolean) => void;
}

interface ISocketMeta {
    side: 'in' | 'out';
    identified: boolean;
    peerId: string;
    buffer: string;
}

function isLanSyncRole(value: unknown): value is LanSyncRole {
    return value === 'off' || value === 'master' || value === 'slave';
}

export class LanSyncTransport {
    private started = false;
    private role: LanSyncRole = 'off';
    private displayName = '';
    private deviceId = '';
    private tcpPort = 0;
    private server: Server | null = null;
    private timer: ReturnType<typeof setInterval> | null = null;
    /** UDP 发现（peers 表 + hello 周期 + 局域网可用性） */
    private discovery = new LanSyncDiscovery({
        onPeers: (peers) => this.listener?.onPeers(peers),
        onLanChange: (available) => this.listener?.onLanChange(available),
    });
    /** 主设备主动连向从设备的长连接 */
    private outgoing = new Map<string, Socket>();
    /** 从设备接受的来自主设备的长连接 */
    private incoming = new Map<string, Socket>();
    private metas = new Map<Socket, ISocketMeta>();
    /** 正在连接中的从设备，避免 1.2s 一次的重试周期里重复拨号 */
    private pendingDials = new Set<string>();
    private lastConnections = -1;
    private listener: ILanSyncTransportListener | null = null;
    private readonly deviceIdFilePath: string;

    constructor(deviceIdFilePath: string) {
        this.deviceIdFilePath = deviceIdFilePath;
    }

    get lanAvailable(): boolean {
        return this.discovery.lanAvailable;
    }

    get localName(): string {
        return this.displayName;
    }

    get localId(): string {
        return this.deviceId;
    }

    setListener(listener: ILanSyncTransportListener | null): void {
        this.listener = listener;
    }

    // ─── 生命周期 ───

    async start(displayName: string, role: string): Promise<ILanSyncLocalInfo> {
        const nextRole: LanSyncRole = isLanSyncRole(role) ? role : 'off';
        if (this.started) {
            if (displayName) this.displayName = displayName;
            this.setRole(nextRole);
            return this.localInfo();
        }
        this.deviceId = this.loadOrCreateDeviceId();
        this.displayName = displayName || os.hostname() || 'MusicFree';
        this.role = nextRole;

        const server = createServer((sock) => this.handleIncoming(sock));
        await new Promise<void>((resolve, reject) => {
            const onError = (err: Error) => reject(err);
            server.once('error', onError);
            server.listen(0, '0.0.0.0', () => {
                server.off('error', onError);
                resolve();
            });
        });
        const address = server.address();
        const port = typeof address === 'object' && address ? address.port : 0;
        if (!port) {
            server.close();
            throw new Error('LAN_SYNC_TCP_LISTEN_FAILED');
        }
        this.server = server;
        this.tcpPort = port;

        try {
            await this.discovery.start(() => ({
                id: this.deviceId,
                name: this.displayName,
                port: this.tcpPort,
                role: this.role,
            }));
        } catch (err) {
            this.server = null;
            this.tcpPort = 0;
            server.close();
            throw err;
        }
        this.started = true;
        this.timer = setInterval(() => this.tick(), LAN_SYNC_HELLO_INTERVAL_MS);
        this.tick();
        return this.localInfo();
    }

    stop(): void {
        if (!this.started) {
            return;
        }
        this.started = false;
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
        this.pendingDials.clear();
        this.closeAll(this.outgoing);
        this.closeAll(this.incoming);
        this.metas.clear();
        try {
            this.server?.close();
        } catch {
            /* 已关闭 */
        }
        this.server = null;
        this.tcpPort = 0;
        this.discovery.stop();
        this.lastConnections = -1;
        this.listener?.onConnections(0);
    }

    setRole(next: LanSyncRole): void {
        if (this.role === next) {
            return;
        }
        this.role = next;
        if (next !== 'master') {
            this.closeAll(this.outgoing);
        } else {
            // 切为主设备时断开原先作为从设备接进来的主设备连接，让它重新以从设备身份连回来
            this.closeAll(this.incoming);
        }
        this.emitConnections();
    }

    // ─── 发送 ───

    sendState(json: string): number {
        if (this.role !== 'master') {
            return 0;
        }
        this.connectSlaves();
        let sent = 0;
        for (const [id, sock] of Array.from(this.outgoing)) {
            const peer = this.peerById(id);
            if (!peer || peer.role !== 'slave') {
                this.dropSocket(sock);
                continue;
            }
            if (this.writeLine(sock, json)) {
                sent += 1;
            } else {
                this.dropSocket(sock);
            }
        }
        this.emitConnections();
        return sent;
    }

    async sendToPeer(peerId: string, json: string): Promise<void> {
        const sock = this.outgoing.get(peerId) ?? this.incoming.get(peerId);
        if (sock && this.writeLine(sock, json)) {
            return;
        }
        if (this.role === 'master') {
            const peer = this.peerById(peerId);
            if (peer) {
                const fresh = await this.dialPeer(peer);
                if (fresh && this.writeLine(fresh, json)) {
                    return;
                }
            }
        }
        throw new Error('E_PEER_UNREACHABLE');
    }

    getPeers(): ILanSyncPeer[] {
        return this.discovery.getPeers();
    }

    private peerById(peerId: string): ILanSyncPeer | null {
        return this.getPeers().find((peer) => peer.id === peerId) ?? null;
    }

    // ─── 周期任务 ───

    private tick(): void {
        if (!this.started) {
            return;
        }
        this.discovery.tick();
        if (this.role === 'master') {
            this.connectSlaves();
        } else {
            this.closeAll(this.outgoing);
        }
    }

    // ─── TCP 传输 ───

    private handleIncoming(sock: Socket): void {
        try {
            sock.setNoDelay(true);
        } catch {
            /* 忽略 */
        }
        this.createMeta(sock, 'in');
    }

    private createMeta(sock: Socket, side: 'in' | 'out'): void {
        const meta: ISocketMeta = {
            side,
            // 主动发起的连接在 connect 后立即写 identify，无需再等对端首帧
            identified: side === 'out',
            peerId: '',
            buffer: '',
        };
        this.metas.set(sock, meta);
        sock.on('data', (chunk: Buffer | string) =>
            this.handleData(sock, typeof chunk === 'string' ? Buffer.from(chunk, 'utf-8') : chunk),
        );
        sock.on('error', () => this.dropSocket(sock));
        sock.on('close', () => this.dropSocket(sock));
    }

    private handleData(sock: Socket, chunk: Buffer): void {
        const meta = this.metas.get(sock);
        if (!meta) {
            return;
        }
        meta.buffer += chunk.toString('utf-8');
        let index = meta.buffer.indexOf('\n');
        while (index >= 0) {
            const line = meta.buffer.slice(0, index).trim();
            meta.buffer = meta.buffer.slice(index + 1);
            if (line) {
                this.handleLine(sock, meta, line);
                // handleLine 可能把 socket 关掉
                if (!this.metas.has(sock)) {
                    return;
                }
            }
            index = meta.buffer.indexOf('\n');
        }
    }

    private handleLine(sock: Socket, meta: ISocketMeta, line: string): void {
        if (meta.identified) {
            this.listener?.onCommand(line, meta.peerId);
            return;
        }
        // 首帧必须为身份声明
        let obj: Record<string, unknown> | null = null;
        try {
            const parsed = JSON.parse(line) as unknown;
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                obj = parsed as Record<string, unknown>;
            }
        } catch {
            obj = null;
        }
        if (!obj || obj.t !== 'identify') {
            this.dropSocket(sock);
            return;
        }
        const peerId = typeof obj.id === 'string' ? obj.id : '';
        if (!peerId || peerId === this.deviceId) {
            this.dropSocket(sock);
            return;
        }
        const remoteRole = typeof obj.role === 'string' ? obj.role : '';
        if (this.role === 'master' && remoteRole === 'master') {
            this.dropSocket(sock);
            return;
        }
        meta.identified = true;
        meta.peerId = peerId;
        this.writeLine(sock, this.identifyLine());
        const target = this.role === 'master' ? this.outgoing : this.incoming;
        this.registerSocket(target, peerId, sock);
    }

    private registerSocket(map: Map<string, Socket>, peerId: string, sock: Socket): void {
        const old = map.get(peerId);
        if (old && old !== sock) {
            this.metas.delete(old);
            try {
                old.destroy();
            } catch {
                /* 已关闭 */
            }
        }
        map.set(peerId, sock);
        this.emitConnections();
    }

    private connectSlaves(): void {
        if (this.role !== 'master') {
            return;
        }
        for (const peer of this.getPeers()) {
            if (peer.role !== 'slave') {
                continue;
            }
            if (this.outgoing.has(peer.id) || this.pendingDials.has(peer.id)) {
                continue;
            }
            void this.dialPeer(peer);
        }
        for (const [id, sock] of Array.from(this.outgoing)) {
            const peer = this.peerById(id);
            if (!peer || peer.role !== 'slave') {
                this.dropSocket(sock);
            }
        }
    }

    /** 以主设备身份连接某台从设备；成功返回可写 socket，失败返回 null */
    private dialPeer(peer: ILanSyncPeer): Promise<Socket | null> {
        return new Promise((resolve) => {
            let sock: Socket;
            try {
                sock = connect({ host: peer.address, port: peer.port });
            } catch {
                resolve(null);
                return;
            }
            this.pendingDials.add(peer.id);
            let settled = false;
            const finish = (ok: boolean) => {
                if (settled) return;
                settled = true;
                this.pendingDials.delete(peer.id);
                sock.setTimeout(0);
                if (ok) {
                    resolve(sock);
                } else {
                    this.dropSocket(sock);
                    resolve(null);
                }
            };
            sock.setNoDelay(true);
            sock.setTimeout(LAN_SYNC_CONNECT_TIMEOUT_MS);
            this.createMeta(sock, 'out');
            const meta = this.metas.get(sock);
            if (meta) meta.peerId = peer.id;
            sock.once('timeout', () => finish(false));
            sock.once('error', () => finish(false));
            sock.once('connect', () => {
                if (!this.started || this.role !== 'master') {
                    finish(false);
                    return;
                }
                if (!this.writeLine(sock, this.identifyLine())) {
                    finish(false);
                    return;
                }
                const old = this.outgoing.get(peer.id);
                if (old && old !== sock) {
                    this.metas.delete(old);
                    try {
                        old.destroy();
                    } catch {
                        /* 已关闭 */
                    }
                }
                this.outgoing.set(peer.id, sock);
                this.emitConnections();
                finish(true);
            });
        });
    }

    private dropSocket(sock: Socket): void {
        this.metas.delete(sock);
        let changed = false;
        for (const [id, s] of Array.from(this.outgoing)) {
            if (s === sock) {
                this.outgoing.delete(id);
                changed = true;
            }
        }
        for (const [id, s] of Array.from(this.incoming)) {
            if (s === sock) {
                this.incoming.delete(id);
                changed = true;
            }
        }
        try {
            sock.destroy();
        } catch {
            /* 已关闭 */
        }
        if (changed) {
            this.emitConnections();
        }
    }

    private closeAll(map: Map<string, Socket>): void {
        for (const [id, sock] of Array.from(map)) {
            map.delete(id);
            this.metas.delete(sock);
            try {
                sock.destroy();
            } catch {
                /* 已关闭 */
            }
        }
        this.emitConnections();
    }

    private writeLine(sock: Socket, text: string): boolean {
        if (sock.destroyed || !sock.writable) {
            return false;
        }
        try {
            sock.write(`${text.replace(/\n/g, '')}\n`);
            return true;
        } catch {
            return false;
        }
    }

    private identifyLine(): string {
        return JSON.stringify({
            t: 'identify',
            id: this.deviceId,
            name: this.displayName,
            role: this.role,
        });
    }

    // ─── 通知去重 ───

    private emitConnections(): void {
        if (this.lastConnections === this.outgoing.size) {
            return;
        }
        this.lastConnections = this.outgoing.size;
        this.listener?.onConnections(this.outgoing.size);
    }

    private localInfo(): ILanSyncLocalInfo {
        return {
            id: this.deviceId,
            name: this.displayName,
            lanAvailable: this.lanAvailable,
        };
    }

    private loadOrCreateDeviceId(): string {
        try {
            const raw = fs.readFileSync(this.deviceIdFilePath, 'utf-8');
            const parsed = JSON.parse(raw) as { deviceId?: unknown };
            if (typeof parsed.deviceId === 'string' && parsed.deviceId) {
                return parsed.deviceId;
            }
        } catch {
            /* 首次运行或文件损坏，重新生成 */
        }
        const id = randomUUID();
        try {
            fs.writeFileSync(this.deviceIdFilePath, JSON.stringify({ deviceId: id }), 'utf-8');
        } catch {
            /* 写盘失败时本次运行仍可用 */
        }
        return id;
    }
}
