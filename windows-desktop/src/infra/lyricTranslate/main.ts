/**
 * lyricTranslate — 主进程层
 *
 * - 注册翻译 IPC（网络请求与缓存都在主进程：可用 Node crypto / fetch，不受渲染进程 CORS 限制）
 * - 用户配置的百度 / DeepL 密钥从 appConfig 读取，不硬编码
 *
 * 暴露名称: '@infra/lyric-translate'
 */
import { app, ipcMain } from 'electron';
import path from 'path';
import type { IAppConfigReader } from '@appTypes/infra/appConfig';
import {
    CONTEXT_BRIDGE_KEY,
    DEFAULT_TARGET_LANG,
    IPC,
    TRANSLATION_CACHE_DIR_NAME,
} from './common/constant';
import { TranslationCache } from './main/cache';
import { translateLyricLines } from './main/service';
import type { FetchLike } from './main/providers';

/** 一次请求的最大行数 / 单行最大长度（防止异常输入撑爆请求与缓存） */
const MAX_LINES = 600;
const MAX_LINE_LENGTH = 600;

class LyricTranslateMain {
    private isSetup = false;
    private appConfigReader!: IAppConfigReader;
    private cache!: TranslationCache;
    /** 测试时可替换 */
    private cacheDir: string | null = null;
    private fetchImpl: FetchLike | null = null;

    public setup(deps: {
        appConfigReader: IAppConfigReader;
        cacheDir?: string;
        fetchImpl?: FetchLike;
    }) {
        if (this.isSetup) return;
        this.appConfigReader = deps.appConfigReader;
        this.cacheDir = deps.cacheDir ?? null;
        this.fetchImpl = deps.fetchImpl ?? null;
        this.cache = new TranslationCache(
            this.cacheDir ?? path.join(app.getPath('userData'), TRANSLATION_CACHE_DIR_NAME),
        );

        ipcMain.handle(IPC.TRANSLATE, (_evt, lines: unknown, target?: unknown) =>
            this.translate(lines, target),
        );
        ipcMain.handle(IPC.CLEAR_CACHE, () => this.cache.clear());

        this.isSetup = true;
    }

    public async translate(lines: unknown, target?: unknown): Promise<string[] | null> {
        if (!Array.isArray(lines)) return null;
        const cleanLines = lines
            .slice(0, MAX_LINES)
            .map((line) => (typeof line === 'string' ? line.slice(0, MAX_LINE_LENGTH) : ''));
        if (cleanLines.length === 0 || cleanLines.length !== lines.length) {
            return null;
        }
        const targetLang =
            typeof target === 'string' && /^[a-z]{2}(?:-[A-Z]{2})?$/.test(target)
                ? target
                : DEFAULT_TARGET_LANG;
        const config = this.appConfigReader?.getConfig() ?? {};
        const credentials = {
            baiduAppId: config['lyric.translateBaiduAppId'] ?? '',
            baiduKey: config['lyric.translateBaiduKey'] ?? '',
            deeplKey: config['lyric.translateDeepLKey'] ?? '',
        };
        return translateLyricLines(cleanLines, targetLang, {
            cache: this.cache,
            credentials,
            fetchImpl: this.fetchImpl ?? undefined,
        });
    }

    public getContextBridgeKey(): string {
        return CONTEXT_BRIDGE_KEY;
    }
}

const lyricTranslateMain = new LyricTranslateMain();
export default lyricTranslateMain;
