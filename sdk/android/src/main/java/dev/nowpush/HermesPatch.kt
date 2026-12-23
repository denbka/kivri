package dev.nowpush

import dev.nowpush.Assembly.hex
import java.security.MessageDigest
import java.io.ByteArrayInputStream
import java.io.Closeable
import java.io.DataInputStream
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream
import org.json.JSONObject

internal object HermesPatch {
    const val maxBundle = 32 * 1024 * 1024
    private const val maxPatch = 1024 * 1024
    private const val maxBlock = 131072
    const val format = "ENDSLEY/BSDIFF43"

    // Positional reads stay inside the asset, including when it lives in an APK.
    class Source private constructor(
        val size: Int,
        private val file: FileInputStream?,
        private val start: Long,
        private val data: ByteArray?,
    ) : Closeable {
        constructor(file: FileInputStream, start: Long, size: Int) : this(size, file, start, null)
        constructor(bytes: ByteArray) : this(bytes.size, null, 0, bytes)

        init {
            require(size in 128..maxBundle && start in 0..(Long.MAX_VALUE - size))
        }

        override fun close() { file?.close() }

        fun read(position: Int, buffer: ByteArray, count: Int) {
            require(position in 0..size && count in 0..(size - position))
            if (file == null) {
                System.arraycopy(data!!, position, buffer, 0, count)
                return
            }
            val channel = file.channel
            val dst = ByteBuffer.wrap(buffer, 0, count)
            while (dst.hasRemaining()) {
                require(channel.read(dst, start + position + dst.position()) > 0)
            }
        }

        fun digest(): String {
            val hash = MessageDigest.getInstance("SHA-256")
            val block = ByteArray(65536)
            var position = 0
            while (position < size) {
                val n = minOf(block.size, size - position)
                read(position, block, n)
                hash.update(block, 0, n)
                position += n
            }
            return hash.hex()
        }
    }

    // AssetInputStream reports the remaining asset length even for compressed APKs.
    fun asset(input: InputStream): Source {
        val size = input.available()
        require(size in 128..maxBundle)
        val buffer = ByteArray(size)
        DataInputStream(input).readFully(buffer)
        require(input.read() == -1)
        return Source(buffer)
    }

    private fun confirmed(root: File, good: JSONObject): Source {
        val from = good.getLong("sequence")
        require(from > 0 && !good.optBoolean("assembled"))
        val file = File(root, "versions/$from/CodePush/index.android.bundle")
        val size = file.length()
        require(file.isFile && size in 128L..maxBundle.toLong())
        return Source(file.inputStream(), 0, size.toInt())
    }

    // Only the embedded asset and the journal's confirmed bundle are valid bases.
    // The patch and the source are both checked before entering the decoder.
    fun apply(
        root: File,
        good: JSONObject?,
        plan: JSONObject,
        embedded: () -> Source,
        decode: (String) -> ByteArray,
    ): String {
        val size = plan.getInt("size")
        val sequence = plan.getLong("sequence")
        require(size in 128..maxBundle && sequence > (good?.getLong("sequence") ?: 0))
        val base = if (plan.has("from")) {
            require(good != null && good.getLong("sequence") == plan.getLong("from") &&
                good.getString("bundleHash") == plan.getString("base"))
            confirmed(root, good)
        } else embedded()
        base.use {
            require(base.digest() == plan.getString("base"))
            return restore(base, root, sequence, size, plan, decode)
        }
    }

    private fun restore(
        base: Source,
        root: File,
        sequence: Long,
        size: Int,
        plan: JSONObject,
        decode: (String) -> ByteArray,
    ): String {
        val target = File(root, "versions/$sequence/CodePush/index.android.bundle")
        val expected = plan.getString("target")
        if (plan.getString("base") == expected) {
            require(size == base.size)
            return commit(target, size, expected, base, null)
        }

        val encoded = plan.getString("data")
        require(encoded.length <= 4 * ((maxPatch + 2) / 3))
        val bytes = decode(encoded)
        require(bytes.size in 28..maxPatch && bytes.size < size)
        require(Assembly.digest(ByteBuffer.wrap(bytes)) == plan.getString("hash"))
        require(String(bytes, 0, 16, Charsets.US_ASCII) == format)
        require(ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).getLong(16) == size.toLong())

