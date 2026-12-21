package dev.nowpush

import android.app.Application
import android.content.Context
import com.facebook.react.ReactHost
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.JSBundleLoader
import com.facebook.react.bridge.JSBundleLoaderDelegate
import com.facebook.react.common.annotations.UnstableReactNativeAPI
import com.facebook.react.defaults.DefaultComponentsRegistry
import com.facebook.react.defaults.DefaultReactHostDelegate
import com.facebook.react.defaults.DefaultTurboModuleManagerDelegate
import com.facebook.react.fabric.ComponentFactory
import com.facebook.react.runtime.ReactHostImpl

/** Release-only Hermes host. Debug builds should use the app's normal Metro host. */
object NowPushReactHost {
    @OptIn(UnstableReactNativeAPI::class)
    @JvmStatic
    fun create(context: Context, packageList: List<ReactPackage>, runtime: String): ReactHost {
        // The default host captures one fixed loader. Its Release dev support manager
        // ignores setBundleSource, so reload must consult our verified path each time.
        val loader = object : JSBundleLoader() {
            override fun loadScript(delegate: JSBundleLoaderDelegate): String {
                val path = NowPush.prepareBundlePath(context, runtime)
                val source = if (path == null) {
                    createAssetLoader(context, "assets://index.android.bundle", true)
                } else {
                    createFileLoader(path)
                }
                return source.loadScript(delegate)
            }
        }
        val delegate = DefaultReactHostDelegate(
            jsMainModulePath = "index",
            jsBundleLoader = loader,
            reactPackages = packageList,
            turboModuleManagerDelegateBuilder = DefaultTurboModuleManagerDelegate.Builder()
        )
        val components = ComponentFactory()
        DefaultComponentsRegistry.register(components)
        val host = ReactHostImpl(context, delegate, components, false, false)
        val screen = LaunchScreen(context.applicationContext as Application)
        NowPush.registerReload(screen) { host.reload("Activate verified NowPush update") }
        return host
    }
}
