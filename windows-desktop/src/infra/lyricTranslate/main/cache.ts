/**
 * 歌词译文磁盘缓存（主进程）
 *
 * - 缓存键：SHA-256(`目标语言\n原歌词全文`)，与歌曲身份无关，换源 / 关联歌词后命中率更高
 * - 条目为与原文等长的字符串数组（无需翻译的行为空串）
 * - 容量双上限（条数 2000 / 总字节 16MB），超限按 mtime 近似 LRU 淘汰到 80%
 * - 命中时 touch mtime，使最近使用的条目更晚被淘汰
 * - 内容损坏或行数不符一律当未命中
 */
import { createHash } from 'crypto';
import fsp from 'fs/promises';
import path from 'path';
import {
    TRANSLATION_CACHE_MAX_BYTES,
    TRANSLATION_CACHE_MAX_ENTRIES,
    TRANSLATION_CACHE_PRUNE_TARGET_RATIO,
} from '../common/constant';
import { buildTranslationCacheSource } from '../common/lyricTranslate';

export function translationCacheKey(source: string, target: string): string {
    return createHash('sha256').update(buildTranslationCacheSource(source, target)).digest('hex');
}

export class TranslationCache {
    constructor(
        private readonly dir: string,
        private readonly limits = {
            maxEntries: TRANSLATION_CACHE_MAX_ENTRIES,
            maxBytes: TRANSLATION_CACHE_MAX_BYTES,
            targetRatio: TRANSLATION_CACHE_PRUNE_TARGET_RATIO,
        },
    ) {}

    private fileOf(key: string): string {
        // key 为十六进制 SHA-256；仍做一次白名单校验，防止异常键拼出目录穿越路径
        if (!/^[a-f0-9]{64}$/i.test(key)) {
            throw new Error('invalid translation cache key');
        }
        return path.join(this.dir, `${key}.json`);
    }

    async read(key: string, expectedLines: number): Promise<string[] | null> {
        try {
            const file = this.fileOf(key);
            const raw = await fsp.readFile(file, 'utf8');
            const parsed: unknown = JSON.parse(raw);
            if (
                !Array.isArray(parsed) ||
                parsed.length !== expectedLines ||
                parsed.some((item) => typeof item !== 'string')
            ) {
                return null;
            }
            // 命中：更新 mtime（近似 LRU），失败不影响返回
            const now = new Date();
            await fsp.utimes(file, now, now).catch((): void => undefined);
            return parsed as string[];
        } catch {
            return null;
        }
    }

    async write(key: string, translations: readonly string[]): Promise<void> {
        try {
            await fsp.mkdir(this.dir, { recursive: true });
            const file = this.fileOf(key);
            const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
            await fsp.writeFile(tmp, JSON.stringify(translations), 'utf8');
            await fsp.rename(tmp, file);
            await this.prune();
        } catch {
            // 写缓存失败只影响下次是否重新联网，不影响本次译文返回
        }
    }

    async prune(): Promise<void> {
        let names: string[];
        try {
            names = await fsp.readdir(this.dir);
        } catch {
            return;
        }
        const items: Array<{ path: string; size: number; mtime: number }> = [];
        let total = 0;
        for (const name of names) {
            if (!/^[a-f0-9]{64}\.json$/i.test(name)) continue;
            const full = path.join(this.dir, name);
            try {
                const stat = await fsp.stat(full);
                if (!stat.isFile()) continue;
                total += stat.size;
                items.push({ path: full, size: stat.size, mtime: stat.mtimeMs });
            } catch {
                // 并发删除 / 读失败跳过
            }
        }
        if (items.length <= this.limits.maxEntries && total <= this.limits.maxBytes) {
            return;
        }
        items.sort((a, b) => a.mtime - b.mtime);
        let toRemove = Math.max(
            0,
            items.length - Math.floor(this.limits.maxEntries * this.limits.targetRatio),
        );
        let bytes = total;
        for (const item of items) {
            if (toRemove <= 0 && bytes <= this.limits.maxBytes * this.limits.targetRatio) {
                break;
            }
            await fsp.rm(item.path, { force: true }).catch((): void => undefined);
            bytes -= item.size;
            toRemove -= 1;
        }
    }

    async clear(): Promise<void> {
        try {
            const names = await fsp.readdir(this.dir);
            await Promise.all(
                names
                    .filter((name) => /^[a-f0-9]{64}\.json$/i.test(name))
                    .map((name) =>
                        fsp
                            .rm(path.join(this.dir, name), { force: true })
                            .catch((): void => undefined),
                    ),
            );
        } catch {
            // 目录不存在视为已清空
        }
    }
}
