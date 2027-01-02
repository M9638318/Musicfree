/** 增量更新核心链路：清单校验、在线检查、补丁包校验与安装、回滚 */
import { getDefaultStore } from 'jotai';

jest.mock('@dr.pogodin/react-native-fs', () => ({
    CachesDirectoryPath: '/cache',
    downloadFile: jest.fn(),
    hash: jest.fn(),
    mkdir: jest.fn(),
    unlink: jest.fn(),
}));
jest.mock('@/infra/archive', () => ({
    readEntryText: jest.fn(),
    extractEntry: jest.fn(),
    pickFile: jest.fn(),
}));
jest.mock('@/infra/documentPicker', () => ({ pickFile: jest.fn() }));
jest.mock('@/native/hotUpdate', () => ({
    nativeHotUpdate: { available: true },
}));

import {
    bytesToBase64,
    comparePatchVersion,
    HOT_UPDATE_MANIFEST_URLS,
    HotUpdate,
    HotUpdateError,
    hotUpdateAvailableAtom,
    hotUpdateStatusAtom,
    isHostCompatible,
    isPatchManifest,
    isUpdateManifest,
    manifestDownloadUrls,
    mirrorDownloadUrls,
    parseHostOrder,
    stripFileUri,
} from '.';

import type { HotUpdateDeps } from '.';
import type { NativeHotUpdateBridge } from '@/native/hotUpdate';

const BUNDLE_SHA = 'a'.repeat(64);
const ZIP_SHA = 'b'.repeat(64);
const INNER_MANIFEST = JSON.stringify({
    version: 'js-1.0.8.1',
    minHostVersion: 'host-1',
    sha256: BUNDLE_SHA,
    notes: 'test patch',
});
const ONLINE_MANIFEST = {
    version: 'js-1.0.8.1',
    minHostVersion: 'host-1',
    sha256: ZIP_SHA,
    url: 'https://example.com/patch.mfpatch',
    notes: 'test patch',
};
const ACTIVE_STATUS = JSON.stringify({
    hostVersion: 'host-1',
    activeVersion: null,
    activeSha256: null,
    usingPatch: false,
});

function makeDeps(overrides?: Partial<HotUpdateDeps>) {
    const native: NativeHotUpdateBridge = {
        available: true,
        getHostVersion: () => 'host-1',
        getStatus: jest.fn(async () => ACTIVE_STATUS),
        install: jest.fn(async () =>
            JSON.stringify({
                hostVersion: 'host-1',
                activeVersion: 'js-1.0.8.1',
                activeSha256: BUNDLE_SHA,
                usingPatch: true,
            }),
        ),
        rollback: jest.fn(async () => ACTIVE_STATUS),
        restart: jest.fn(),
    };
    const deps: HotUpdateDeps = {
        native,
        readEntryText: jest.fn(async () => INNER_MANIFEST),
        extractEntry: jest.fn(async () => ({
            path: '/cache/hotupdate-extract/abc',
            sha1: 'abc',
            size: 1024,
        })),
        pickDocument: jest.fn(async () => ({
            uri: 'file:///cache/patch.mfpatch',
            name: 'MusicFree-js-1.0.8.1.mfpatch',
        })),
        download: jest.fn(async () => 200),
        hash: jest.fn(async () => ZIP_SHA),
        mkdir: jest.fn(async () => {}),
        unlink: jest.fn(async () => {}),
        fetchJson: jest.fn(async () => ONLINE_MANIFEST),
        fetchBinary: jest.fn(async () => new ArrayBuffer(0)),
        writeFile: jest.fn(async () => {}),
        cachesDir: '/cache',
        ...overrides,
    };
    return deps;
}

beforeEach(() => {
    getDefaultStore().set(hotUpdateStatusAtom, {
        hostVersion: 'host-0',
        activeVersion: null,
        activeSha256: null,
        usingPatch: false,
    });
    getDefaultStore().set(hotUpdateAvailableAtom, null);
});

