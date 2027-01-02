package `fun`.upup.musicfree.lanSync

import android.content.Context
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.wifi.WifiManager
import android.os.Build
import android.os.PowerManager
import android.util.Log
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.DatagramPacket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.MulticastSocket
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketTimeoutException
import java.nio.charset.StandardCharsets
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.roundToInt

/**
 * 局域网多设备同步播放的传输层（Android only）。
 *
 * 发现：UDP 组播 239.255.42.99:47821 + 广播 255.255.255.255:47821，每 1.2 秒发一次 hello，
 *       5 秒未见即摘除；同时用 Wi-Fi MulticastLock / WifiLock / 局部 WakeLock 保活。
 * 下发：主设备与各从设备建立 TCP 长连接，按行发送 JSON 文本（无换行）；
 *       主设备每帧写入全部已连从设备，从设备只接受来自主设备的帧。
 * 音量：通过 AudioManager 读写 STREAM_MUSIC，主设备把归一化音量同步给全部从设备。
 *
 * 线程：UDP 收、TCP accept、每条连接一个读线程、心跳调度线程；状态经 ConcurrentHashMap / volatile 串行。
 */
internal object LanSyncTransport {
    private const val TAG = "MusicFreeLanSync"
    private const val UDP_PORT = 47821
    private const val MULTICAST_ADDR = "239.255.42.99"
    private const val BROADCAST_ADDR = "255.255.255.255"
    private const val HELLO_INTERVAL_MS = 1200L
    private const val PEER_TTL_MS = 5000L
    private const val CONNECT_TIMEOUT_MS = 3500
    private const val PROTOCOL_VERSION = 1

    data class Peer(
        val id: String,
        var name: String,
        var address: String,
        var port: Int,
        var role: String,
        var lastSeenMs: Long,
    )

    interface Listener {
        fun onPeers(peers: List<Peer>)
        fun onCommand(json: String, from: String)
        fun onConnections(count: Int)
        fun onLanChange(available: Boolean)
    }

    @Volatile var listener: Listener? = null
    @Volatile var roleName: String = "off"
    @Volatile var displayName: String = ""
    @Volatile var lanAvailable: Boolean = false

    private lateinit var appContext: Context
    private var deviceId: String = ""
    private var tcpPort: Int = 0
    private var serverSocket: ServerSocket? = null
    private var udpSocket: MulticastSocket? = null
    private var scheduler: ScheduledExecutorService? = null
    private var multicastLock: WifiManager.MulticastLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private val started = AtomicBoolean(false)

    private val peers = ConcurrentHashMap<String, Peer>()
    /** 主设备主动连向从设备的长连接 */
    private val outgoing = ConcurrentHashMap<String, Socket>()
    /** 从设备接受的来自主设备的长连接 */
    private val incoming = ConcurrentHashMap<String, Socket>()
    @Volatile private var lastPeersSignature: String = ""

    fun deviceId(): String = deviceId

    fun start(context: Context, name: String, initialRole: String) {
        appContext = context.applicationContext
        if (started.get()) {
            // 已在运行：只更新展示名 / 角色，避免打断长连接
            displayName = name
            setRole(initialRole)
            return
        }
        if (!started.compareAndSet(false, true)) return
        val prefs = appContext.getSharedPreferences("lan_sync", Context.MODE_PRIVATE)
        deviceId = prefs.getString("device_id", null) ?: UUID.randomUUID().toString().also {
            prefs.edit().putString("device_id", it).apply()
        }
        displayName = name
        roleName = initialRole
        acquireLocks()

        val server = runCatching { ServerSocket(0, 32, InetAddress.getByName("0.0.0.0")) }.getOrNull()
        if (server == null) {
            releaseLocks()
            return
        }
        serverSocket = server
        tcpPort = server.localPort

        val udp = runCatching {
            MulticastSocket(null).apply {
                reuseAddress = true
                broadcast = true
                networkInterface = lanNetwork()?.let { runCatching { NetworkInterface.getByName(lanInterfaceName(it)) }.getOrNull() }
                bind(InetSocketAddress(UDP_PORT))
                runCatching { joinGroup(InetAddress.getByName(MULTICAST_ADDR)) }
            }
        }.getOrNull()
        if (udp == null) {
            runCatching { server.close() }
            serverSocket = null
            releaseLocks()
            return
        }
        udpSocket = udp
        started.set(true)
        lanAvailable = lanNetwork() != null
        listener?.onLanChange(lanAvailable)

        val pool = Executors.newScheduledThreadPool(6) { r -> Thread(r, "musicfree-lan-sync").apply { isDaemon = true } }
        scheduler = pool
        pool.execute { acceptLoop(server) }
        pool.execute { udpLoop(udp) }
        pool.scheduleAtFixedRate({ tick() }, 0, HELLO_INTERVAL_MS, TimeUnit.MILLISECONDS)
    }

