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
} from '@dr.pogodin/react-native-fs';
import { atom, getDefaultStore } from 'jotai';

import { extractEntry, readEntryText } from '@/infra/archive';
import { pickFile as pickDocument } from '@/infra/documentPicker';
import { nativeHotUpdate } from '@/native/hotUpdate';

import {
    isHostCompatible,
    isHotUpdateStatus,
    isPatchManifest,
    isUpdateManifest,
    manifestDownloadUrls,
    MAX_BUNDLE_BYTES,
    MAX_PATCH_BYTES,
    PATCH_BUNDLE_ENTRY,
    PATCH_MANIFEST_ENTRY,
} from './protocol';

import type {
    HotUpdateStatus,
    PatchManifest,
    UpdateManifest,
} from './protocol';
import type { NativeHotUpdateBridge } from '@/native/hotUpdate';

export * from './protocol';

/**
 * 增量清单地址：仓库根目录，随 main 更新即可，不必等新 APK。
 * raw 与 jsDelivr 互为镜像，国内网络某一条不通时仍能检查更新。
 * HOT_UPDATE_MANIFEST_URL 保留为首选地址，兼容旧引用。
 */
export const HOT_UPDATE_MANIFEST_URL =
    'https://raw.githubusercontent.com/M9638318/Musicfree/main/hot-update.json';

export const HOT_UPDATE_MANIFEST_URLS = [
    HOT_UPDATE_MANIFEST_URL,
    'https://cdn.jsdelivr.net/gh/M9638318/Musicfree@main/hot-update.json',
];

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
    cachesDir: string;
}

async function defaultFetchJson(url: string): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
        }
        return await res.json();
    } finally {
        clearTimeout(timer);
    }
}

async function defaultDownload(from: string, to: string): Promise<number> {
    // 默认 5s 连接 / 15s 读超时对跨境链路过于苛刻，适当放宽以免正常下载被判成网络错误
    const { promise } = downloadFile({
        fromUrl: from,
        toFile: to,
        connectionTimeout: 20000,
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

    /** 检查线上是否有可安装的新补丁；已是当前补丁时返回 null */
    async checkOnline(): Promise<UpdateManifest | null> {
        if (!this.available) {
            throw new HotUpdateError('unsupported');
        }
        let raw: unknown = null;
        let lastError: unknown = null;
        for (const url of HOT_UPDATE_MANIFEST_URLS) {
            try {
                // 带时间戳绕过 CDN 缓存，清单更新后能立刻看到
                raw = await this.#deps.fetchJson(
                    `${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`,
                );
                lastError = null;
                break;
            } catch (e) {
                lastError = e;
            }
        }
        if (lastError) {
            throw this.wrap(lastError, 'network');
        }
        if (!isUpdateManifest(raw)) {
            throw new HotUpdateError('format');
        }
        const status = await this.refreshStatus();
        if (!isHostCompatible(raw.minHostVersion, status.hostVersion)) {
            throw new HotUpdateError('incompatible');
        }
        if (status.activeVersion === raw.version) {
            getDefaultStore().set(hotUpdateAvailableAtom, null);
            return null;
        }
        getDefaultStore().set(hotUpdateAvailableAtom, raw);
        return raw;
    }

    /**
     * 下载线上补丁并安装；成功返回最新状态。
     * 按清单给出的主地址与备用镜像依次尝试：下载失败或整包 SHA256 不符时换下一条线路，
     * 全部线路都失败才按网络错误上报；下载成功后的校验 / 安装错误原样抛出，不再误报成网络错误。
     */
    async downloadAndApply(manifest: UpdateManifest): Promise<HotUpdateStatus> {
        const status = await this.refreshStatus();
        if (!isHostCompatible(manifest.minHostVersion, status.hostVersion)) {
            throw new HotUpdateError('incompatible');
        }
        const urls = manifestDownloadUrls(manifest);
        let lastError: unknown = null;
        for (const [i, url] of urls.entries()) {
            const zipPath = `${
                this.#deps.cachesDir
            }/hotupdate-${Date.now()}-${i}.mfpatch`;
            let code: number;
            try {
                code = await this.#deps.download(url, zipPath);
            } catch (e) {
                lastError = e;
                await this.cleanup(zipPath);
                continue;
            }
            if (code < 200 || code >= 300) {
                lastError = new HotUpdateError('network', `HTTP ${code}`);
                await this.cleanup(zipPath);
                continue;
            }
            let actual: string | null = null;
            try {
                actual = await this.#deps.hash(zipPath, 'sha256');
            } catch {
                actual = null;
            }
            if (
                !actual ||
                actual.toLowerCase() !== manifest.sha256.toLowerCase()
            ) {
                // 拿到的是错误页或镜像内容不一致，换下一条线路再试
                lastError = new HotUpdateError('sha256');
                await this.cleanup(zipPath);
                continue;
            }
            return await this.applyPatchFile(zipPath);
        }
        throw this.wrap(lastError, 'network');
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