describe('协议校验', () => {
    it('宿主版本按 host-N 数字比较', () => {
        expect(parseHostOrder('host-1')).toBe(1);
        expect(parseHostOrder('host-abc')).toBeNull();
        expect(isHostCompatible('host-1', 'host-2')).toBe(true);
        expect(isHostCompatible('host-2', 'host-1')).toBe(false);
        expect(isHostCompatible('bad', 'host-1')).toBe(false);
    });

    it('清单字段不完整或地址非 HTTPS 时拒绝', () => {
        expect(isPatchManifest(JSON.parse(INNER_MANIFEST))).toBe(true);
        expect(isUpdateManifest(ONLINE_MANIFEST)).toBe(true);
        expect(isUpdateManifest({ ...ONLINE_MANIFEST, url: 'http://x' })).toBe(
            false,
        );
        expect(
            isPatchManifest({ ...JSON.parse(INNER_MANIFEST), sha256: 'x' }),
        ).toBe(false);
    });

    it('备用镜像地址只接受 HTTPS，并按主地址优先去重汇总', () => {
        const mirror = 'https://mirror.example.com/patch.mfpatch';
        const manifest = {
            ...ONLINE_MANIFEST,
            urls: [mirror, ONLINE_MANIFEST.url],
        };
        expect(isUpdateManifest(manifest)).toBe(true);
        expect(
            isUpdateManifest({ ...ONLINE_MANIFEST, urls: ['http://mirror/x'] }),
        ).toBe(false);
        expect(
            isUpdateManifest({ ...ONLINE_MANIFEST, urls: ['https://a', 'b'] }),
        ).toBe(false);
        expect(
            isUpdateManifest({
                ...ONLINE_MANIFEST,
                urls: Array.from(
                    { length: 5 },
                    (_, i) => `https://m${i}.example.com/p.mfpatch`,
                ),
            }),
        ).toBe(false);
        expect(manifestDownloadUrls(manifest)).toEqual([
            ONLINE_MANIFEST.url,
            mirror,
        ]);
        expect(manifestDownloadUrls(ONLINE_MANIFEST)).toEqual([
            ONLINE_MANIFEST.url,
        ]);
    });

    it('补丁版本按数字段比较，能识别升级与降级', () => {
        expect(comparePatchVersion('js-1.0.9.3', 'js-1.0.9.2')).toBeGreaterThan(
            0,
        );
        expect(comparePatchVersion('js-1.0.9.3', 'js-1.0.9.3')).toBe(0);
        expect(comparePatchVersion('js-1.0.9.3', 'js-1.0.10')).toBeLessThan(0);
        expect(
            comparePatchVersion('js-1.0.10.0', 'js-1.0.9.9'),
        ).toBeGreaterThan(0);
        expect(comparePatchVersion('js-1.0.9.3', 'js-1.0.9.3.1')).toBeLessThan(
            0,
        );
    });

    it('字节数组转 Base64 覆盖 1/2/3 字节对齐与空输入', () => {
        expect(bytesToBase64(new Uint8Array([]))).toBe('');
        expect(bytesToBase64(new Uint8Array([104, 105]))).toBe('aGk=');
        expect(bytesToBase64(new Uint8Array([104, 101, 108, 108, 111]))).toBe(
            'aGVsbG8=',
        );
        expect(bytesToBase64(new Uint8Array([0, 255, 128]))).toBe('AP+A');
    });

    it('剥离 file:// URI', () => {
        expect(stripFileUri('file:///cache/a%20b.mfpatch')).toBe(
            '/cache/a b.mfpatch',
        );
        expect(stripFileUri('/cache/a.mfpatch')).toBe('/cache/a.mfpatch');
    });
});