    fun stop() {
        if (!started.compareAndSet(true, false)) return
        scheduler?.shutdownNow()
        scheduler = null
        closeAllSockets()
        releaseLocks()
        peers.clear()
        lastPeersSignature = ""
        emitPeers()
        listener?.onConnections(0)
    }

    fun setRole(next: String) {
        if (roleName == next) return
        roleName = next
        if (next != "master") {
            closeAll(outgoing)
        } else {
            // 切为主设备时断开原先作为从设备接进来的主设备连接，让它重新以从设备身份连回来
            closeAll(incoming)
        }
        emitConnections()
    }

    fun peerList(): List<Peer> = synchronized(peers) {
        peers.values.sortedBy { it.name }
    }

    fun sendState(json: String): Int {
        if (roleName != "master") return 0
        connectSlaves()
        val frame = (json.replace("\n", "") + "\n").toByteArray(StandardCharsets.UTF_8)
        var sent = 0
        for ((id, socket) in outgoing) {
            if (peers[id]?.role != "slave") {
                closeSocket(socket)
                outgoing.remove(id)
                continue
            }
            if (runCatching { writeFrame(socket, frame) }.isSuccess) {
                sent++
            } else {
                closeSocket(socket)
                outgoing.remove(id)
            }
        }
        emitConnections()
        return sent
    }

    fun sendToPeer(peerId: String, json: String) {
        val frame = (json.replace("\n", "") + "\n").toByteArray(StandardCharsets.UTF_8)
        val socket = outgoing[peerId] ?: incoming[peerId]
        if (socket != null && runCatching { writeFrame(socket, frame) }.isSuccess) {
            return
        }
        if (roleName == "master") {
            val peer = peers[peerId]
            if (peer != null) {
                val fresh = connectSocket(peer)
                if (fresh != null && runCatching { writeFrame(fresh, frame) }.isSuccess) {
                    return
                }
            }
        }
        throw IllegalStateException("E_PEER_UNREACHABLE")
    }

    fun getVolume(): Double {
        val am = appContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return 1.0
        val max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        if (max <= 0) return 1.0
        return (am.getStreamVolume(AudioManager.STREAM_MUSIC).toDouble() / max).coerceIn(0.0, 1.0)
    }

    fun setVolume(volume: Double) {
        val am = appContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
        val max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        if (max <= 0) return
        val target = (volume.coerceIn(0.0, 1.0) * max).roundToInt().coerceIn(0, max)
        if (am.getStreamVolume(AudioManager.STREAM_MUSIC) != target) {
            am.setStreamVolume(AudioManager.STREAM_MUSIC, target, 0)
        }
    }

    // ---------------- 内部实现 ----------------

    private fun tick() {
        if (!started.get()) return
        val net = lanNetwork()
        val available = net != null
        if (available != lanAvailable) {
            lanAvailable = available
            listener?.onLanChange(available)
        }
        synchronized(peers) {
            val now = System.currentTimeMillis()
            peers.entries.removeIf { now - it.value.lastSeenMs > PEER_TTL_MS }
        }
        emitPeers()
        sendHello()
        if (roleName == "master") {
            connectSlaves()
        } else {
            closeAll(outgoing)
        }
    }

    private fun sendHello() {
        val udp = udpSocket ?: return
        val json = JSONObject()
            .put("t", "hello")
            .put("v", PROTOCOL_VERSION)
            .put("id", deviceId)
            .put("name", displayName)
            .put("port", tcpPort)
            .put("role", roleName)
            .toString()
        val bytes = json.toByteArray(StandardCharsets.UTF_8)
        runCatching {
            udp.send(DatagramPacket(bytes, bytes.size, InetAddress.getByName(MULTICAST_ADDR), UDP_PORT))
        }.onFailure { Log.d(TAG, "multicast hello failed: ${it.message}") }
        runCatching {
            udp.send(DatagramPacket(bytes, bytes.size, InetAddress.getByName(BROADCAST_ADDR), UDP_PORT))
        }.onFailure { Log.d(TAG, "broadcast hello failed: ${it.message}") }
    }

