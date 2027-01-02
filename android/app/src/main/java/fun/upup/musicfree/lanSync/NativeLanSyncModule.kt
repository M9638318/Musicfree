package `fun`.upup.musicfree.lanSync

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import com.facebook.react.module.annotations.ReactModule
import `fun`.upup.musicfree.specs.NativeLanSyncSpec

/** 局域网多设备同步播放的桥：只做参数 / 事件转换，传输与音量规则都在 [LanSyncTransport] */
@ReactModule(name = NativeLanSyncModule.NAME)
class NativeLanSyncModule(reactContext: ReactApplicationContext) : NativeLanSyncSpec(reactContext) {
    private val listener = object : LanSyncTransport.Listener {
        override fun onPeers(peers: List<LanSyncTransport.Peer>) = emitOnPeers(
            Arguments.createMap().apply { putArray("peers", peersArray(peers)) },
        )

        override fun onCommand(json: String, from: String) = emitOnCommand(
            Arguments.createMap().apply {
                putString("json", json)
                putString("from", from)
            },
        )

        override fun onConnections(count: Int) = emitOnConnections(
            Arguments.createMap().apply { putInt("count", count) },
        )

        override fun onLanChange(available: Boolean) = emitOnLanChange(
            Arguments.createMap().apply { putBoolean("available", available) },
        )
    }

    init {
        LanSyncTransport.listener = listener
    }

    override fun start(displayName: String, role: String, promise: Promise) {
        LanSyncTransport.start(reactApplicationContext, displayName, role)
        promise.resolve(null)
    }

    override fun stop() = LanSyncTransport.stop()

    override fun setRole(role: String, promise: Promise) {
        LanSyncTransport.setRole(role)
        promise.resolve(null)
    }

    override fun getPeers(promise: Promise) = promise.resolve(peersArray(LanSyncTransport.peerList()))

    override fun getDeviceId(): String = LanSyncTransport.deviceId()

    override fun getDisplayName(): String = LanSyncTransport.displayName

    override fun getVolume(promise: Promise) = promise.resolve(LanSyncTransport.getVolume())

    override fun setVolume(volume: Double, promise: Promise) {
        LanSyncTransport.setVolume(volume)
        promise.resolve(null)
    }

    override fun sendState(json: String, promise: Promise) =
        promise.resolve(LanSyncTransport.sendState(json).toDouble())

    override fun sendToPeer(peerId: String, json: String, promise: Promise) {
        try {
            LanSyncTransport.sendToPeer(peerId, json)
            promise.resolve(null)
        } catch (e: Exception) {
            promise.reject("E_PEER_UNREACHABLE", e.message)
        }
    }

    override fun isLanAvailable(): Boolean = LanSyncTransport.lanAvailable

    override fun invalidate() {
        LanSyncTransport.listener = null
        LanSyncTransport.stop()
        super.invalidate()
    }

    private fun peersArray(peers: List<LanSyncTransport.Peer>): WritableArray =
        Arguments.createArray().apply {
            peers.forEach { p ->
                pushMap(
                    Arguments.createMap().apply {
                        putString("id", p.id)
                        putString("name", p.name)
                        putString("address", p.address)
                        putInt("port", p.port)
                        putString("role", p.role)
                        putDouble("lastSeenMs", p.lastSeenMs.toDouble())
                    },
                )
            }
        }

    companion object {
        const val NAME = "NativeLanSync"
    }
}
