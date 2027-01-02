package `fun`.upup.musicfree.hotUpdate

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.Locale

/**
 * JS bundle 增量更新的本地存储与校验。
 *
 * 宿主启动时调用 [activeBundleFile] 决定 React Native 加载哪份 bundle；
 * 仅当 active/meta.json 记录的 SHA256 与 bundle.jsbundle 实际内容一致时才启用补丁，
 * 任何损坏都会静默回退 APK 内置 bundle，避免变砖。
 */
object HotUpdateStorage {
    /** 宿主能力版本：新增原生模块时必须递增，旧宿主不接收要求更高版本的补丁 */
    const val HOST_VERSION = "host-1"

    private const val BUNDLE_NAME = "bundle.jsbundle"
    private const val META_NAME = "meta.json"
    private const val MAX_BUNDLE_BYTES = 40L * 1024 * 1024

    private fun root(context: Context) = File(context.filesDir, "hotupdate")
    private fun activeDir(context: Context) = File(root(context), "active")
    private fun pendingDir(context: Context) = File(root(context), "pending")
    private fun backupDir(context: Context) = File(root(context), "backup")

    /**
     * 启动时读取已激活补丁；校验失败或不存在返回 null（使用 APK 内置 bundle）。
     * 这里不做耗时 IO 之外的任何事情，且绝不抛异常阻断应用启动。
     */
    @JvmStatic
    fun activeBundleFile(context: Context): File? = try {
        val bundle = File(activeDir(context), BUNDLE_NAME)
        val meta = File(activeDir(context), META_NAME)
        if (!bundle.isFile || !meta.isFile) {
            if (activeDir(context).exists()) activeDir(context).deleteRecursively()
            null
        } else {
            val expected = JSONObject(meta.readText(Charsets.UTF_8)).optString("sha256")
            val actual = sha256(bundle)
            if (expected.isNotEmpty() && actual.equals(expected, ignoreCase = true) && bundle.length() > 0) {
                bundle
            } else {
                activeDir(context).deleteRecursively()
                null
            }
        }
    } catch (_: Throwable) {
        runCatching { activeDir(context).deleteRecursively() }
        null
    }

    /** 供面板展示的当前状态 JSON */
    @JvmStatic
    fun statusJson(context: Context): String {
        val active = activeDir(context)
        var version: String? = null
        var sha256: String? = null
        if (active.isDirectory) {
            runCatching {
                val meta = JSONObject(File(active, META_NAME).readText(Charsets.UTF_8))
                version = meta.optString("version").ifEmpty { null }
                sha256 = meta.optString("sha256").ifEmpty { null }
            }
        }
        return JSONObject().apply {
            put("hostVersion", HOST_VERSION)
            // Android 的 JSONObject.put 遇到 null 会删掉键，必须用 JSONObject.NULL 才能输出显式 null
            put("activeVersion", version ?: JSONObject.NULL)
            put("activeSha256", sha256 ?: JSONObject.NULL)
            put("usingPatch", version != null && activeBundleFile(context) != null)
        }.toString()
    }

    /**
     * 校验并安装一份本地 bundle：完成后原子替换 active 目录。
     * @throws IllegalArgumentException 参数 / 版本 / 校验和不合法（调用方映射为 E_HU_*）
     * @throws java.io.IOException 读写失败
     */
    @JvmStatic
    fun install(
        context: Context,
        sourcePath: String,
        expectedSha256: String,
        version: String,
        minHostVersion: String,
    ): String {
        if (!HEX64.matches(expectedSha256)) {
            throw IllegalArgumentException("E_HU_SHA256_FORMAT")
        }
        if (version.isEmpty() || version.length > 64 || version.any { it == '/' || it == '\\' || it == '\n' }) {
            throw IllegalArgumentException("E_HU_VERSION")
        }
        val required = parseHostOrder(minHostVersion)
            ?: throw IllegalArgumentException("E_HU_HOST_VERSION")
        if (required > parseHostOrder(HOST_VERSION)!!) {
            throw IllegalArgumentException("E_HU_HOST_VERSION")
        }
        val source = File(sourcePath)
        if (!source.isFile) {
            throw IllegalArgumentException("E_HU_SOURCE")
        }

        val pending = pendingDir(context)
        val active = activeDir(context)
        val backup = backupDir(context)
        cleanup(pending, backup)
        pending.mkdirs()

        try {
            val dest = File(pending, BUNDLE_NAME)
            val actual = copyAndHash(source, dest)
            if (!actual.equals(expectedSha256, ignoreCase = true)) {
                throw IllegalArgumentException("E_HU_SHA256")
            }
            JSONObject().apply {
                put("version", version)
                put("sha256", actual.lowercase(Locale.ROOT))
                put("hostVersion", HOST_VERSION)
                put("installedAt", System.currentTimeMillis())
            }.let { File(pending, META_NAME).writeText(it.toString(), Charsets.UTF_8) }

            // active → backup，pending → active；任一步失败则回滚，保证启动永远有可用 bundle
            var movedBackup = false
            if (active.exists()) {
                movedBackup = active.renameTo(backup)
                if (!movedBackup) throw java.io.IOException("E_HU_SWAP")
            }
            if (!pending.renameTo(active)) {
                if (movedBackup) backup.renameTo(active)
                throw java.io.IOException("E_HU_SWAP")
            }
            if (movedBackup) backup.deleteRecursively()
            return statusJson(context)
        } catch (t: Throwable) {
            cleanup(pending)
            throw t
        }
    }

    /** 回滚到 APK 内置 bundle */
    @JvmStatic
    fun rollback(context: Context): String {
        runCatching { activeDir(context).deleteRecursively() }
        cleanup(pendingDir(context), backupDir(context))
        return statusJson(context)
    }

    private fun cleanup(vararg dirs: File) {
        dirs.forEach { runCatching { if (it.exists()) it.deleteRecursively() } }
    }

    private fun copyAndHash(source: File, dest: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(64 * 1024)
        var total = 0L
        FileInputStream(source).use { input ->
            FileOutputStream(dest).use { output ->
                while (true) {
                    val n = input.read(buffer)
                    if (n <= 0) break
                    total += n
                    if (total > MAX_BUNDLE_BYTES) {
                        throw IllegalArgumentException("E_HU_TOO_LARGE")
                    }
                    digest.update(buffer, 0, n)
                    output.write(buffer, 0, n)
                }
            }
        }
        if (total <= 0L) throw IllegalArgumentException("E_HU_EMPTY")
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    private fun sha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(64 * 1024)
        FileInputStream(file).use { input ->
            while (true) {
                val n = input.read(buffer)
                if (n <= 0) break
                digest.update(buffer, 0, n)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    /** host-1 → 1；解析不了返回 null */
    private fun parseHostOrder(value: String): Int? {
        if (!HOST_ORDER.matches(value.trim())) return null
        return value.trim().substringAfter('-').toIntOrNull()
    }

    private val HEX64 = Regex("^[0-9a-fA-F]{64}$")
    private val HOST_ORDER = Regex("^host-[0-9]+$")
}
