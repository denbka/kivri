package dev.nowpush

import android.util.AtomicFile
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import java.io.File
import java.nio.ByteBuffer
import java.security.MessageDigest
import org.json.JSONArray
import org.json.JSONObject

internal object Assembly {
    private val hashPattern = Regex("[a-f0-9]{64}")
    private val targetPattern = Regex("versions/[0-9]+/CodePush/[A-Za-z0-9._@+ /-]+")
    private const val MIB = 1024 * 1024

    private const val digits = "0123456789abcdef"

    fun MessageDigest.hex(): String {
        val bytes = digest()
        return buildString(bytes.size * 2) {
            for (byte in bytes) {
                val value = byte.toInt() and 255
                append(digits[value ushr 4])
                append(digits[value and 15])
            }
        }
    }

    fun verifyBlock(path: String, data: ByteArray) {
        require(data.size in 1..131072)
        val hash = MessageDigest.getInstance("SHA-256")
        hash.update(data)
        require(path == "cache/" + hash.hex()) { "Chunk mismatch" }
    }

    fun digest(bytes: ByteBuffer): String {
        val hash = MessageDigest.getInstance("SHA-256")
        hash.update(bytes.duplicate())
        return hash.hex()
    }

    fun digest(file: File): String {
        val hash = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(65536)
        file.inputStream().use { source ->
            while (true) {
                val count = source.read(buffer)
                if (count < 0) break
                hash.update(buffer, 0, count)
            }
        }
        return hash.hex()
    }

    fun cached(root: File, ids: JSONArray): WritableMap {
        val hits = Arguments.createMap()
        for (i in 0 until ids.length()) {
            val id = ids.getString(i)
            require(hashPattern.matches(id))
            val block = File(root, "cache/$id")
            if (block.isFile && block.length() in 1L..131072L && digest(block) == id)
                hits.putBoolean(id, true)
        }
        return hits
    }

    private fun validPath(path: String) =
        targetPattern.matches(path) && path.split('/').none { it.isEmpty() || it == "." || it == ".." }

    // Only the SDK's version directory is writable. Verify each input while
    // copying it, including previously verified cache hits. Commit atomically.
    fun join(root: File, path: String, plan: JSONObject): String {
        require(validPath(path))
        val launch = path.endsWith("/CodePush/now.launch.js")
        val prefix = path.substringBefore("/CodePush/") + "/CodePush/"
        val expected = plan.getInt("size")
        require(expected >= 0 && expected <= (if (launch) 48 else 300) * MIB)
        val parts = plan.getJSONArray("parts")
        require(parts.length() <= 20000)
        val target = File(root, path)
        target.parentFile!!.mkdirs()
        val atomic = AtomicFile(target)
        val hash = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(65536)
        val output = atomic.startWrite()
        var written = 0

        fun append(bytes: ByteArray, count: Int) {
            require(count <= expected - written)
            output.write(bytes, 0, count)
            hash.update(bytes, 0, count)
            written += count
        }

        try {
            for (i in 0 until parts.length()) {
                val part = parts.getJSONObject(i)
                if (part.has("text")) {
                    val text = part.getString("text")
                    require(launch && text.length <= 4096)
                    val content = text.toByteArray()
                    append(content, content.size)
                    continue
                }

                val name = part.getString("path")
                val digest = part.getString("digest")
                require(hashPattern.matches(digest))
                if (launch) require(validPath(name) && name.startsWith(prefix) && name != path)
                else require(name == "cache/$digest")

                val sourceHash = MessageDigest.getInstance("SHA-256")
                File(root, name).inputStream().use { source ->
                    while (true) {
                        val count = source.read(buffer)
                        if (count < 0) break
                        sourceHash.update(buffer, 0, count)
                        append(buffer, count)
                    }
                }
                require(sourceHash.hex() == digest) { "Source digest mismatch" }
            }
            require(written == expected) { "Size mismatch" }
            atomic.finishWrite(output)
            return hash.hex()
        } catch (e: Exception) {
            atomic.failWrite(output)
            throw e
        }
    }
}
