/**
 * JS bundle 增量更新协调器（Android）：
 * 线上拉取 hot-update.json → 下载 .mfpatch（zip）→ 校验包 SHA256 → 读包内 manifest.json
 * → 解压 bundle.jsbundle → 原生校验 bundle SHA256 与宿主版本后原子切换；重启生效。
 * 本地导入走同一条校验链路，不额外信任用户选择的文件。
 */
import {
    CachesDirectoryPath,
    downloadFile,
    hash,
    mkdir,
    unlink,
    writeFile,
} from '@dr.pogodin/react-native-fs';
import { atom, getDefaultStore } from 'jotai';

import { extractEntry, readEntryText } from '@/infra/archive';
import { pickFile as pickDocument } from '@/infra/documentPicker';
import { nativeHotUpdate } from '@/native/hotUpdate';

import {
    HOT_UPDATE_MANIFEST_URL,
    HOT_UPDATE_MIRRORS,
    mirrorDownloadUrls,
} from './mirrors';
import {
    bytesToBase64,
    comparePatchVersion,
    isHostCompatible,
    isHotUpdateStatus,
    isPatchManifest,
    isUpdateManifest,
    MAX_BUNDLE_BYTES,
    MAX_PATCH_BYTES,
    PATCH_BUNDLE_ENTRY,
    PATCH_MANIFEST_ENTRY,
} from './protocol';

import type { UpdateMirror } from './mirrors';
import type {
    HotUpdateStatus,
    PatchManifest,
    UpdateManifest,
} from './protocol';
import type { NativeHotUpdateBridge } from '@/native/hotUpdate';

export * from './protocol';
export * from './mirrors';

export type HotUpdateErrorCode =
    | 'unsupported'
    | 'network'
    | 'format'
    | 'incompatible'
    | 'sha256'
    | 'install'
    | 'canceled';

export class HotUpdateError extends Error {
    constructor(readonly code: HotUpdateErrorCode, message?: string) {
        super(message ?? code);
        this.name = 'HotUpdateError';
    }
}

const defaultStatus: HotUpdateStatus = {
    hostVersion: 'host-0',
    activeVersion: null,
    activeSha256: null,
    usingPatch: false,
};

export const hotUpdateStatusAtom = atom<HotUpdateStatus>(defaultStatus);
export const hotUpdateAvailableAtom = atom<UpdateManifest | null>(null);
export const hotUpdateBusyAtom = atom(false);
export const hotUpdateErrorAtom = atom<HotUpdateErrorCode | null>(null);

export interface HotUpdateDeps {
    native: NativeHotUpdateBridge;
    readEntryText: typeof readEntryText;
    extractEntry: typeof extractEntry;
    pickDocument: typeof pickDocument;
    download: (from: string, to: string) => Promise<number>;
    hash: (path: string, algorithm: string) => Promise<string>;
    mkdir: (path: string) => Promise<void>;
    unlink: (path: string) => Promise<void>;
    fetchJson: (url: string) => Promise<unknown>;
    /** 兜底下载：与清单请求共用 RN fetch 网络栈，返回二进制响应体 */
    fetchBinary: (url: string) => Promise<ArrayBuffer>;
    writeFile: (
        path: string,
        contents: string,
        encoding: 'base64',
    ) => Promise<void>;
    cachesDir: string;
}

function normalizeFetchError(e: unknown): Error {
    if (e instanceof Error && e.name === 'AbortError') {
        return new Error('timeout');
    }
    return e instanceof Error ? e : new Error(String(e));
}

async function defaultFetchJson(url: string): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
        // 不带随机查询参数（部分网络会拦截），改用 no-cache 请求头取最新清单
        const res = await fetch(url, {
            signal: controller.signal,
            headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' },
        });
        if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
        }
        return await res.json();
    } catch (e) {
        throw normalizeFetchError(e);
    } finally {
        clearTimeout(timer);
    }
}

async function defaultFetchBinary(url: string): Promise<ArrayBuffer> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
        const res = await fetch(url, {
            signal: controller.signal,
            headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' },
        });
        if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
        }
        const buffer = await res.arrayBuffer();
        if (buffer.byteLength > MAX_PATCH_BYTES) {
            throw new HotUpdateError('format', 'patch too large');
        }
        return buffer;
    } catch (e) {
        throw normalizeFetchError(e);
    } finally {
        clearTimeout(timer);
    }
}