    private fun udpLoop(udp: MulticastSocket) {
        val buf = ByteArray(2048)
        while (started.get()) {
            val packet = DatagramPacket(buf, buf.size)
            try {
                udp.receive(packet)
                val text = String(packet.data, packet.offset, packet.length, StandardCharsets.UTF_8)
                val obj = runCatching { JSONObject(text) }.getOrNull() ?: continue
                if (obj.optString("t") != "hello" || obj.optInt("v") != PROTOCOL_VERSION) continue
                val id = obj.optString("id")
                if (id.isEmpty() || id == deviceId) continue
                val ip = packet.address.hostAddress ?: continue
                val port = obj.optInt("port")
                if (port <= 0) continue
                val now = System.currentTimeMillis()
                val peer = peers[id]
                if (peer == null) {
                    peers[id] = Peer(id, obj.optString("name").ifBlank { "MusicFree" }, ip, port, obj.optString("role"), now)
                } else {
                    peer.name = obj.optString("name").ifBlank { peer.name }
                    peer.address = ip
                    peer.port = port
                    peer.role = obj.optString("role")
                    peer.lastSeenMs = now
                }
                emitPeers()
            } catch (e: Exception) {
                if (!started.get()) break
                if (e is SocketTimeoutException) continue
                Log.d(TAG, "udp receive: ${e.message}")
            }
        }
    }

    private fun acceptLoop(server: ServerSocket) {
        while (started.get()) {
            val socket = try {
                server.accept()
            } catch (e: Exception) {
                if (!started.get()) break
                Log.d(TAG, "accept: ${e.message}")
                continue
            }
            try {
                socket.tcpNoDelay = true
                socket.soTimeout = 10_000
            } catch (_: Exception) {
                runCatching { socket.close() }
                continue
            }
            scheduler?.execute { handleSocket(socket) }
        }
    }