describe('在线检查', () => {
    it('发现新版写入 available atom；已是当前补丁返回 null', async () => {
        const hu = new HotUpdate(makeDeps());
        const found = await hu.checkOnline();
        expect(found?.version).toBe('js-1.0.8.1');
        expect(getDefaultStore().get(hotUpdateAvailableAtom)?.version).toBe(
            'js-1.0.8.1',
        );

        const deps = makeDeps({
            native: {
                ...makeDeps().native,
                getStatus: async () =>
                    JSON.stringify({
                        hostVersion: 'host-1',
                        activeVersion: 'js-1.0.8.1',
                        activeSha256: BUNDLE_SHA,
                        usingPatch: true,
                    }),
            },
        });
        const hu2 = new HotUpdate(deps);
        expect(await hu2.checkOnline()).toBeNull();
        expect(getDefaultStore().get(hotUpdateAvailableAtom)).toBeNull();
    });

    it('补丁要求更高宿主版本时报 incompatible', async () => {
        const hu = new HotUpdate(
            makeDeps({
                fetchJson: async () => ({
                    ...ONLINE_MANIFEST,
                    minHostVersion: 'host-2',
                }),
            }),
        );
        await expect(hu.checkOnline()).rejects.toMatchObject({
            code: 'incompatible',
        });
    });

    it('网络失败与非法清单分别报 network / format', async () => {
        const hu1 = new HotUpdate(
            makeDeps({
                fetchJson: async () => Promise.reject(new Error('offline')),
            }),
        );
        await expect(hu1.checkOnline()).rejects.toMatchObject({
            code: 'network',
        });
        const hu2 = new HotUpdate(
            makeDeps({ fetchJson: async () => ({ nope: 1 }) }),
        );
        await expect(hu2.checkOnline()).rejects.toMatchObject({
            code: 'format',
        });
    });

    it('清单请求并发覆盖全部镜像地址，且都不带查询参数', async () => {
        const seen: string[] = [];
        const hu = new HotUpdate(
            makeDeps({
                fetchJson: async url => {
                    seen.push(url);
                    return ONLINE_MANIFEST;
                },
            }),
        );
        const found = await hu.checkOnline();
        expect(found?.version).toBe('js-1.0.8.1');
        expect(seen.sort()).toEqual([...HOT_UPDATE_MANIFEST_URLS].sort());
        expect(seen.every(url => !url.includes('?'))).toBe(true);
    });

    it('部分镜像不可达或返回旧缓存时，取版本最高的有效清单并优先走该线路下载', async () => {
        const newest = { ...ONLINE_MANIFEST, version: 'js-1.0.9.9' };
        const hu = new HotUpdate(
            makeDeps({
                fetchJson: async url => {
                    if (url.startsWith('https://gh-proxy.com/')) {
                        return newest;
                    }
                    if (url.startsWith('https://raw.')) {
                        return ONLINE_MANIFEST;
                    }
                    throw new Error('timeout');
                },
            }),
        );
        const found = await hu.checkOnline();
        expect(found?.version).toBe('js-1.0.9.9');
        expect(getDefaultStore().get(hotUpdateAvailableAtom)?.version).toBe(
            'js-1.0.9.9',
        );
    });

    it('检查更新成功的镜像线路排到下载地址首位', async () => {
        const rawPatch =
            'https://raw.githubusercontent.com/M9638318/Musicfree/main/patches/MusicFree-js-1.0.9.9.mfpatch';
        const manifest = {
            ...ONLINE_MANIFEST,
            version: 'js-1.0.9.9',
            url: rawPatch,
            urls: [],
        };
        const calls: string[] = [];
        const deps = makeDeps({
            fetchJson: async url => {
                if (url.startsWith('https://gh-proxy.com/')) {
                    return manifest;
                }
                throw new Error('offline');
            },
            download: jest.fn(async (from: string) => {
                calls.push(from);
                return 200;
            }),
        });
        const hu = new HotUpdate(deps);
        const found = await hu.checkOnline();
        await hu.downloadAndApply(found ?? manifest);
        expect(calls[0]).toBe(`https://gh-proxy.com/${rawPatch}`);
    });

    it('mirrorDownloadUrls 为每条清单地址派生镜像，并去重', () => {
        const manifest = {
            ...ONLINE_MANIFEST,
            url: 'https://raw.githubusercontent.com/M9638318/Musicfree/main/patches/p.mfpatch',
            urls: [
                'https://github.com/M9638318/Musicfree/releases/download/js-patch-1/p.mfpatch',
            ],
        };
        const urls = mirrorDownloadUrls(manifest, 'gh-proxy');
        expect(urls[0]).toBe(
            'https://gh-proxy.com/https://raw.githubusercontent.com/M9638318/Musicfree/main/patches/p.mfpatch',
        );
        expect(urls).toContain(
            'https://gh-proxy.com/https://github.com/M9638318/Musicfree/releases/download/js-patch-1/p.mfpatch',
        );
        expect(urls).toContain(
            'https://cdn.jsdelivr.net/gh/M9638318/Musicfree@main/patches/p.mfpatch',
        );
        expect(new Set(urls).size).toBe(urls.length);
    });

    it('镜像返回旧清单或本机已装更新版本时返回 null，不提示降级', async () => {
        const deps = makeDeps({
            native: {
                ...makeDeps().native,
                getStatus: async () =>
                    JSON.stringify({
                        hostVersion: 'host-1',
                        activeVersion: 'js-1.0.10',
                        activeSha256: BUNDLE_SHA,
                        usingPatch: true,
                    }),
            },
        });
        const hu = new HotUpdate(deps);
        expect(await hu.checkOnline()).toBeNull();
        expect(getDefaultStore().get(hotUpdateAvailableAtom)).toBeNull();
    });
});

