/**
 * playlistTextImport — 常量（IPC 通道、contextBridge key、导入限制）
 */
export const IPC = {
    /** 弹出系统文件选择框，读取并解码 TXT，返回 { fileName, text, encoding } */
    SELECT_FILE: '@infra/playlist-text-import/select-file',
    /** 读取指定路径的 TXT（拖放文件用），读取并解码 */
    READ_FILE: '@infra/playlist-text-import/read-file',
    /** 读取上次保存的后台匹配任务 */
    LOAD_STATE: '@infra/playlist-text-import/load-state',
    /** 保存后台匹配任务（原子写入） */
    SAVE_STATE: '@infra/playlist-text-import/save-state',
    /** 清除后台匹配任务 */
    CLEAR_STATE: '@infra/playlist-text-import/clear-state',
    /** Range 探测音频总字节数（试听判定 / 可用性校验） */
    PROBE_AUDIO_SIZE: '@infra/playlist-text-import/probe-audio-size',
} as const;

export const CONTEXT_BRIDGE_KEY = '@infra/playlist-text-import';

/** 单个 TXT 文件大小上限：2 MB */
export const MAX_TXT_FILE_BYTES = 2 * 1024 * 1024;
/** 单个 TXT 歌单最多支持的歌曲数 */
export const MAX_PLAYLIST_TRACKS = 1000;

/** 搜索单个插件的超时 */
export const PLUGIN_SEARCH_TIMEOUT_MS = 8000;
/** 匹配阶段并发处理的歌曲数 */
export const MATCH_CONCURRENCY = 2;
/** 后台任务落盘节流：每完成多少首或间隔多久写一次 */
export const PERSIST_STEP = 5;
export const PERSIST_INTERVAL_MS = 1000;

/** 后台匹配任务持久化文件名（位于 userData） */
export const STATE_FILE_NAME = 'playlist-text-import.json';
/** 编码的展示名称（用于导入页显示「编码检测」结果；纯常量，渲染进程可安全引用） */
export const ENCODING_DISPLAY_NAME = {
    'utf-8': 'UTF-8',
    'utf-8-bom': 'UTF-8 BOM',
    'utf-16le': 'UTF-16 LE',
    'utf-16be': 'UTF-16 BE',
    gbk: 'GBK',
    gb2312: 'GB2312',
    gb18030: 'GB18030',
    big5: 'Big5',
} as const;
