/**
 * playlistTextImport — Preload 层
 *
 * 只暴露受控的文件选择 / 读取 / 状态持久化 / 音频大小探测，不暴露 Node 全局对象。
 * 暴露名称: '@infra/playlist-text-import'
 */
import { contextBridge, ipcRenderer } from 'electron';
import type {
    IPlaylistTextImportMod,
    IPersistedImportState,
    IProbeAudioSizeRequest,
} from '@appTypes/infra/playlistTextImport';
import { CONTEXT_BRIDGE_KEY, IPC } from './common/constant';

const mod: IPlaylistTextImportMod = {
    selectFile: () => ipcRenderer.invoke(IPC.SELECT_FILE),
    readFile: (filePath: string) => ipcRenderer.invoke(IPC.READ_FILE, filePath),
    loadState: () => ipcRenderer.invoke(IPC.LOAD_STATE),
    saveState: (state: IPersistedImportState) => ipcRenderer.invoke(IPC.SAVE_STATE, state),
    clearState: () => ipcRenderer.invoke(IPC.CLEAR_STATE),
    probeAudioSize: (request: IProbeAudioSizeRequest) =>
        ipcRenderer.invoke(IPC.PROBE_AUDIO_SIZE, request),
};

contextBridge.exposeInMainWorld(CONTEXT_BRIDGE_KEY, mod);
