package dev.nowpush

import android.content.Context
import android.util.AtomicFile
import android.util.Base64
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.common.LifecycleState
import com.facebook.react.uimanager.ViewManager
import java.io.File
import java.io.IOException
import java.security.KeyFactory
import java.security.Signature
import java.security.interfaces.RSAPublicKey
import java.security.spec.X509EncodedKeySpec
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

class NowPushPackage : ReactPackage {
    @Suppress("OVERRIDE_DEPRECATION")
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
        listOf(NowPush(reactContext))

    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
        emptyList()
}

class NowPush(ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {
    override fun getName() = "NowPush"

    override fun getConstants(): Map<String, Any> = synchronized(Companion) {
        val state = launch
        val version = when {
            state == null -> installedVersion(reactApplicationContext)
            state.mismatched -> ""
            else -> state.binaryVersion
        }
        mapOf("bsdiff" to HermesPatch.format, "binaryVersion" to version)
    }

    private fun embedded(): HermesPatch.Source {
        val assets = reactApplicationContext.assets
        val name = "index.android.bundle"
        val fd = try {
            assets.openFd(name)
        } catch (_: IOException) {
            // Compressed assets have no seekable descriptor.
            return assets.open(name).use { HermesPatch.asset(it) }
        }
        try {
            require(fd.length in 128L..HermesPatch.maxBundle.toLong())
            // The returned stream owns the descriptor until Source.close().
            return HermesPatch.Source(fd.createInputStream(), fd.startOffset, fd.length.toInt())
        } catch (error: Throwable) {
            fd.close()
            throw error
        }
    }

    private val afterReload = synchronized(Companion) { launch?.reloaded == true }

    companion object {
        private var launch: LaunchJournal? = null
        private var screen: LaunchScreen? = null
        private var reload: (() -> Unit)? = null
        private val root get() = checkNotNull(launch).root

        @Suppress("DEPRECATION")
        private fun installedVersion(context: Context): String = try {
            context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: ""
        } catch (_: Exception) {
            ""
        }

        @Synchronized
        internal fun registerReload(splash: LaunchScreen, callback: () -> Unit) {
            screen = splash
            reload = callback
        }

        @JvmStatic
        fun bundlePath(context: Context, runtime: String): String? =
            selectBundle(context, runtime, false)

        @JvmStatic
        fun prepareBundlePath(context: Context, runtime: String): String? =
            selectBundle(context, runtime, true)

        @Synchronized
        private fun selectBundle(context: Context, runtime: String, deferred: Boolean): String? {
            require(runtime.matches(Regex("[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,99}")))
            if (launch == null) {
                launch = LaunchJournal(
                    File(context.noBackupFilesDir, "NowPush/$runtime"),
                    deferred,
                    installedVersion(context)
                )
            }
            check(root.name == runtime) { "NowPush runtime changed during this process" }
            return launch?.bundlePath()
        }
    }

    private fun verify(args: JSONArray): Boolean {
        val der = Base64.decode(args.getString(0), Base64.DEFAULT)
        val publicKey = KeyFactory.getInstance("RSA")
            .generatePublic(X509EncodedKeySpec(der)) as RSAPublicKey

        val verifier = Signature.getInstance("SHA256withRSA")
        verifier.initVerify(publicKey)
        verifier.update(args.getString(1).toByteArray())
        return publicKey.modulus.bitLength() >= 2048 &&
            verifier.verify(Base64.decode(args.getString(2), Base64.DEFAULT))
    }

    private fun prune(items: JSONArray) {
        val keep = (0 until items.length()).map { items.getString(it) }.toSet()
        checkNotNull(launch).prune(keep)
    }

    private fun storageFile(path: String): File {
        val allowed = Regex(
            "journal[.]json|cache/[a-f0-9]{64}|versions/[0-9]+/CodePush/[A-Za-z0-9._@+ /-]+"
        )
        require(path.matches(allowed) && ".." !in path.split('/'))
        return File(root, path)
    }

    private fun read(file: File): String? {
        val bytes = if (file == File(root, "journal.json")) {
            checkNotNull(launch).read() ?: return null
        } else {
            if (!file.exists()) return null
            AtomicFile(file).readFully()
        }
        return Base64.encodeToString(bytes, Base64.NO_WRAP)
    }

    private fun switchBundle(op: String, data: String): Boolean {
        val callback = reload ?: return false
        val state = checkNotNull(launch)
        if (reactApplicationContext.lifecycleState != LifecycleState.RESUMED) return false

        return try {
            if (op == "beginLaunch") return state.beginLaunch()
            if (screen?.released != false) return false

            state.activate(data) {
                // Digesting a large bundle can race a pause or the startup watchdog.
                check(screen?.released == false)
                check(reactApplicationContext.lifecycleState == LifecycleState.RESUMED)
                callback()
            }
        } catch (_: Exception) {
            false
        }
    }

    @ReactMethod
    fun call(op: String, key: String, data: String, promise: Promise) = synchronized(Companion) {
        try {
            check(launch?.acceptsBridge(afterReload) == true) { "NowPush bridge replaced" }
            check(op == "finishLaunch" || launch?.mismatched == false) {
                "Journal version changed. Rebuild with a new runtime."
            }
            require(key.startsWith(root.name + "/")) {
                "NowPush runtime mismatch. Rebuild the app and JS bundle together."
            }
            val path = key.substringAfter('/')

            when (op) {
                "beginLaunch", "activate" -> {
                    require(path == "journal.json")
                    promise.resolve(switchBundle(op, data))
                }
                "finishLaunch" -> {
                    require(path == "journal.json")
                    screen?.finish()
                    promise.resolve(null)
                }
                "capabilities" -> promise.resolve("split")
                "embeddedHash" -> promise.resolve(embedded().use { it.digest() })
                "applyHermes", "reuseBlocks" -> {
                    require(path == "cache")
                    val good = launch?.read()?.let { JSONObject(String(it)).optJSONObject("good") }
                    if (op == "applyHermes") {
                        promise.resolve(HermesPatch.apply(root, good, JSONObject(data), ::embedded) {
                            Base64.decode(it, Base64.NO_WRAP)
                        })
                    } else {
                        val items = JSONArray(data)
                        require(items.length() in 1..2048)
                        val ids = (0 until items.length()).map { items.getString(it) }.toSet()
                        val hits = Arguments.createArray()
                        HermesPatch.reuse(root, good, ids, ::embedded).forEach { hits.pushString(it) }
                        promise.resolve(hits)
                    }
                }
                "cached" -> promise.resolve(Assembly.cached(root, JSONArray(data)))
                "join" -> promise.resolve(Assembly.join(root, path, JSONObject(data)))
                "nonce" -> promise.resolve(UUID.randomUUID().toString())
                "installationId" -> promise.resolve(installationId(root))
                "verify" -> promise.resolve(verify(JSONArray(data)))
                "prune" -> {
                    prune(JSONArray(data))
                    promise.resolve(null)
                }
                else -> {
                    val file = storageFile(path)
                    when (op) {
                        "read" -> promise.resolve(read(file))
                        "putBlock", "write" -> {
                            val bytes = Base64.decode(data, Base64.DEFAULT)
                            if (op == "putBlock") Assembly.verifyBlock(path, bytes)
                            if (path == "journal.json") checkNotNull(launch).commit(bytes)
                            else save(file, bytes)
                            promise.resolve(null)
                        }
                        else -> error("Invalid operation")
                    }
                }
            }
        } catch (e: Exception) {
            promise.reject("nowpush", e)
        }
    }
}
