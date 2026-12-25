package dev.nowpush

import android.util.AtomicFile
import java.io.File
import java.io.FileNotFoundException
import java.util.UUID
import org.json.JSONObject

internal fun save(path: File, data: ByteArray) {
    path.parentFile!!.mkdirs()
    val file = AtomicFile(path)
    val out = file.startWrite()

    try {
        out.write(data)
        file.finishWrite(out)
    } catch (e: Exception) {
        file.failWrite(out)
        throw e
    }
}

// The runtime directory is private and excluded from backups. This file is
// independent of bundle trials and cannot be overwritten by the JS storage API.
internal fun installationId(root: File): String {
    val file = File(root, "installation")
    if (!file.exists()) save(file, UUID.randomUUID().toString().toByteArray())
    return UUID.fromString(AtomicFile(file).readFully().toString(Charsets.UTF_8)).toString()
}

// One per process. All access is serialized by NowPush, including React host reloads.
internal class LaunchJournal(val root: File, deferred: Boolean, val binaryVersion: String) {
    private enum class Phase { AUTOMATIC, PREPARED, VISIBLE, RELOADING, ACTIVATED }

    private val path = File(root, "journal.json")
    private var recovery: ByteArray? = null
    private var phase = if (deferred) Phase.PREPARED else Phase.AUTOMATIC
    private var running: String? = null
    private var startedTrial: Long? = null
    var mismatched = false
        private set

    // React Native may eagerly construct the next module before loadScript().
    val reloaded get() = phase == Phase.RELOADING || phase == Phase.ACTIVATED

    fun acceptsBridge(afterReload: Boolean) =
        phase != Phase.RELOADING && afterReload == reloaded

    init {
        try {
            val state = readState()
            if (state != null) selectInitial(state, deferred)
        } catch (_: Exception) {
            // If storage is unavailable, the embedded bundle must remain usable.
            running = null
        }
    }

    private fun flushRecovery() {
        recovery?.let {
            commit(it)
            recovery = null
        }
    }

    private fun readBytes(): ByteArray? {
        flushRecovery()
        return try {
            AtomicFile(path).readFully()
        } catch (e: FileNotFoundException) {
            if (path.exists()) throw e
            null
        }
    }

    // On a replacement install we may see an earlier binary's directory.
    // Keep its files and sequence floor intact, and stay on embedded JS.
    private fun parseState(bytes: ByteArray): JSONObject {
        val state = JSONObject(String(bytes))
        if (binaryVersion.isBlank() || state.opt("binaryVersion") != binaryVersion) {
            mismatched = true
        }
        check(!mismatched) { "Journal version changed. Rebuild with a new runtime." }
        return state
    }

    private fun readState() = readBytes()?.let(::parseState)

    fun commit(bytes: ByteArray) {
        parseState(bytes)
        save(path, bytes)
        // AtomicFile can log a failed rename without throwing.
        check(AtomicFile(path).readFully().contentEquals(bytes))
    }

    private fun saveRecovery(state: JSONObject) {
        recovery = state.toString().toByteArray()
        flushRecovery()
    }

    private fun candidate(entry: JSONObject?): String? {
        if (entry == null) return null

        val sequence = entry.getLong("sequence")
        val name = if (entry.optBoolean("assembled")) "now.launch.js" else "index.android.bundle"
        val file = File(root, "versions/$sequence/CodePush/$name")
        if (!file.isFile || Assembly.digest(file) != entry.optString("bundleHash")) return null
        return file.absolutePath
    }

    private fun recoverCrash(state: JSONObject): Boolean {
        if (!state.has("trial")) return false
        state.put("failed", state.remove("trial"))
        return true
    }

    private fun selectInitial(state: JSONObject, deferred: Boolean) {
        // A silent wake may run JavaScript, but must never consume a pending or failed launch.
        var changed = false
        if (!deferred) {
            changed = recoverCrash(state)
            if (!changed && state.has("pending")) {
                if (startTrial(state)) return
                changed = true
            }
        }

        running = candidate(state.optJSONObject("good"))
        if (running == null && state.has("good")) {
            state.remove("good")
            changed = true
        }
        if (changed) {
            try {
                saveRecovery(state)
            } catch (_: Exception) {
                // Keep the known good path. The next read retries journal repair first.
            }
        }
    }

    fun bundlePath(): String? {
        if (phase == Phase.RELOADING) phase = Phase.ACTIVATED
        return running
    }

    fun prune(keep: Set<String>) {
        val state = readState() ?: return
        if (state.has("trial") || state.has("failed")) return
        val pending = state.optJSONObject("pending") ?: return
        val next = pending.getLong("sequence")
        if (next != state.getLong("floor")) return
        val fallback = if (state.has("good")) state.getJSONObject("good").getLong("sequence") else null

        // A running process may still open assets from an earlier directory.
        val active = running?.let { File(it).parentFile?.parentFile?.name }
        File(root, "cache").listFiles()?.filter { it.name !in keep }?.forEach { it.delete() }
        File(root, "versions").listFiles()?.forEach {
            val sequence = it.name.toLongOrNull() ?: return@forEach
            if (sequence in 1L until next && sequence != fallback && it.name != active)
                it.deleteRecursively()
        }
    }

    fun beginLaunch(): Boolean {
        if (phase != Phase.PREPARED) return false
        phase = Phase.VISIBLE
        val state = readState()
        if (state != null && recoverCrash(state)) saveRecovery(state)
        return true
    }

    private fun startTrial(state: JSONObject): Boolean {
        val pending = state.getJSONObject("pending")
        val next = candidate(pending)
        if (next == null) {
            state.put("failed", state.remove("pending"))
            return false
        }
        state.put("trial", state.remove("pending"))
        try {
            commit(state.toString().toByteArray())
        } catch (_: Exception) {
            state.put("pending", state.remove("trial"))
            return false
        }
        startedTrial = pending.getLong("sequence")
        running = next
        return true
    }

    fun activate(expected: String, reload: () -> Unit): Boolean {
        if (phase != Phase.VISIBLE) return false
        val state = readState() ?: return false
        if (state.has("trial") || state.has("failed")) return false
        val pending = state.optJSONObject("pending") ?: return false
        val sequence = pending.opt("sequence")
        if (sequence !is Int && sequence !is Long) return false
        if (sequence != state.opt("floor") || sequence.toString() != expected) return false
        if (pending.getLong("sequence") !in 1..9007199254740991L) return false

        val previous = running
        if (!startTrial(state)) {
            if (state.has("failed")) saveRecovery(state)
            return false
        }

        // Invalidate the old bridge before asking the host to build the next one.
        phase = Phase.RELOADING
        try {
            reload()
        } catch (_: Exception) {
            phase = Phase.VISIBLE
            running = previous
            startedTrial = null
            state.put("pending", state.remove("trial"))
            saveRecovery(state)
            return false
        }
        return true
    }

    fun read(): ByteArray? {
        val bytes = readBytes() ?: return null
        val state = parseState(bytes)
        if (state.has("trial")) {
            check(state.getJSONObject("trial").getLong("sequence") == startedTrial) {
                "Journal does not match the running trial"
            }
        }
        return bytes
    }
}