async function defaultDownload(from: string, to: string): Promise<number> {
    // 默认 5s 连接 / 15s 读超时对跨境链路过于苛刻，适当放宽以免正常下载被判成网络错误
    const { promise } = downloadFile({
        fromUrl: from,
        toFile: to,
        connectionTimeout: 8000,
        readTimeout: 60000,
    });
    const result = await promise;
    if (result.bytesWritten > MAX_PATCH_BYTES) {
        throw new HotUpdateError('format', 'patch too large');
    }
    return result.statusCode;
}

const defaultDeps: HotUpdateDeps = {
    native: nativeHotUpdate,
    readEntryText,
    extractEntry,
    pickDocument,
    download: defaultDownload,
    hash,
    mkdir,
    unlink,
    fetchJson: defaultFetchJson,
    fetchBinary: defaultFetchBinary,
    writeFile: (path, contents, encoding) =>
        writeFile(path, contents, encoding),
    cachesDir: CachesDirectoryPath,
};

/** 把 expo-document-picker 的 file:// URI 转为原生可读的绝对路径 */
export function stripFileUri(uri: string): string {
    return uri.startsWith('file://') ? decodeURIComponent(uri.slice(7)) : uri;
}

function parseStatus(raw: string): HotUpdateStatus {
    const parsed: unknown = JSON.parse(raw);
    if (!isHotUpdateStatus(parsed)) {
        throw new HotUpdateError('format', 'invalid status payload');
    }
    // 旧宿主可能省略值为 null 的键，这里统一补成显式 null
    return {
        hostVersion: parsed.hostVersion,
        activeVersion: parsed.activeVersion ?? null,
        activeSha256: parsed.activeSha256 ?? null,
        usingPatch: parsed.usingPatch,
    };
}

export class HotUpdate {
    readonly #deps: HotUpdateDeps;
    #busy = false;
    /** 最近一次检查更新成功的线路名，下载补丁时优先走同一线路 */
    #preferredMirror: string | null = null;

    constructor(deps?: Partial<HotUpdateDeps>) {
        this.#deps = { ...defaultDeps, ...deps };
    }

    get available(): boolean {
        return this.#deps.native.available;
    }

