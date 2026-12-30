/**
 * lyricTranslate — Preload 层
 * 暴露名称: '@infra/lyric-translate'
 */
import { contextBridge, ipcRenderer } from 'electron';
import { CONTEXT_BRIDGE_KEY, IPC } from './common/constant';

const mod = {
    translate: (lines: string[], target?: string): Promise<string[] | null> =>
        ipcRenderer.invoke(IPC.TRANSLATE, lines, target),
    clearCache: (): Promise<void> => ipcRenderer.invoke(IPC.CLEAR_CACHE),
};

contextBridge.exposeInMainWorld(CONTEXT_BRIDGE_KEY, mod);
