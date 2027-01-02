/** IPC 通道 */
export const IPC = {
    /** invoke: 启动发现与传输层（displayName, role）→ 本机身份 */
    START: '@infra/lan-sync/start',
    /** invoke: 停止 */
    STOP: '@infra/lan-sync/stop',
    /** invoke: 切换角色 */
    SET_ROLE: '@infra/lan-sync/set-role',
    /** invoke: 当前发现的设备列表 */
    GET_PEERS: '@infra/lan-sync/get-peers',
    /** invoke: 主设备向全部从设备广播状态帧，返回发送成功的数量 */
    SEND_STATE: '@infra/lan-sync/send-state',
    /** invoke: 向指定设备发送一帧 */
    SEND_TO_PEER: '@infra/lan-sync/send-to-peer',
    /** invoke: 当前是否连接了局域网（有非回环 IPv4 网卡） */
    IS_LAN_AVAILABLE: '@infra/lan-sync/is-lan-available',
    /** broadcast: 主进程推送给渲染进程的事件 */
    EVENT: '@infra/lan-sync/event',
} as const;

/** contextBridge key */
export const CONTEXT_BRIDGE_KEY = '@infra/lan-sync';

/** 与移动端保持一致的常量：UDP 端口、组播地址与协议版本 */
export const LAN_SYNC_UDP_PORT = 47821;
export const LAN_SYNC_MULTICAST_ADDR = '239.255.42.99';
export const LAN_SYNC_BROADCAST_ADDR = '255.255.255.255';
export const LAN_SYNC_PROTOCOL_VERSION = 1;
export const LAN_SYNC_HELLO_INTERVAL_MS = 1200;
export const LAN_SYNC_PEER_TTL_MS = 5000;
export const LAN_SYNC_CONNECT_TIMEOUT_MS = 3500;
