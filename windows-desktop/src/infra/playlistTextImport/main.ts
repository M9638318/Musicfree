/**
 * playlistTextImport — 主进程层
 *
 * 职责：
 * - 弹出系统文件选择框 / 读取拖放的 TXT 文件（解码与编码检测在主进程完成，渲染进程不接触 Node fs）
 * - 后台匹配任务状态的读写（userData/playlist-text-import.json，原子写入）
 * - 音频总字节数 Range 探测（试听片段预筛）
 *
 * 暴露名称: '@infra/playlist-text-import'
 */
import { app, dialog, ipcMain } from 'electron';
import fsp from 'fs/promises';
import path from 'path';
import type { IWindowManager } from '@appTypes/main/windowManager';
import type {
    IPlaylistTextFileResult,
    IPersistedImportState,
    IProbeAudioSizeRequest,
} from '@appTypes/infra/playlistTextImport';
import { decodePlaylistBuffer } from './common/encoding';
import { IPC, MAX_TXT_FILE_BYTES, STATE_FILE_NAME } from './common/constant';
import { probeAudioSize } from './main/probeAudio';

class PlaylistTextImportMain {
    private isSetup = false;
    private windowManager!: IWindowManager;
    /** 测试时可替换 userData 目录 */
    private userDataDir: string | null = null;

    public setup(deps: { windowManager: IWindowManager; userDataDir?: string }) {
        if (this.isSetup) return;
        this.windowManager = deps.windowManager;
        this.userDataDir = deps.userDataDir ?? null;

        ipcMain.handle(IPC.SELECT_FILE, () => this.selectFile());
        ipcMain.handle(IPC.READ_FILE, (_evt, filePath: string) => this.readFile(filePath));
        ipcMain.handle(IPC.LOAD_STATE, () => this.loadState());
        ipcMain.handle(IPC.SAVE_STATE, (_evt, state: IPersistedImportState) =>
            this.saveState(state),
        );
        ipcMain.handle(IPC.CLEAR_STATE, () => this.clearState());
        ipcMain.handle(IPC.PROBE_AUDIO_SIZE, (_evt, request: IProbeAudioSizeRequest) =>
            probeAudioSize(request),
        );

        this.isSetup = true;
    }

    private getStatePath(): string {
        const base = this.userDataDir ?? app.getPath('userData');
        return path.join(base, STATE_FILE_NAME);
    }

    private async selectFile(): Promise<IPlaylistTextFileResult> {
        const win = this.windowManager.__getWindowUnsafe('main');
        const result = await dialog.showOpenDialog(win ?? undefined, {
            title: '选择 TXT 歌单文件',
            properties: ['openFile'],
            filters: [
                { name: 'TXT 文本文件', extensions: ['txt'] },
                { name: '所有文件', extensions: ['*'] },
            ],
        });
        if (result.canceled || result.filePaths.length === 0) {
            return { cancelled: true };
        }
        return this.readFile(result.filePaths[0]);
    }

    /** 读取并解码单个 TXT 文件；所有失败都以 error 码返回，不抛给渲染进程 */
    public async readFile(filePath: string): Promise<IPlaylistTextFileResult> {
        try {
            if (typeof filePath !== 'string' || !filePath.trim()) {
                return { error: 'read_failed' };
            }
            const stat = await fsp.stat(filePath);
            if (!stat.isFile()) {
                return { error: 'not_file' };
            }
            if (stat.size > MAX_TXT_FILE_BYTES) {
                return { error: 'too_large', size: stat.size };
            }
            const buffer = await fsp.readFile(filePath);
            const decoded = decodePlaylistBuffer(buffer);
            return {
                fileName: path.basename(filePath),
                text: decoded.text,
                encoding: decoded.encoding,
                confidence: decoded.confidence,
                size: stat.size,
            };
        } catch {
            return { error: 'read_failed' };
        }
    }

    /** 读取上次保存的后台匹配任务；文件不存在 / 损坏返回 null */
    public async loadState(): Promise<IPersistedImportState | null> {
        try {
            const raw = await fsp.readFile(this.getStatePath(), 'utf8');
            const parsed = JSON.parse(raw);
            if (
                !parsed ||
                typeof parsed !== 'object' ||
                !Array.isArray(parsed.tracks) ||
                !Array.isArray(parsed.results)
            ) {
                return null;
            }
            return parsed as IPersistedImportState;
        } catch {
            return null;
        }
    }

    /** 原子写入后台匹配任务：先写临时文件再 rename，避免写一半崩溃损坏 */
    public async saveState(state: IPersistedImportState): Promise<boolean> {
        try {
            const filePath = this.getStatePath();
            await fsp.mkdir(path.dirname(filePath), { recursive: true });
            const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
            await fsp.writeFile(tmpPath, JSON.stringify(state), 'utf8');
            await fsp.rename(tmpPath, filePath);
            return true;
        } catch {
            return false;
        }
    }

    public async clearState(): Promise<void> {
        try {
            await fsp.rm(this.getStatePath(), { force: true });
        } catch {
            // 文件不存在或删除失败都不影响使用
        }
    }
}

const playlistTextImportMain = new PlaylistTextImportMain();
export default playlistTextImportMain;