    private fun handleSocket(socket: Socket) {
        try {
            val reader = BufferedReader(InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8))
            // 首帧为身份声明；之后每行都是 JSON 指令
            val identify = reader.readLine() ?: return
            val obj = runCatching { JSONObject(identify) }.getOrNull() ?: return
            if (obj.optString("t") != "identify") return
            val peerId = obj.optString("id")
            if (peerId.isEmpty() || peerId == deviceId) return
            val remoteRole = obj.optString("role")
            if (roleName == "master" && remoteRole == "master") return
            // 回送本端身份，对端据此登记连接
            runCatching { writeFrame(socket, identifyJson().toByteArray(StandardCharsets.UTF_8)) }
            registerSocket(if (roleName == "master") outgoing else incoming, peerId, socket)
            while (started.get()) {
                val line = reader.readLine() ?: break
                if (line.isEmpty()) continue
                listener?.onCommand(line, peerId)
            }
        } catch (e: Exception) {
            if (started.get()) Log.d(TAG, "socket read: ${e.message}")
        } finally {
            outgoing.remove(peerIdOf(socket), socket)
            incoming.remove(peerIdOf(socket), socket)
            closeSocket(socket)
            emitConnections()
        }
    }

    /** 记录 socket → peerId，便于 finally 中精确摘除 */
    private val socketOwners = ConcurrentHashMap<Socket, String>()

    private fun peerIdOf(socket: Socket): String = socketOwners[socket] ?: ""

    private fun registerSocket(map: ConcurrentHashMap<String, Socket>, peerId: String, socket: Socket) {
        socketOwners[socket] = peerId
        val old = map.put(peerId, socket)
        if (old != null && old != socket) {
            socketOwners.remove(old)
            closeSocket(old)
        }
        emitConnections()
    }

    private fun connectSlaves() {
        if (roleName != "master") return
        for (peer in peerList()) {
            if (peer.role != "slave") continue
            if (outgoing.containsKey(peer.id)) continue
            val sock = connectSocket(peer) ?: continue
            registerSocket(outgoing, peer.id, sock)
            scheduler?.execute { readPeer(peer.id, sock) }
        }
        for ((id, sock) in outgoing) {
            if (peers[id]?.role != "slave") {
                outgoing.remove(id)
                socketOwners.remove(sock)
                closeSocket(sock)
            }
        }
        emitConnections()
    }

    private fun connectSocket(peer: Peer): Socket? {
        val net = lanNetwork()
        val sock = runCatching {
            if (Build.VERSION.SDK_INT >= 21 && net != null) net.socketFactory.createSocket() else Socket()
        }.getOrNull() ?: return null
        return try {
            sock.tcpNoDelay = true
            sock.soTimeout = 10_000
            sock.connect(InetSocketAddress(peer.address, peer.port), CONNECT_TIMEOUT_MS)
            writeFrame(sock, identifyJson().toByteArray(StandardCharsets.UTF_8))
            sock
        } catch (e: Exception) {
            Log.d(TAG, "connect ${peer.name}(${peer.address}:${peer.port}): ${e.message}")
            closeSocket(sock)
            null
        }
    }

    private fun readPeer(peerId: String, socket: Socket) {
        try {
            val reader = BufferedReader(InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8))
            while (started.get()) {
                val line = reader.readLine() ?: break
                if (line.isEmpty()) continue
                listener?.onCommand(line, peerId)
            }
        } catch (e: Exception) {
            if (started.get()) Log.d(TAG, "peer read: ${e.message}")
        } finally {
            if (outgoing.remove(peerId, socket)) {
                socketOwners.remove(socket)
                closeSocket(socket)
                emitConnections()
            }
        }
    }

    private fun identifyJson(): String = JSONObject()
        .put("t", "identify")
        .put("id", deviceId)
        .put("name", displayName)
        .put("role", roleName)
        .toString()

    private fun writeFrame(socket: Socket, bytes: ByteArray) {
        val out: OutputStream = socket.getOutputStream()
        out.write(bytes)
        out.flush()
    }

    private fun closeSocket(socket: Socket?) {
        socketOwners.remove(socket)
        runCatching { socket?.close() }
    }

    private fun closeAll(map: ConcurrentHashMap<String, Socket>) {
        for (socket in map.values.toList()) closeSocket(socket)
        map.clear()
        emitConnections()
    }

    private fun closeAllSockets() {
        closeAll(outgoing)
        closeAll(incoming)
        socketOwners.clear()
        runCatching { serverSocket?.close() }
        runCatching { udpSocket?.close() }
        serverSocket = null
        udpSocket = null
    }

    private fun emitPeers() {
        val list = peerList()
        val signature = list.joinToString("|") { "${it.id}:${it.role}:${it.name}:${it.address}:${it.port}" }
        if (signature == lastPeersSignature) return
        lastPeersSignature = signature
        listener?.onPeers(list)
    }

    private fun emitConnections() {
        listener?.onConnections(outgoing.size)
    }

    private fun acquireLocks() {
        val wifi = appContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        runCatching {
            multicastLock = wifi?.createMulticastLock("musicfree-lan-sync")?.apply { acquire() }
        }.onFailure { Log.w(TAG, "multicast lock failed", it) }
        runCatching {
            wifiLock = wifi?.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "musicfree-lan-sync")?.apply { acquire() }
        }.onFailure { Log.w(TAG, "wifi lock failed", it) }
        val power = appContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
        runCatching {
            wakeLock = power?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "musicfree:lan-sync")?.apply { acquire() }
        }.onFailure { Log.w(TAG, "wake lock failed", it) }
    }

    private fun releaseLocks() {
        runCatching { multicastLock?.let { if (it.isHeld) it.release() } }
        runCatching { wifiLock?.let { if (it.isHeld) it.release() } }
        runCatching { wakeLock?.let { if (it.isHeld) it.release() } }
        multicastLock = null
        wifiLock = null
        wakeLock = null
    }

    private fun lanNetwork(): Network? {
        val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return null
        return runCatching {
            @Suppress("DEPRECATION")
            cm.allNetworks.firstOrNull { n ->
                val caps = cm.getNetworkCapabilities(n) ?: return@firstOrNull false
                !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) &&
                    (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))
            }
        }.getOrNull()
    }

    private fun lanInterfaceName(network: Network): String? {
        val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return null
        return runCatching { cm.getLinkProperties(network)?.interfaceName }.getOrNull()
    }
}
