package `fun`.upup.musicfree.lanSync

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider

// app 内 TurboModule，非 autolink，在 MainApplication 手动注册（Android only）
class NativeLanSyncPackage : BaseReactPackage() {

    override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
        if (name == NativeLanSyncModule.NAME) NativeLanSyncModule(reactContext) else null

    override fun getReactModuleInfoProvider(): ReactModuleInfoProvider = ReactModuleInfoProvider {
        mapOf(
            NativeLanSyncModule.NAME to ReactModuleInfo(
                NativeLanSyncModule.NAME,
                NativeLanSyncModule.NAME,
                false,
                false,
                false,
                true,
            ),
        )
    }
}
