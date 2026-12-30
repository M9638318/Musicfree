/**
 * lyricTranslate — 常量（IPC 通道、contextBridge key、缓存限制）
 */
export const IPC = {
    /** 把整首歌词按行翻成目标语言（命中缓存直接返回） */
    TRANSLATE: '@infra/lyric-translate/translate',
    /** 清空翻译缓存 */
    CLEAR_CACHE: '@infra/lyric-translate/clear-cache',
} as const;

export const CONTEXT_BRIDGE_KEY = '@infra/lyric-translate';

/** 单次翻译请求超时 */
export const REQUEST_TIMEOUT_MS = 8000;
/** 繁体 / 简体等：统一目标为简体中文 */
export const DEFAULT_TARGET_LANG = 'zh-CN';

/** 译文磁盘缓存：按「目标语言 + 原文全文」的 SHA-256 命名 */
export const TRANSLATION_CACHE_DIR_NAME = 'lyric-translation-v1';
export const TRANSLATION_CACHE_MAX_ENTRIES = 2000;
export const TRANSLATION_CACHE_MAX_BYTES = 16 * 1024 * 1024;
export const TRANSLATION_CACHE_PRUNE_TARGET_RATIO = 0.8;
