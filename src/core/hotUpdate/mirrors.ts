/**
 * 增量清单与补丁包的多线路镜像。
 *
 * 国内网络对 raw.githubusercontent.com / cdn.jsdelivr.net 经常连不上或被重置，
 * 所以检查更新时并发请求全部镜像、取版本最高的有效清单；
 * 下载补丁时优先使用检查更新成功的那条线路，再依次回退其它镜像。
 */
import { manifestDownloadUrls } from './protocol';

import type { UpdateManifest } from './protocol';

export const HOT_UPDATE_REPO_RAW_BASE =
    'https://raw.githubusercontent.com/M9638318/Musicfree/main/';

export const HOT_UPDATE_MANIFEST_URL = `${HOT_UPDATE_REPO_RAW_BASE}hot-update.json`;

const RAW_PREFIX = HOT_UPDATE_REPO_RAW_BASE;
const RELEASE_PREFIX =
    'https://github.com/M9638318/Musicfree/releases/download/';
const GITHUB_PREFIX = 'https://github.com/M9638318/Musicfree/';

export interface UpdateMirror {
    /** 镜像标识（错误提示与调试用） */
    name: string;
    /** 把仓库的 raw / release 地址映射到该镜像；不支持该地址时返回 null */
    mapUrl: (url: string) => string | null;
}

/** jsDelivr 只能加速仓库 raw 文件，不能转发 Release 附件 */
function jsdelivr(host: string): (url: string) => string | null {
    return url =>
        url.startsWith(RAW_PREFIX)
            ? `https://${host}/gh/M9638318/Musicfree@main/${url.slice(
                  RAW_PREFIX.length,
              )}`
            : null;
}

/** GitHub 反代（gh-proxy 一类）：可转发 raw 与 Release 资源 */
function githubProxy(base: string): (url: string) => string | null {
    return url =>
        url.startsWith(RAW_PREFIX) ||
        url.startsWith(RELEASE_PREFIX) ||
        url.startsWith(`${GITHUB_PREFIX}releases/`)
            ? `${base}${url}`
            : null;
}

export const HOT_UPDATE_MIRRORS: UpdateMirror[] = [
    { name: 'github-raw', mapUrl: url => url },
    { name: 'jsdelivr-cdn', mapUrl: jsdelivr('cdn.jsdelivr.net') },
    { name: 'jsdelivr-fastly', mapUrl: jsdelivr('fastly.jsdelivr.net') },
    { name: 'jsdelivr-testingcf', mapUrl: jsdelivr('testingcf.jsdelivr.net') },
    { name: 'gh-proxy', mapUrl: githubProxy('https://gh-proxy.com/') },
    { name: 'ghproxy-net', mapUrl: githubProxy('https://ghproxy.net/') },
    { name: 'ghfast', mapUrl: githubProxy('https://ghfast.top/') },
];

/** 全部清单镜像地址：第 0 个仍是 raw 主地址 */
export const HOT_UPDATE_MANIFEST_URLS = HOT_UPDATE_MIRRORS.map(mirror =>
    mirror.mapUrl(HOT_UPDATE_MANIFEST_URL),
).filter((url): url is string => url != null);

/**
 * 汇总补丁包的全部可尝试地址：清单自带地址 × 各镜像映射，去重。
 * preferredMirrorName 为检查更新成功的那条线路，它的地址排在最前面。
 */
export function mirrorDownloadUrls(
    manifest: UpdateManifest,
    preferredMirrorName?: string | null,
): string[] {
    const bases = manifestDownloadUrls(manifest);
    const mirrors = preferredMirrorName
        ? [
              ...HOT_UPDATE_MIRRORS.filter(m => m.name === preferredMirrorName),
              ...HOT_UPDATE_MIRRORS.filter(m => m.name !== preferredMirrorName),
          ]
        : HOT_UPDATE_MIRRORS;
    const out: string[] = [];
    for (const mirror of mirrors) {
        for (const base of bases) {
            const mapped = mirror.mapUrl(base);
            if (mapped && !out.includes(mapped)) {
                out.push(mapped);
            }
        }
    }
    return out;
}
