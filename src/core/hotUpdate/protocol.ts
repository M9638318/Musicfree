/** 增量更新的线协议：线上清单 + 补丁包内清单 + 原生状态 */
import { isNonEmptyString } from '@/utils/guards';

/** 补丁 zip 内的两个条目名 */
export const PATCH_MANIFEST_ENTRY = 'manifest.json';
export const PATCH_BUNDLE_ENTRY = 'bundle.jsbundle';

/** 解压 bundle / 下载补丁包的大小上限（字节） */
export const MAX_BUNDLE_BYTES = 40 * 1024 * 1024;
export const MAX_PATCH_BYTES = 45 * 1024 * 1024;

/** 补丁包 manifest.json：校验 bundle 与宿主版本 */
export interface PatchManifest {
    /** 补丁版本，如 js-1.0.8.1 */
    version: string;
    /** 最低宿主能力版本，如 host-1 */
    minHostVersion: string;
    /** bundle.jsbundle 的 SHA256（64 位十六进制） */
    sha256: string;
    notes?: string;
}

/**
 * 线上 hot-update.json：指向一个 .mfpatch 压缩包
 * 注意：这里的 `sha256` 是 `.mfpatch` 整包的 SHA256（与包内 manifest.json 的 bundle 哈希不同）
 */
export interface UpdateManifest extends PatchManifest {
    /** .mfpatch 的首选 HTTPS 下载地址 */
    url: string;
    /**
     * 备用下载地址（镜像）。主地址失败时依次尝试，内容必须与 sha256 一致。
     * 旧版客户端会忽略该字段，只使用 url。
     */
    urls?: string[];
}

/** 原生模块返回的当前补丁状态 */
export interface HotUpdateStatus {
    hostVersion: string;
    activeVersion: string | null;
    activeSha256: string | null;
    usingPatch: boolean;
}

const HEX64 = /^[0-9a-fA-F]{64}$/;
const HOST_ORDER = /^host-[0-9]+$/;

/** host-1 → 1；非法返回 null */
export function parseHostOrder(value: string): number | null {
    const trimmed = value.trim();
    if (!HOST_ORDER.test(trimmed)) {
        return null;
    }
    const n = Number(trimmed.slice(5));
    return Number.isSafeInteger(n) ? n : null;
}

/** 当前宿主是否满足补丁的最低能力版本要求 */
export function isHostCompatible(
    minHostVersion: string,
    hostVersion: string,
): boolean {
    const required = parseHostOrder(minHostVersion);
    const current = parseHostOrder(hostVersion);
    return required != null && current != null && required <= current;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value != null && !Array.isArray(value);
}

export function isPatchManifest(value: unknown): value is PatchManifest {
    return (
        isRecord(value) &&
        isNonEmptyString(value.version) &&
        value.version.length <= 64 &&
        isNonEmptyString(value.minHostVersion) &&
        parseHostOrder(value.minHostVersion) != null &&
        typeof value.sha256 === 'string' &&
        HEX64.test(value.sha256) &&
        (value.notes === undefined || typeof value.notes === 'string')
    );
}

function isHttpsUrl(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        value.startsWith('https://') &&
        value.length <= 2048
    );
}

export function isUpdateManifest(value: unknown): value is UpdateManifest {
    if (!isRecord(value) || !isPatchManifest(value)) {
        return false;
    }
    if (!isHttpsUrl(value.url)) {
        return false;
    }
    if (value.urls === undefined) {
        return true;
    }
    return (
        Array.isArray(value.urls) &&
        value.urls.length <= 4 &&
        value.urls.every(isHttpsUrl)
    );
}

/** 比较两个补丁版本号（如 js-1.0.9.3）：a > b 返回正数，相等返回 0，a < b 返回负数 */
export function comparePatchVersion(a: string, b: string): number {
    const segments = (value: string): number[] =>
        (value.match(/\d+/g) ?? []).map(Number).filter(n => Number.isFinite(n));
    const left = segments(a);
    const right = segments(b);
    const length = Math.max(left.length, right.length);
    for (let i = 0; i < length; i++) {
        const x = left[i] ?? 0;
        const y = right[i] ?? 0;
        if (x !== y) {
            return x - y;
        }
    }
    return 0;
}

const BASE64_CHARS =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/* eslint-disable no-bitwise */
/** 字节数组转 Base64（纯 JS，兼容不提供 btoa 的 Hermes 环境） */
export function bytesToBase64(bytes: Uint8Array): string {
    const parts: string[] = [];
    let chunk = '';
    const at = (index: number) => BASE64_CHARS.charAt(index);
    for (let i = 0; i < bytes.length; i += 3) {
        const b0 = bytes[i] ?? 0;
        const hasB1 = i + 1 < bytes.length;
        const hasB2 = i + 2 < bytes.length;
        const b1 = hasB1 ? bytes[i + 1] ?? 0 : 0;
        const b2 = hasB2 ? bytes[i + 2] ?? 0 : 0;
        chunk +=
            at(b0 >> 2) +
            at(((b0 & 3) << 4) | (b1 >> 4)) +
            (hasB1 ? at(((b1 & 15) << 2) | (b2 >> 6)) : '=') +
            (hasB2 ? at(b2 & 63) : '=');
        if (chunk.length >= 16384) {
            parts.push(chunk);
            chunk = '';
        }
    }
    if (chunk) {
        parts.push(chunk);
    }
    return parts.join('');
}
/* eslint-enable no-bitwise */

/** 汇总清单里的全部下载地址：主地址优先，备用镜像去重后依次追加 */
export function manifestDownloadUrls(manifest: UpdateManifest): string[] {
    const out: string[] = [];
    const push = (url: string | undefined) => {
        if (url && !out.includes(url)) {
            out.push(url);
        }
    };
    push(manifest.url);
    if (manifest.urls) {
        manifest.urls.forEach(push);
    }
    return out;
}

export function isHotUpdateStatus(value: unknown): value is HotUpdateStatus {
    return (
        isRecord(value) &&
        isNonEmptyString(value.hostVersion) &&
        // 兼容旧宿主：Android JSONObject 会省略值为 null 的键，缺失按 null 处理
        (value.activeVersion == null ||
            isNonEmptyString(value.activeVersion)) &&
        (value.activeSha256 == null ||
            (typeof value.activeSha256 === 'string' &&
                HEX64.test(value.activeSha256))) &&
        typeof value.usingPatch === 'boolean'
    );
}