    /** 读取原生当前补丁状态；不兼容平台返回默认状态 */
    async refreshStatus(): Promise<HotUpdateStatus> {
        if (!this.available) {
            return defaultStatus;
        }
        try {
            const status = parseStatus(await this.#deps.native.getStatus());
            getDefaultStore().set(hotUpdateStatusAtom, status);
            return status;
        } catch (e) {
            throw this.wrap(e, 'install');
        }
    }

    /**
     * 检查线上是否有可安装的新补丁；已是当前补丁时返回 null。
     * 所有镜像并发请求，等全部返回或超时后取版本最高的有效清单：
     * 国内网络常常只有个别镜像可达，CDN 缓存也可能让某些镜像暂时落后。
     */
    async checkOnline(): Promise<UpdateManifest | null> {
        if (!this.available) {
            throw new HotUpdateError('unsupported');
        }
        const settled = await Promise.allSettled(
            HOT_UPDATE_MIRRORS.map(async mirror => {
                const url = mirror.mapUrl(HOT_UPDATE_MANIFEST_URL);
                if (!url) {
                    throw new Error('mirror unsupported');
                }
                const raw = await this.#deps.fetchJson(url);
                if (!isUpdateManifest(raw)) {
                    throw new HotUpdateError('format');
                }
                return { mirror, manifest: raw };
            }),
        );
        let best: { mirror: UpdateMirror; manifest: UpdateManifest } | null =
            null;
        let firstError: unknown = null;
        for (const item of settled) {
            if (item.status === 'rejected') {
                if (firstError == null) {
                    firstError = item.reason;
                }
                continue;
            }
            if (
                !best ||
                comparePatchVersion(
                    item.value.manifest.version,
                    best.manifest.version,
                ) > 0
            ) {
                best = item.value;
            }
        }
        if (!best) {
            throw this.wrap(firstError, 'network');
        }
        this.#preferredMirror = best.mirror.name;
        const raw = best.manifest;
        const status = await this.refreshStatus();
        if (!isHostCompatible(raw.minHostVersion, status.hostVersion)) {
            throw new HotUpdateError('incompatible');
        }
        // 只提示严格更新的版本：镜像可能返回旧缓存，或本机已装了更新的补丁，
        // 不能让用户「降级」回旧补丁，也不应把旧清单当成新更新反复提示。
        if (
            status.activeVersion &&
            comparePatchVersion(raw.version, status.activeVersion) <= 0
        ) {
            getDefaultStore().set(hotUpdateAvailableAtom, null);
            return null;
        }
        getDefaultStore().set(hotUpdateAvailableAtom, raw);
        return raw;
    }

    /**
     * 下载线上补丁并安装；成功返回最新状态。
     * 按「检查更新成功的线路优先 + 清单地址 + 其它镜像」依次尝试：下载失败或整包 SHA256 不符时换下一条线路；
     * 如果系统下载器全部失败，再用 RN fetch（与检查更新同一网络栈）拉一次作兜底。
     * 全部线路都失败才按网络错误上报；下载成功后的校验 / 安装错误原样抛出，不再误报成网络错误。
     */
    async downloadAndApply(manifest: UpdateManifest): Promise<HotUpdateStatus> {
        const status = await this.refreshStatus();
        if (!isHostCompatible(manifest.minHostVersion, status.hostVersion)) {
            throw new HotUpdateError('incompatible');
        }
        const urls = mirrorDownloadUrls(manifest, this.#preferredMirror);
        let networkError: unknown = null;
        let shaMismatch = false;

        // 第一轮：系统下载器（react-native-fs），每个镜像各试一次
        for (const [i, url] of urls.entries()) {
            const zipPath = `${
                this.#deps.cachesDir
            }/hotupdate-${Date.now()}-${i}.mfpatch`;
            let code: number;
            try {
                code = await this.#deps.download(url, zipPath);
            } catch (e) {
                networkError = e;
                await this.cleanup(zipPath);
                continue;
            }
            if (code < 200 || code >= 300) {
                networkError = new HotUpdateError('network', `HTTP ${code}`);
                await this.cleanup(zipPath);
                continue;
            }
            const verdict = await this.zipHashVerdict(zipPath, manifest.sha256);
            if (verdict === 'ok') {
                return await this.applyPatchFile(zipPath);
            }
            if (verdict === 'mismatch') {
                shaMismatch = true;
            } else {
                networkError = new HotUpdateError('network', 'read failed');
            }
            await this.cleanup(zipPath);
        }

        // 第二轮兜底：用 RN fetch 下载（某些网络/系统下载器被拦截时 fetch 仍可用）
        for (const [i, url] of urls.entries()) {
            const zipPath = `${
                this.#deps.cachesDir
            }/hotupdate-fetch-${Date.now()}-${i}.mfpatch`;
            try {
                const buffer = await this.#deps.fetchBinary(url);
                const base64 = bytesToBase64(new Uint8Array(buffer));
                await this.#deps.writeFile(zipPath, base64, 'base64');
            } catch (e) {
                networkError = e;
                await this.cleanup(zipPath);
                continue;
            }
            const verdict = await this.zipHashVerdict(zipPath, manifest.sha256);
            if (verdict === 'ok') {
                return await this.applyPatchFile(zipPath);
            }
            if (verdict === 'mismatch') {
                shaMismatch = true;
            } else {
                networkError = new HotUpdateError('network', 'read failed');
            }
            await this.cleanup(zipPath);
        }

        if (networkError) {
            throw this.wrap(networkError, 'network');
        }
        if (shaMismatch) {
            throw new HotUpdateError('sha256');
        }
        throw new HotUpdateError('network', 'no download url');
    }

    /** 校验下载到本地的整包 SHA256：ok 通过、mismatch 内容不符、error 无法读取 */
    async zipHashVerdict(
        zipPath: string,
        expectedSha256: string,
    ): Promise<'ok' | 'mismatch' | 'error'> {
        try {
            const actual = await this.#deps.hash(zipPath, 'sha256');
            if (!actual) {
                return 'mismatch';
            }
            return actual.toLowerCase() === expectedSha256.toLowerCase()
                ? 'ok'
                : 'mismatch';
        } catch {
            return 'error';
        }
    }

    /** 从系统文件选择器导入本地 .mfpatch 补丁包 */
    async applyLocalFile(): Promise<HotUpdateStatus | undefined> {
        if (!this.available) {
            throw new HotUpdateError('unsupported');
        }
        const picked = await this.#deps.pickDocument({ types: ['*/*'] });
        if (!picked) {
            return undefined;
        }
        if (!/\.(mfpatch|zip)$/i.test(picked.name)) {
            throw new HotUpdateError('format');
        }
        return this.applyPatchFile(stripFileUri(picked.uri));
    }

    /**
     * 校验并安装一份本地 .mfpatch zip。
     * expectedZipSha256 由线上清单提供时先校验整包哈希；包内 manifest 再校验 bundle 哈希。
     */
    async applyPatchFile(
        zipPath: string,
        expectedZipSha256?: string,
    ): Promise<HotUpdateStatus> {
        return this.runBusy(async () => {
            const status = await this.refreshStatus();
            if (expectedZipSha256) {
                let actual: string | null = null;
                try {
                    actual = await this.#deps.hash(zipPath, 'sha256');
                } catch {
                    actual = null;
                }
                if (
                    !actual ||
                    actual.toLowerCase() !== expectedZipSha256.toLowerCase()
                ) {
                    throw new HotUpdateError('sha256');
                }
            }
            let manifest: PatchManifest;
            try {
                const text = await this.#deps.readEntryText(
                    zipPath,
                    PATCH_MANIFEST_ENTRY,
                    8192,
                );
                const parsed: unknown = JSON.parse(text);
                if (!isPatchManifest(parsed)) {
                    throw new HotUpdateError('format');
                }
                manifest = parsed;
            } catch (e) {
                throw this.wrap(e, 'format');
            }
            if (
                !isHostCompatible(manifest.minHostVersion, status.hostVersion)
            ) {
                throw new HotUpdateError('incompatible');
            }
            const tempDir = `${this.#deps.cachesDir}/hotupdate-extract`;
            try {
                await this.#deps.mkdir(tempDir);
            } catch {
                // 目录已存在
            }
            let extractedPath: string;
            try {
                const extracted = await this.#deps.extractEntry(
                    zipPath,
                    PATCH_BUNDLE_ENTRY,
                    tempDir,
                    MAX_BUNDLE_BYTES,
                );
                extractedPath = extracted.path;
            } catch (e) {
                throw this.wrap(e, 'format');
            }
            try {
                const next = parseStatus(
                    await this.#deps.native.install(
                        extractedPath,
                        manifest.sha256,
                        manifest.version,
                        manifest.minHostVersion,
                    ),
                );
                getDefaultStore().set(hotUpdateStatusAtom, next);
                getDefaultStore().set(hotUpdateAvailableAtom, null);
                return next;
            } catch (e) {
                const message = e instanceof Error ? e.message : '';
                throw new HotUpdateError(
                    message.includes('SHA256') ? 'sha256' : 'install',
                    message,
                );
            } finally {
                await this.cleanup(zipPath);
                await this.cleanup(extractedPath);
            }
        });
    }

    /** 删除已激活补丁，回到 APK 内置 bundle */
    async rollback(): Promise<HotUpdateStatus> {
        return this.runBusy(async () => {
            try {
                const status = parseStatus(await this.#deps.native.rollback());
                getDefaultStore().set(hotUpdateStatusAtom, status);
                getDefaultStore().set(hotUpdateAvailableAtom, null);
                return status;
            } catch (e) {
                throw this.wrap(e, 'install');
            }
        });
    }

    /** 重启应用以加载新 bundle */
    restart(): void {
        if (this.available) {
            this.#deps.native.restart();
        }
    }

    async runBusy<T>(task: () => Promise<T>): Promise<T> {
        if (this.#busy) {
            throw new HotUpdateError('install', 'busy');
        }
        this.#busy = true;
        getDefaultStore().set(hotUpdateBusyAtom, true);
        getDefaultStore().set(hotUpdateErrorAtom, null);
        try {
            return await task();
        } catch (e) {
            const code = e instanceof HotUpdateError ? e.code : 'install';
            getDefaultStore().set(hotUpdateErrorAtom, code);
            throw e;
        } finally {
            this.#busy = false;
            getDefaultStore().set(hotUpdateBusyAtom, false);
        }
    }

    private async cleanup(path: string): Promise<void> {
        await this.#deps.unlink(path).catch(() => {});
    }

    private wrap(e: unknown, code: HotUpdateErrorCode): HotUpdateError {
        return e instanceof HotUpdateError
            ? e
            : new HotUpdateError(
                  code,
                  e instanceof Error ? e.message : undefined,
              );
    }
}

export const hotUpdate = new HotUpdate();