        val compressed = ByteArrayInputStream(bytes, 24, bytes.size - 24)
        // The compressed input already lives in memory. Decode directly into the output block.
        DataInputStream(BZip2CompressorInputStream(compressed)).use { input ->
            return commit(target, size, expected, base, Reader(base, input, compressed))
        }
    }

    // Hash while streaming. Rename only after the checksum and end of stream agree.
    private fun commit(target: File, size: Int, expected: String, base: Source, reader: Reader?): String {
        target.parentFile!!.mkdirs()
        val tmp = File.createTempFile("update", null, target.parentFile)
        val digest = MessageDigest.getInstance("SHA-256")
        try {
            val block = ByteArray(65536)
            var remaining = size
            tmp.outputStream().use { out ->
                while (remaining > 0) {
                    val count = minOf(remaining, block.size)
                    if (reader == null) base.read(size - remaining, block, count) else reader.fill(block, count, remaining)
                    digest.update(block, 0, count)
                    out.write(block, 0, count)
                    remaining -= count
                }
            }
            val actual = digest.hex()
            check(reader == null || reader.finished())
            check(actual == expected && tmp.renameTo(target))
            return actual
        } finally {
            tmp.delete()
        }
    }

    // Match server/src/device/delivery.ts only on a block fallback. Cache
    // verified matches, so the existing join and retry paths remain unchanged.
    private val gear by lazy {
        val sha = MessageDigest.getInstance("SHA-256")
        IntArray(256) { ByteBuffer.wrap(sha.digest(it.toString().toByteArray())).int }
    }

    fun reuse(root: File, good: JSONObject?, ids: Set<String>, embedded: () -> Source): List<String> {
        require(ids.size in 1..2048)
        val source = if (good != null) confirmed(root, good) else embedded()
        return source.use { recover(root, ids, it) }
    }

    private fun recover(root: File, ids: Set<String>, input: Source): List<String> {
        val hits = mutableSetOf<String>()
        val table = gear
        val block = ByteArray(maxBlock)
        val buffer = ByteArray(65536)
        var state = 0
        var n = 0
        var position = 0
        while (position < input.size) {
            val count = minOf(buffer.size, input.size - position)
            input.read(position, buffer, count)
            for (i in 0 until count) {
                val byte = buffer[i]
                block[n++] = byte
                position++
                state = (state shl 1) + table[byte.toInt() and 255]
                if (n < maxBlock && (n < 16384 || (state and 32767) != 0) && position < input.size) continue
                val hash = Assembly.digest(ByteBuffer.wrap(block, 0, n))
                if (hash in ids && hits.add(hash)) {
                    save(File(root, "cache/$hash"), block.copyOf(n))
                    if (hits.size == ids.size) return hits.toList()
                }
                state = 0
                n = 0
            }
        }
        return hits.toList()
    }

    private class Reader(
        private val base: Source,
        private val input: DataInputStream,
        private val compressed: ByteArrayInputStream,
    ) {
        private var add = 0
        private var extra = 0
        private var seek = 0
        private var controls = 0
        private var position = 0

        // Small jumps tend to revisit nearby parts of the old bundle.
        // Four 32 KiB windows avoid both a full memory map and a read per jump.
        private val pageSize = 32768
        private val pages = Array(4) { ByteArray(pageSize) }
        private val loaded = IntArray(pages.size) { -1 }

        // Little-endian sign-magnitude integers, limited before doing arithmetic.
        private fun number(): Int {
            val n = java.lang.Long.reverseBytes(input.readLong())
            val value = n and Long.MAX_VALUE
            require(value <= maxBundle)
            return if (n < 0) -value.toInt() else value.toInt()
        }

        fun fill(out: ByteArray, size: Int, remaining: Int) {
            var offset = 0
            while (offset < size) {
                if (add == 0 && extra == 0) {
                    // A seek-only record is legal. Bound it even without output progress.
                    require(++controls <= 65536)
                    position += seek
                    require(position in 0..base.size)
                    add = number()
                    extra = number()
                    seek = number()
                    require(add in 0..(base.size - position) && extra >= 0 && add + extra <= remaining - offset)
                    if (add == 0 && extra == 0) continue
                }

                if (add > 0) {
                    val slot = (position / pageSize) % pages.size
                    val page = pages[slot]
                    val start = position - position % pageSize
                    if (loaded[slot] != start) {
                        base.read(start, page, minOf(pageSize, base.size - start))
                        loaded[slot] = start
                    }
                    val index = position - start
                    val count = minOf(size - offset, add, pageSize - index)
                    input.readFully(out, offset, count)
                    for (i in 0 until count) {
                        out[offset + i] = (out[offset + i] + page[index + i]).toByte()
                    }
                    add -= count
                    position += count
                    offset += count
                } else {
                    val count = minOf(size - offset, extra)
                    input.readFully(out, offset, count)
                    extra -= count
                    offset += count
                }
            }
        }

        fun finished() = add == 0 && extra == 0 && input.read() == -1 && compressed.available() == 0
    }
}
