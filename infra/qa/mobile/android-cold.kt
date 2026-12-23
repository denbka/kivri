package dev.nowpush

import android.os.Debug
import android.util.Base64
import com.hotupdater.BsdiffPatch
import java.io.File
import org.json.JSONObject

// Run exactly one reconstruction per ART process. Compare the same checks
// as the paired test, this time with Android's Base64 and no JVM warmup.
private fun peakRssKiB(): Long {
    val line = File("/proc/self/status").useLines { lines -> lines.first { it.startsWith("VmHWM:") } }
    return line.filter(Char::isDigit).toLong()
}

private fun allocated() = Debug.getRuntimeStat("art.gc.bytes-allocated").toLong()

fun main(args: Array<String>) {
    val path = File(args[0])
    val name = args[1]
    val engine = args[2]
    val pair = args[3].toInt()
    val root = File(path, "once")
    val source = File(root, "versions/1/CodePush/index.android.bundle")
    val patch = File(path, "android/$name.bsdiff")
    val other = File(root, "reference.hbc")
    val target = File(root, "versions/2/CodePush/index.android.bundle")
    val plan = JSONObject(File(path, "android/$name.json").readText())
    plan.put("from", 1).put("sequence", 2)
    val good = JSONObject().put("sequence", 1).put("bundleHash", plan.getString("base"))
    File(path, "android/$name.base").copyTo(source, overwrite = true)
    target.parentFile!!.mkdirs()
    other.delete()
    target.delete()

    val peak = peakRssKiB()
    val memory = allocated()
    val start = System.nanoTime()
    val actual = when (engine) {
        "hot-updater" -> {
            check(Assembly.digest(source) == plan.getString("base"))
            check(Assembly.digest(patch) == plan.getString("hash"))
            BsdiffPatch.apply(source, patch, other)
            Assembly.digest(other)
        }
        "kivri" -> HermesPatch.apply(root, good, plan, { error("unexpected asset") }) {
            Base64.decode(it, Base64.NO_WRAP)
        }
        else -> error("unknown decoder")
    }
    val micros = (System.nanoTime() - start) / 1000
    val allocatedBytes = allocated() - memory
    val highWater = peakRssKiB()
    check(actual == plan.getString("target"))
    check(Assembly.digest(if (engine == "kivri") target else other) == actual)
    check(Assembly.digest(source) == plan.getString("base"))
    println("android,$name,$pair," + micros / 1000.0 + ",$engine,$peak,$highWater,$allocatedBytes")
}
