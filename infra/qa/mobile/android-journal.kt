@file:JvmName("AndroidJournal")

package dev.nowpush

import java.io.File
import org.json.JSONObject

fun main(args: Array<String>) {
    val root = File(args.single(), "sandbox")
    val journal = File(root, "journal.json")
    val id = installationId(root)
    check(installationId(root) == id && installationId(File(root, "another")) != id)
    check(!journal.exists())

    fun state() = JSONObject(journal.readText())
    fun bundle(sequence: Int, name: String): File {
        val file = File(root, "versions/$sequence/CodePush/$name")
        file.parentFile!!.mkdirs()
        file.writeText("test bundle $sequence")
        return file
    }
    fun entry(sequence: Int, file: File) = JSONObject()
        .put("sequence", sequence)
        .put("bundleHash", Assembly.digest(file))
        .put("assembled", file.name == "now.launch.js")

    val good = bundle(1, "index.android.bundle")
    val patch = bundle(2, "now.launch.js")
    val staged = JSONObject().put("floor", 2).put("binaryVersion", "1.0.0")
        .put("good", entry(1, good)).put("pending", entry(2, patch)).toString()

    // Never start good or pending from another binary or clear its floor.
    for (version in listOf(null, "1.0", "2.0.0")) {
        val old = JSONObject(staged).put("binaryVersion", version).toString()
        journal.writeText(old)
        for (deferred in listOf(false, true)) {
            val process = LaunchJournal(root, deferred, binaryVersion = "1.0.0")
            check(process.mismatched && process.bundlePath() == null)
            check(runCatching { process.read() }.isFailure)
            check(runCatching { process.commit(staged.toByteArray()) }.isFailure)
            check(journal.readText() == old)
        }
    }
    check(journal.delete())
    val empty = LaunchJournal(root, deferred = true, binaryVersion = "1.0.0")
    check(runCatching { empty.commit("{}".toByteArray()) }.isFailure)
    check(!journal.exists())

    // A background wake can stage an update. Only a visible launch can consume it.
    val launch = LaunchJournal(root, deferred = true, binaryVersion = "1.0.0")
    check(launch.bundlePath() == null)
    launch.commit(staged.toByteArray())
    check(!launch.activate("2") {})
    val foreground = LaunchJournal(root, deferred = true, binaryVersion = "1.0.0")
    check(foreground.bundlePath() == good.path)
    check(journal.readText() == staged)
    check(foreground.beginLaunch() && !foreground.beginLaunch())
    check(!foreground.activate("1") {})
    journal.writeText(JSONObject(staged).put("floor", 3).toString())
    check(!foreground.activate("2") {})
    journal.writeText(staged)

    // Fail an atomic write and a synchronous reload. Neither can consume pending.
    val blocked = File(root, "journal.json.tmp")
    check(blocked.mkdir())
    check(!foreground.activate("2") {})
    check(blocked.delete())
    check(!foreground.activate("2") { error("host unavailable") })
    check(foreground.bundlePath() == good.path && state().has("pending"))
    check(foreground.activate("2") {
        check(state().has("trial") && !state().has("pending"))
        check(!foreground.acceptsBridge(false) && !foreground.acceptsBridge(true))
    })
    check(foreground.bundlePath() == patch.path)
    check(!foreground.acceptsBridge(false) && foreground.acceptsBridge(true))
    check(!foreground.activate("2") {} && !foreground.beginLaunch())

    // A silent wake after a crash neither confirms nor rolls back the trial.
    val recovered = LaunchJournal(root, deferred = true, binaryVersion = "1.0.0")
    check(recovered.bundlePath() == good.path)
    check(runCatching { recovered.read() }.isFailure && state().has("trial"))
    check(recovered.beginLaunch())
    check(state().has("failed") && !state().has("trial") && state().getInt("floor") == 2)

    // Existing immediate-at-process-start integrations keep their original behavior.
    journal.writeText(staged)
    val legacy = LaunchJournal(root, deferred = false, binaryVersion = "1.0.0")
    check(legacy.bundlePath() == patch.path && state().has("trial"))
    check(!legacy.beginLaunch() && !legacy.activate("2") {})
    check(LaunchJournal(root, deferred = false, binaryVersion = "1.0.0").bundlePath() == good.path)
    check(state().has("failed"))

    journal.writeText(staged)
    patch.appendText("corrupted")
    val bad = LaunchJournal(root, deferred = true, binaryVersion = "1.0.0")
    check(bad.beginLaunch() && !bad.activate("2") {})
    check(state().has("failed") && !state().has("pending"))
    check(bad.bundlePath() == good.path)

    // Keep version 1 (running), 3 (fallback), 4 (pending) and 5 (newer).
    val assets = (1..5).associateWith { bundle(it, "late.png") }
    bad.prune(emptySet())
    check(assets.values.all { it.isFile })
    val future = JSONObject().put("binaryVersion", "1.0.0").put("floor", 4)
        .put("good", JSONObject().put("sequence", 3))
        .put("pending", JSONObject().put("sequence", 4))
    bad.commit(future.toString().toByteArray())
    bad.prune(emptySet())
    for ((id, file) in assets) {
        if (id == 2) check(!file.exists()) else check(file.readText() == "test bundle $id")
    }
    println("Android journal JVM checks passed")
}
