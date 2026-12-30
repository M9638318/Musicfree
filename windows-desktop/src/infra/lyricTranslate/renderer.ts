/**
 * lyricTranslate — 渲染进程层
 *
 * 只暴露「把整首歌词翻成简体中文」一个能力：主进程负责服务商降级与磁盘缓存。
 */
import { CONTEXT_BRIDGE_KEY, DEFAULT_TARGET_LANG } from './common/constant';

interface IMod {
    translate(lines: string[], target?: string): Promise<string[] | null>;
    clearCache(): Promise<void>;
}

// 与其他渲染侧模块一致：模块加载时取 preload 桥（测试时在 require 前挂桩）
const mod = window[CONTEXT_BRIDGE_KEY as any] as unknown as IMod;

/** 翻译整首歌词；返回与输入等长的译文数组（无需翻译的行为空串），全部失败返回 null */
export function translateLyric(
    lines: string[],
    target = DEFAULT_TARGET_LANG,
): Promise<string[] | null> {
    return mod.translate(lines, target);
}

/** 清空磁盘译文缓存 */
export function clearTranslationCache(): Promise<void> {
    return mod.clearCache();
}

const lyricTranslate = { translateLyric, clearTranslationCache };
export default lyricTranslate;
