/**
 * LyricManager 默认依赖装配：把插件管理器、媒体元信息、应用配置、
 * 歌词翻译服务与 Toast 提示接到 LyricManager 的依赖接口上。
 * 单独成文件，便于 LyricManager 本身在单测中不引入 UI / SCSS 模块。
 */
import pluginManager from '@infra/pluginManager/renderer';
import mediaMeta from '@infra/mediaMeta/renderer';
import appConfig from '@infra/appConfig/renderer';
import lyricTranslate from '@infra/lyricTranslate/renderer';
import i18n from '@infra/i18n/renderer';
import { showToast } from '@renderer/mainWindow/components/ui/Toast';
import type { ILyricManagerDeps } from './lyricManager';

export function createDefaultLyricManagerDeps(): ILyricManagerDeps {
    return {
        getMeta: (platform, id) => mediaMeta.getMeta(platform, id),
        setMeta: (platform, id, patch) => mediaMeta.setMeta(platform, id, patch),
        getLyric: (musicItem) => pluginManager.adapters.getLyric(musicItem),
        getAutoTranslate: () => appConfig.getConfigByKey('lyric.autoTranslate') ?? true,
        getAutoSearchLyric: () => appConfig.getConfigByKey('lyric.autoSearchLyric') ?? false,
        translateLyric: (lines) => lyricTranslate.translateLyric(lines),
        getSearchPlugins: () =>
            pluginManager
                .getSortedSearchablePlugins('lyric')
                .map((p) => ({ hash: p.hash, platform: p.platform })),
        searchLyric: (hash, query) =>
            pluginManager.callPluginMethod({ hash, method: 'search', args: [query, 1, 'lyric'] }),
        getLyricByMatch: (match) => pluginManager.adapters.getLyric(match),
        getPluginLabel: (platform) =>
            pluginManager.getPluginByPlatform(platform)?.platform ?? platform,
        formatAutoSearchSuccess: (platform) =>
            i18n.t('lyric.auto_search_success', {
                platform: pluginManager.getPluginByPlatform(platform)?.platform ?? platform,
            }),
        notify: (title) => {
            showToast(title, { type: 'success' });
        },
    };
}
