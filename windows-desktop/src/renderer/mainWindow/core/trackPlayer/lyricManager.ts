/**
 * LyricManager — 歌词获取 & 逐行追踪
 *
 * 通过插件管理器获取歌词源，使用 LyricParser 解析，
 * 播放进度变化时更新当前歌词行并写入 jotai atom。
 *
 * 增强能力（均可在设置页开关）：
 * - 歌词缺失时自动跨插件搜索（默认关闭，见 autoLyricSearch）
 * - 外文歌词自动翻译为简体中文（主进程请求翻译服务并做磁盘缓存，按行回填、时间轴不动）
 */
import LyricParser from '@common/lyricParser';
import { compositeKey } from '@common/mediaKey';
import { needsTranslation } from '@infra/lyricTranslate/common/lyricTranslate';
import { store, currentLyricAtom, progressAtom, associatedLyricAtom } from './store';
import { hasUsableLyric, searchLyricAcrossPlugins } from './autoLyricSearch';

/** 歌词偏移写入 mediaMeta 的防抖延迟（ms） */
const OFFSET_PERSIST_DELAY = 500;

/** LyricManager 依赖（由 createDefaultLyricManagerDeps 装配真实模块；单测可注入替身） */
export interface ILyricManagerDeps {
    getMeta(
        platform: string,
        musicId: string,
    ): Promise<{
        lyricOffset?: number | null;
        associatedLyric?: { musicItem?: IMusic.IMusicItem | null } | null;
    } | null>;
    setMeta(
        platform: string,
        musicId: string,
        patch: { lyricOffset?: number | null },
    ): Promise<void>;
    getLyric(musicItem: IMusic.IMusicItem): Promise<ILyric.ILyricSource | null>;
    getAutoTranslate(): boolean;
    getAutoSearchLyric(): boolean;
    translateLyric(lines: string[]): Promise<string[] | null>;
    getSearchPlugins(): Array<{ hash: string; platform: string }>;
    searchLyric(hash: string, query: string): Promise<unknown>;
    getLyricByMatch(match: IMusic.IMusicItem): Promise<ILyric.ILyricSource | null>;
    getPluginLabel(platform: string): string;
    /** 可选：按当前语言生成「已自动匹配歌词」提示；缺省用内置中文文案 */
    formatAutoSearchSuccess?(platform: string): string;
    notify(title: string): void;
}

class LyricManager {
    private parser: LyricParser | null = null;
    private currentMusicKey: string | null = null;
    /** 取词请求序号；同一首歌重新取词（如关联歌词后刷新）时，只让最新一次请求写入结果 */
    private fetchSeq = 0;
    /** 当前歌曲的 platform + musicId，用于写入 mediaMeta */
    private currentPlatform: string | null = null;
    private currentMusicId: string | null = null;
    /** 用户调整的歌词偏移（秒），正值表示歌词提前，负值表示歌词延后 */
    private userOffset = 0;
    /** 防抖写入 mediaMeta 的定时器 */
    private persistTimer: ReturnType<typeof setTimeout> | undefined = undefined;

    constructor(private readonly deps: ILyricManagerDeps) {}

    /** 获取并解析歌词：关联歌词 / 当前插件 → （缺失且开启时）跨插件自动搜索 → 解析 → （需要且开启时）自动翻译 */
    async fetchLyric(musicItem: IMusic.IMusicItem): Promise<void> {
        const key = compositeKey(musicItem.platform, musicItem.id);
        const seq = ++this.fetchSeq;
        // 换歌时先清掉上一首的歌词，新歌词取回前不再按新歌进度显示旧内容
        if (this.currentMusicKey !== key) {
            this.parser = null;
            store.set(currentLyricAtom, null);
        }
        this.currentMusicKey = key;
        this.currentPlatform = musicItem.platform;
        this.currentMusicId = String(musicItem.id);

        // 从 mediaMeta 恢复该歌曲的歌词偏移和关联歌词信息
        const meta = await this.deps.getMeta(musicItem.platform, String(musicItem.id));
        if (seq !== this.fetchSeq || this.currentMusicKey !== key) return;
        this.userOffset = meta?.lyricOffset ?? 0;
        store.set(associatedLyricAtom, meta?.associatedLyric?.musicItem ?? null);

        let lyricSource: ILyric.ILyricSource | null = null;
        try {
            lyricSource = await this.deps.getLyric(musicItem);
        } catch {
            lyricSource = null;
        }

        // 切歌或已有更新的取词请求，丢弃旧结果
        if (seq !== this.fetchSeq || this.currentMusicKey !== key) return;

        // 歌词缺失时自动跨插件搜索：默认关闭；用户手动关联过歌词（即使取词失败）不覆盖
        let autoSearchedFrom: string | null = null;
        if (
            !hasUsableLyric(lyricSource) &&
            !meta?.associatedLyric &&
            this.deps.getAutoSearchLyric()
        ) {
            const isStale = () => seq !== this.fetchSeq || this.currentMusicKey !== key;
            let found: Awaited<ReturnType<typeof searchLyricAcrossPlugins>> = null;
            try {
                found = await searchLyricAcrossPlugins(musicItem, {
                    getPlugins: () => this.deps.getSearchPlugins(),
                    search: (hash, query) => this.deps.searchLyric(hash, query),
                    getLyric: (match) => this.deps.getLyricByMatch(match),
                    isStale,
                });
            } catch {
                found = null;
            }
            if (isStale()) return;
            if (found) {
                lyricSource = found.lyric;
                autoSearchedFrom = found.platform;
            }
        }

        if (!hasUsableLyric(lyricSource)) {
            this.parser = null;
            store.set(currentLyricAtom, null);
            return;
        }

        const source = lyricSource as ILyric.ILyricSource;
        this.parser = new LyricParser(source.rawLrc ?? source.lrc ?? '', {
            musicItem,
            translation: source.translation,
            romanization: source.romanization,
            lines: source.lines,
        });

        // C-17: 初始定位到当前播放时间（恢复播放等场景，避免歌词从头开始）
        const currentTime = store.get(progressAtom).currentTime;
        store.set(currentLyricAtom, {
            parser: this.parser,
            currentLrc: this.parser.getPosition(currentTime + this.userOffset) ?? undefined,
        });

        if (autoSearchedFrom) {
            const label = this.deps.getPluginLabel(autoSearchedFrom);
            this.deps.notify(
                this.deps.formatAutoSearchSuccess?.(autoSearchedFrom) ??
                    `已自动匹配歌词（${label}）`,
            );
        }

        // 外文歌词自动翻译（不阻塞歌词显示；失败安静保留原文）
        void this.maybeTranslateLyric(seq, key);
    }

