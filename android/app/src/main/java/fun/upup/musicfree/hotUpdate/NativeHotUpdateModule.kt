package `fun`.upup.musicfree.hotUpdate

import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.annotations.ReactModule
import `fun`.upup.musicfree.specs.NativeHotUpdateSpec
import java.util.concurrent.Executors

/** 增量更新 TurboModule：文件校验与切换在单线程后台执行，避免阻塞 UI */
@ReactModule(name = NativeHotUpdateModule.NAME)
class NativeHotUpdateModule(reactContext: ReactApplicationContext) :
    NativeHotUpdateSpec(reactContext) {

    companion object {
        const val NAME = "NativeHotUpdate"
    }

    private val executor =
        Executors.newSingleThreadExecutor { r -> Thread(r, "NativeHotUpdate") }

    override fun getHostVersion(): String = HotUpdateStorage.HOST_VERSION

    override fun getStatus(promise: Promise) = dispatch(promise) {
        HotUpdateStorage.statusJson(reactApplicationContext)
    }

    override fun install(
        filePath: String,
        expectedSha256: String,
        version: String,
        minHostVersion: String,
        promise: Promise,
    ) = dispatch(promise) {
        HotUpdateStorage.install(
            reactApplicationContext,
            filePath,
            expectedSha256,
            version,
            minHostVersion,
        )
    }

    override fun rollback(promise: Promise) = dispatch(promise) {
        HotUpdateStorage.rollback(reactApplicationContext)
    }

    override fun restart() {
        reactApplicationContext.runOnUiQueueThread {
            val context = reactApplicationContext
            val intent =
                context.packageManager.getLaunchIntentForPackage(context.packageName)
                    ?: return@runOnUiQueueThread
            intent.addFlags(
                android.content.Intent.FLAG_ACTIVITY_NEW_TASK or
                    android.content.Intent.FLAG_ACTIVITY_CLEAR_TASK,
            )
            context.startActivity(intent)
            Runtime.getRuntime().exit(0)
        }
    }

    private fun dispatch(promise: Promise, block: () -> String) {
        executor.execute {
            try {
                promise.resolve(block())
            } catch (e: IllegalArgumentException) {
                promise.reject(e.message ?: "E_HU_INVALID", e)
            } catch (e: Throwable) {
                promise.reject("E_HU_IO", e)
            }
        }
    }
}