describe('原生状态读取', () => {
    it('旧宿主省略 null 字段时按 null 归一化，不误报格式错误', async () => {
        const deps = makeDeps({
            native: {
                ...makeDeps().native,
                getStatus: async () =>
                    JSON.stringify({
                        hostVersion: 'host-1',
                        usingPatch: false,
                    }),
            },
        });
        const status = await new HotUpdate(deps).refreshStatus();
        expect(status).toEqual({
            hostVersion: 'host-1',
            activeVersion: null,
            activeSha256: null,
            usingPatch: false,
        });
        expect(getDefaultStore().get(hotUpdateStatusAtom)).toEqual(status);
    });
});

describe('补丁安装与回滚', () => {
    it('在线下载后逐层校验并安装，成功更新状态且与清理临时文件', async () => {
        const deps = makeDeps();
        const hu = new HotUpdate(deps);
        const status = await hu.downloadAndApply(ONLINE_MANIFEST);
        expect(status.activeVersion).toBe('js-1.0.8.1');
        expect(deps.download).toHaveBeenCalledWith(
            ONLINE_MANIFEST.url,
            expect.stringContaining('.mfpatch'),
        );
        expect(deps.hash).toHaveBeenCalledWith(expect.any(String), 'sha256');
        expect(deps.native.install).toHaveBeenCalledWith(
            '/cache/hotupdate-extract/abc',
            BUNDLE_SHA,
            'js-1.0.8.1',
            'host-1',
        );
        expect(getDefaultStore().get(hotUpdateStatusAtom).usingPatch).toBe(
            true,
        );
        expect(deps.unlink).toHaveBeenCalledTimes(2);
    });

    it('整包 SHA256 不符时拒绝安装', async () => {
        const deps = makeDeps({ hash: async () => 'c'.repeat(64) });
        await expect(
            new HotUpdate(deps).applyPatchFile('/cache/x.mfpatch', ZIP_SHA),
        ).rejects.toMatchObject({ code: 'sha256' });
        expect(deps.native.install).not.toHaveBeenCalled();
    });

    it('主下载地址失败时自动回退备用地址并安装成功', async () => {
        const mirror = 'https://mirror.example.com/patch.mfpatch';
        const manifest = { ...ONLINE_MANIFEST, urls: [mirror] };
        const calls: string[] = [];
        const deps = makeDeps({
            download: jest.fn(async (from: string) => {
                calls.push(from);
                if (from === ONLINE_MANIFEST.url) {
                    throw new Error('timeout');
                }
                return 200;
            }),
        });
        const status = await new HotUpdate(deps).downloadAndApply(manifest);
        expect(status.activeVersion).toBe('js-1.0.8.1');
        expect(calls).toEqual([ONLINE_MANIFEST.url, mirror]);
        expect(deps.native.install).toHaveBeenCalledTimes(1);
    });

    it('主地址返回非 2xx 或内容 SHA256 不符时改用备用地址', async () => {
        const mirror = 'https://mirror.example.com/patch.mfpatch';
        const manifest = { ...ONLINE_MANIFEST, urls: [mirror] };
        const calls: string[] = [];
        const deps = makeDeps({
            download: jest.fn(async (from: string) => {
                calls.push(from);
                if (from === ONLINE_MANIFEST.url) {
                    return Promise.resolve(302);
                }
                return Promise.resolve(200);
            }),
        });
        await expect(
            new HotUpdate(deps).downloadAndApply(manifest),
        ).resolves.toMatchObject({ activeVersion: 'js-1.0.8.1' });
        expect(calls).toEqual([ONLINE_MANIFEST.url, mirror]);

        // 主地址 200 但 hash 不符（例如错误页），换镜像
        const calls2: string[] = [];
        let first = true;
        const deps2 = makeDeps({
            download: jest.fn(async (from: string) => {
                calls2.push(from);
                return 200;
            }),
            hash: jest.fn(async () => {
                if (first) {
                    first = false;
                    return 'c'.repeat(64);
                }
                return ZIP_SHA;
            }),
        });
        await expect(
            new HotUpdate(deps2).downloadAndApply(manifest),
        ).resolves.toMatchObject({ activeVersion: 'js-1.0.8.1' });
        expect(calls2).toEqual([ONLINE_MANIFEST.url, mirror]);
    });

    it('系统下载器全部失败时用 fetch 兜底下载并安装', async () => {
        const mirror = 'https://mirror.example.com/patch.mfpatch';
        const manifest = { ...ONLINE_MANIFEST, urls: [mirror] };
        const deps = makeDeps({
            download: jest.fn(async () => {
                throw new Error('timeout');
            }),
            fetchBinary: jest.fn(async () => new Uint8Array([104, 105]).buffer),
        });
        const status = await new HotUpdate(deps).downloadAndApply(manifest);
        expect(status.activeVersion).toBe('js-1.0.8.1');
        expect(deps.fetchBinary).toHaveBeenCalledTimes(1);
        expect(deps.writeFile).toHaveBeenCalledWith(
            expect.stringContaining('.mfpatch'),
            'aGk=',
            'base64',
        );
        expect(deps.native.install).toHaveBeenCalledTimes(1);
    });

    it('所有线路都下载失败报 network；全部校验不过报 sha256；安装失败不误报 network', async () => {
        const manifest = {
            ...ONLINE_MANIFEST,
            urls: ['https://mirror.example.com/patch.mfpatch'],
        };
        const offline = new HotUpdate(
            makeDeps({
                download: jest.fn(async () => {
                    throw new Error('timeout');
                }),
                fetchBinary: jest.fn(async () => {
                    throw new Error('timeout');
                }),
            }),
        );
        await expect(offline.downloadAndApply(manifest)).rejects.toMatchObject({
            code: 'network',
        });

        const badHash = new HotUpdate(
            makeDeps({ hash: jest.fn(async () => 'c'.repeat(64)) }),
        );
        await expect(badHash.downloadAndApply(manifest)).rejects.toMatchObject({
            code: 'sha256',
        });

        const installDeps = makeDeps();
        installDeps.native.install = jest.fn(async () => {
            throw new Error('disk full');
        });
        await expect(
            new HotUpdate(installDeps).downloadAndApply(manifest),
        ).rejects.toMatchObject({ code: 'install' });
    });

    it('包内 manifest 与宿主不兼容时拒绝安装', async () => {
        const deps = makeDeps({
            readEntryText: async () =>
                JSON.stringify({
                    version: 'js-9',
                    minHostVersion: 'host-9',
                    sha256: BUNDLE_SHA,
                }),
        });
        await expect(
            new HotUpdate(deps).applyPatchFile('/cache/x.mfpatch'),
        ).rejects.toMatchObject({ code: 'incompatible' });
    });

    it('原生 bundle 校验失败映射为 sha256 错误', async () => {
        const deps = makeDeps();
        deps.native.install = jest.fn(async () => {
            throw new Error('E_HU_SHA256');
        });
        await expect(
            new HotUpdate(deps).applyPatchFile('/cache/x.mfpatch'),
        ).rejects.toMatchObject({ code: 'sha256' });
    });

    it('本地导入：取消返回 undefined，非补丁后缀报 format', async () => {
        const hu = new HotUpdate(
            makeDeps({ pickDocument: async () => undefined }),
        );
        expect(await hu.applyLocalFile()).toBeUndefined();

        const hu2 = new HotUpdate(
            makeDeps({
                pickDocument: async () => ({
                    uri: 'file:///a.txt',
                    name: 'a.txt',
                }),
            }),
        );
        await expect(hu2.applyLocalFile()).rejects.toMatchObject({
            code: 'format',
        });
    });

    it('回滚恢复内置版本并更新 state', async () => {
        const deps = makeDeps();
        const status = await new HotUpdate(deps).rollback();
        expect(status.usingPatch).toBe(false);
        expect(deps.native.rollback).toHaveBeenCalledTimes(1);
        expect(getDefaultStore().get(hotUpdateStatusAtom).usingPatch).toBe(
            false,
        );
    });

    it('并发安装被拒绝', async () => {
        let release!: () => void;
        const gate = new Promise<void>(r => {
            release = r;
        });
        const deps = makeDeps({ hash: async () => (await gate, ZIP_SHA) });
        const hu = new HotUpdate(deps);
        const first = hu.applyPatchFile('/cache/x.mfpatch', ZIP_SHA);
        await expect(
            hu.applyPatchFile('/cache/x.mfpatch', ZIP_SHA),
        ).rejects.toBeInstanceOf(HotUpdateError);
        release();
        await first;
    });
});