    /**
     * 插件没有自带译文、开启自动翻译且原文需要翻译时，把正文行交给主进程翻译（含磁盘缓存），
     * 回来后按行回填译文并刷新当前歌词行；时间轴完全不动。
     * 任何失败 / 切歌 / 重新取词 / 期间关闭设置都丢弃结果。
     */
    private async maybeTranslateLyric(seq: number, key: string): Promise<void> {
        const parser = this.parser;
        if (!parser || parser.hasTranslation) return;
        if (!this.deps.getAutoTranslate()) return;
        const lines = parser.getLyricItems().map((item) => item.lrc ?? '');
        if (!needsTranslation(lines)) return;
        let translated: string[] | null = null;
        try {
            translated = await this.deps.translateLyric(lines);
        } catch {
            translated = null;
        }
        if (!translated) return;
        if (seq !== this.fetchSeq || this.currentMusicKey !== key || this.parser !== parser) return;
        if (!this.deps.getAutoTranslate()) return;
        if (!parser.setLineTranslations(translated)) return;
        const currentTime = store.get(progressAtom).currentTime;
        store.set(currentLyricAtom, {
            parser,
            currentLrc: parser.getPosition(currentTime + this.userOffset) ?? undefined,
        });
    }

    /** 根据播放进度更新当前歌词行 */
    updatePosition(currentTime: number): void {
        if (!this.parser) return;

        const lyricItem = this.parser.getPosition(currentTime + this.userOffset);
        const prev = store.get(currentLyricAtom);

        if (prev?.currentLrc?.index !== lyricItem?.index) {
            store.set(currentLyricAtom, {
                parser: this.parser,
                currentLrc: lyricItem ?? undefined,
            });
        }
    }

    /** 重置 */
    reset(): void {
        this.parser = null;
        this.currentMusicKey = null;
        this.currentPlatform = null;
        this.currentMusicId = null;
        this.userOffset = 0;
        clearTimeout(this.persistTimer);
        store.set(currentLyricAtom, null);
        store.set(associatedLyricAtom, null);
    }

    /** 获取当前用户歌词偏移（秒） */
    getUserOffset(): number {
        return this.userOffset;
    }

    /** 设置用户歌词偏移（秒），并立即刷新当前歌词行 */
    setUserOffset(offset: number): void {
        this.userOffset = offset;
        const currentTime = store.get(progressAtom).currentTime;
        this.updatePosition(currentTime);

        // 防抖写入 mediaMeta
        clearTimeout(this.persistTimer);
        const platform = this.currentPlatform;
        const musicId = this.currentMusicId;
        if (platform && musicId) {
            this.persistTimer = setTimeout(() => {
                // 确保写入时仍是同一首歌
                if (this.currentPlatform !== platform || this.currentMusicId !== musicId) return;
                if (offset === 0) {
                    this.deps.setMeta(platform, musicId, { lyricOffset: null });
                } else {
                    this.deps.setMeta(platform, musicId, { lyricOffset: offset });
                }
            }, OFFSET_PERSIST_DELAY);
        }
    }

    /** 强制重新加载当前歌曲歌词（用于关联/取消关联歌词后刷新） */
    async refreshLyric(musicItem: IMusic.IMusicItem): Promise<void> {
        // 清除当前歌词状态，让 fetchLyric 重新加载
        this.parser = null;
        this.currentMusicKey = null;
        store.set(currentLyricAtom, null);
        await this.fetchLyric(musicItem);
    }
}

export default LyricManager;
