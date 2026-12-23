package dev.nowpush

import java.io.File
import java.nio.ByteBuffer
import java.util.Base64
import org.json.JSONObject

fun main(args: Array<String>) = exercise(args, null)

fun exercise(args: Array<String>, reference: ((File, File, File) -> Unit)?) {
    val dir = File(args[0])
    val work = File(args[1])
    for (name in listOf("color", "label", "feature", "translation", "skipped", "catalog")) {
        val root = File(work, name)
        val base = File(dir, "android/$name.base")
        val plan = JSONObject(File(dir, "android/$name.json").readText())
        val source = File(root, "versions/1/CodePush/index.android.bundle")
        base.copyTo(source)
        val good = JSONObject().put("sequence", 1).put("bundleHash", plan.getString("base"))
        plan.put("sequence", 2)
        fun apply(data: JSONObject): String = HermesPatch.apply(root, good, data, {
            base.inputStream().use { HermesPatch.asset(it) }
        }, { Base64.getDecoder().decode(it) })

        val patch = File(dir, "android/$name.bsdiff")
        val other = File(root, "reference.hbc")
        val warmup = if (reference == null) 1 else 4
        val samples = if (reference == null) 5 else 30
        for (i in 1-warmup..samples) {
            if (i == 1) plan.put("from", 1)
            fun run(control: Boolean) {
                val start = System.nanoTime()
                val actual = if (control) {
                    check(Assembly.digest(source) == plan.getString("base"))
                    check(Assembly.digest(patch) == plan.getString("hash"))
                    reference!!(source, patch, other)
                    Assembly.digest(other)
                } else apply(plan)
                val micros = (System.nanoTime() - start) / 1000
                check(actual == plan.getString("target"))
                val implementation = if (control) "hot-updater" else "kivri"
                if (i > 0) println("android,$name,$i," + micros / 1000.0 + ",$implementation")
            }
            if (reference != null && i % 2 == 0) run(true)
            run(false)
            if (reference != null && i % 2 != 0) run(true)
        }

        // Simulate an uncompressed asset at a non-zero offset in a larger APK.
        val apk = File(root, "fixture.apk")
        val prefix = 65741L
        apk.outputStream().use { out ->
            out.write(ByteArray(prefix.toInt()) { 1 })
            base.inputStream().use { it.copyTo(out) }
            out.write(ByteArray(512) { 2 })
        }
        val file = apk.inputStream()
        val fd = file.channel
        HermesPatch.Source(file, prefix, base.length().toInt()).use { source ->
            check(source.digest() == plan.getString("base"))
            check(runCatching { source.read(source.size - 1, ByteArray(2), 2) }.isFailure)
            check(runCatching { source.read(-1, ByteArray(1), 1) }.isFailure)
        }
        check(!fd.isOpen)
        val embedded = JSONObject(plan.toString()).apply { remove("from") }
        val actual = HermesPatch.apply(root, good, embedded, {
            HermesPatch.Source(apk.inputStream(), prefix, base.length().toInt())
        }, { Base64.getDecoder().decode(it) })
        check(actual == plan.getString("target"))
        val short = File(root, "short")
        short.writeBytes(ByteArray(128))
        short.inputStream().use { stream ->
            HermesPatch.Source(stream, 0, 256).use { source ->
                check(runCatching { source.digest() }.isFailure)
            }
        }

        val output = File(root, "versions/2/CodePush/index.android.bundle")
        check(Assembly.digest(output) == plan.getString("target"))
        val active = JSONObject().put("sequence", 2).put("bundleHash", plan.getString("target"))
        val chunks = plan.getJSONArray("chunks")
        val ids = (0 until chunks.length()).map { chunks.getString(it) }.toSet()
        check(HermesPatch.reuse(root, active, ids) { error("unexpected asset") }.toSet() == ids)
        fun reject(modify: (JSONObject) -> Unit) {
            val bad = JSONObject(plan.toString())
            modify(bad)
            check(runCatching { apply(bad) }.isFailure)
        }
        reject { it.put("from", 2) }
        reject { it.put("hash", "wrong") }
        reject { it.put("size", 33 * 1024 * 1024) }
        reject { it.put("target", "wrong") }
        reject {
            val data = Base64.getDecoder().decode(it.getString("data"))
            val truncated = data.copyOf(data.size - 8)
            it.put("data", Base64.getEncoder().encodeToString(truncated))
            it.put("hash", Assembly.digest(ByteBuffer.wrap(truncated)))
        }
        check(Assembly.digest(source) == plan.getString("base"))
    }
}
