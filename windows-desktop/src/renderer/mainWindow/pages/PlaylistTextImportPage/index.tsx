import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import {
    FileText,
    FolderOpen,
    Pause,
    Play,
    RefreshCw,
    Save,
    Trash2,
    ListPlus,
    Ellipsis,
} from 'lucide-react';
import { showToast } from '../../components/ui/Toast';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Select';
import * as playlistTextImport from '@infra/playlistTextImport/renderer';
import { ENCODING_DISPLAY_NAME } from '@infra/playlistTextImport/common/constant';
import type { ImportErrorCode } from '@infra/playlistTextImport/renderer';
import type { PlaylistTextOrderName } from '@appTypes/infra/playlistTextImport';
import fsUtil from '@infra/fsUtil/renderer';
import { localPlaylistRoute } from '../../routes';
import { ImportTrackRow, getTrackRowStatus } from './ImportTrackRow';
import './index.scss';

/**
 * PlaylistTextImportPage — TXT 歌单导入页面
 *
 * 路由: /playlist-text-import
 *
 * 功能：
 *   - 选择 / 拖放 TXT 文件（编码自动检测）
 *   - 切换行格式顺序（歌名-歌手 / 歌手-歌名）
 *   - 聚合多个插件后台匹配，展示进度、候选与状态
 *   - 暂停 / 继续 / 跳过 / 重新匹配 / 保存任务进度
 *   - 按 TXT 原始顺序创建本地歌单
 */
export default function PlaylistTextImportPage() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const state = useSyncExternalStore(playlistTextImport.subscribe, playlistTextImport.getState);

    const [dragging, setDragging] = useState(false);
    const [expanded, setExpanded] = useState<Set<number>>(() => new Set());
    const [creating, setCreating] = useState(false);
    const dragDepthRef = useRef(0);

    useEffect(() => {
        void playlistTextImport.init();
    }, []);

    const showError = useCallback(
        (code: ImportErrorCode | undefined) => {
            if (!code) return;
            const key = `playlist_text_import.error_${code}`;
            showToast(t(key), { type: 'error' });
        },
        [t],
    );

    // 错误弹出后立即清除，避免重复提示
    useEffect(() => {
        if (state.error) {
            showError(state.error);
            playlistTextImport.clearError();
        }
    }, [state.error, showError]);

    const handleChooseFile = useCallback(async () => {
        await playlistTextImport.selectFile();
    }, []);

    const handleImportPath = useCallback(async (filePath: string) => {
        await playlistTextImport.importFilePath(filePath);
    }, []);

    const handleDrop = useCallback(
        (e: React.DragEvent<HTMLDivElement>) => {
            e.preventDefault();
            e.stopPropagation();
            dragDepthRef.current = 0;
            setDragging(false);
            const file = e.dataTransfer.files?.[0];
            if (!file) return;
            try {
                const filePath = fsUtil.getPathForFile(file);
                if (!filePath) {
                    showToast(t('playlist_text_import.error_not_file'), { type: 'error' });
                    return;
                }
                void handleImportPath(filePath);
            } catch {
                showToast(t('playlist_text_import.error_read_failed'), { type: 'error' });
            }
        },
        [handleImportPath, t],
    );

    const handleDragEnter = useCallback((e: React.DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        e.stopPropagation();
        dragDepthRef.current += 1;
        setDragging(true);
    }, []);

    const handleDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        e.stopPropagation();
        dragDepthRef.current -= 1;
        if (dragDepthRef.current <= 0) {
            dragDepthRef.current = 0;
            setDragging(false);
        }
    }, []);

    const handleDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        e.stopPropagation();
    }, []);

    const handleOrderChange = useCallback(
        (order: string) => {
            const ok = playlistTextImport.setOrder(order as PlaylistTextOrderName);
            if (!ok) {
                showToast(t('playlist_text_import.order_reset_tip'), { type: 'warn' });
            }
        },
        [t],
    );

    const handleStart = useCallback(async () => {
        const res = await playlistTextImport.startMatching();
        if (res === 'no_search_plugin') {
            showToast(t('playlist_text_import.error_no_search_plugin'), { type: 'warn' });
        }
    }, [t]);

    const handleResume = useCallback(() => {
        const res = playlistTextImport.resumeMatching();
        if (res === 'no_search_plugin') {
            showToast(t('playlist_text_import.error_no_search_plugin'), { type: 'warn' });
        }
    }, [t]);

    const handleRetryAll = useCallback(async () => {
        const res = await playlistTextImport.retryAll();
        if (res === 'no_search_plugin') {
            showToast(t('playlist_text_import.error_no_search_plugin'), { type: 'warn' });
        }
    }, [t]);

    const handleSave = useCallback(async () => {
        const ok = await playlistTextImport.saveNow();
        showToast(ok ? t('playlist_text_import.saved') : t('playlist_text_import.save_failed'), {
            type: ok ? 'success' : 'error',
        });
    }, [t]);

    const handleCreatePlaylist = useCallback(async () => {
        if (creating) return;
        setCreating(true);
        try {
            const created = await playlistTextImport.createLocalPlaylist();
            if (!created) {
                showToast(t('playlist_text_import.create_playlist_empty'), { type: 'warn' });
                return;
            }
            showToast(
                t('playlist_text_import.create_playlist_done', {
                    name: state.fileName.replace(/\.txt$/i, '').trim() || 'TXT',
                    count: created.added,
                }),
                { type: 'success' },
            );
            navigate(localPlaylistRoute(created.playlistId));
        } catch {
            showToast(t('playlist_text_import.create_playlist_failed'), { type: 'error' });
        } finally {
            setCreating(false);
        }
    }, [creating, navigate, state.fileName, t]);

    const toggleExpand = useCallback((index: number) => {
        setExpanded((prev) => {
            const next = new Set(prev);
            if (next.has(index)) {
                next.delete(index);
            } else {
                next.add(index);
            }
            return next;
        });
    }, []);

    const total = state.tracks.length;
    const results = state.results;
    let matched = 0;
    let review = 0;
    let missing = 0;
    let skipped = 0;
    let pending = 0;
    let selectedCount = 0;
    for (let i = 0; i < total; i += 1) {
        const result = results[i] ?? null;
        const status = getTrackRowStatus(result);
        if (status === 'matched') matched += 1;
        else if (status === 'review') review += 1;
        else if (status === 'missing') missing += 1;
        else if (status === 'skipped') skipped += 1;
        else pending += 1;
        if (result?.selected && result.status !== 'skipped') selectedCount += 1;
    }

    const running = state.status === 'running';
    const paused = state.status === 'paused';
    const hasTracks = total > 0;
    const started = state.completed > 0 || matched + review + missing + skipped > 0;

    return (
        <div className="p-txt-import">
            {/* ── 页头 ── */}
            <div className="p-txt-import__header">
                <div>
                    <div className="p-txt-import__title">{t('playlist_text_import.title')}</div>
                    <div className="p-txt-import__subtitle">
                        {t('playlist_text_import.subtitle')}
                    </div>
                </div>
                {hasTracks && (
                    <Button
                        variant="ghost"
                        size="sm"
                        icon={<Trash2 size={14} />}
                        onClick={() => {
                            playlistTextImport.clearAll();
                            setExpanded(new Set());
                        }}
                    >
                        {t('playlist_text_import.clear_task')}
                    </Button>
                )}
            </div>

            {/* ── 文件选择 / 拖放区 ── */}
            <div
                className={`p-txt-import__drop${dragging ? ' is-dragging' : ''}${
                    hasTracks ? ' is-compact' : ''
                }`}
                onDragEnter={handleDragEnter}
                onDragLeave={handleDragLeave}
                onDragOver={handleDragOver}
                onDrop={handleDrop}
            >
                <FileText size={hasTracks ? 22 : 34} className="p-txt-import__drop-icon" />
                {hasTracks ? (
                    <div className="p-txt-import__file-info">
                        <div className="p-txt-import__file-name" title={state.fileName}>
                            {state.fileName}
                        </div>
                        <div className="p-txt-import__file-meta">
                            {state.encoding
                                ? t('playlist_text_import.encoding_detected', {
                                      encoding:
                                          ENCODING_DISPLAY_NAME[state.encoding] ?? state.encoding,
                                  })
                                : ''}
                            {total > 0
                                ? ` · ${t('playlist_text_import.file_tracks', { count: total })}`
                                : ''}
                        </div>
                    </div>
                ) : (
                    <div className="p-txt-import__drop-text">
                        <div className="p-txt-import__drop-title">
                            {t('playlist_text_import.drop_hint')}
                        </div>
                        <div className="p-txt-import__drop-sub">
                            {t('playlist_text_import.drop_hint_sub')}
                        </div>
                    </div>
                )}
                <Button
                    variant={hasTracks ? 'secondary' : 'primary'}
                    size="md"
                    icon={<FolderOpen size={16} />}
                    loading={state.status === 'running' && !hasTracks}
                    onClick={handleChooseFile}
                >
                    {hasTracks
                        ? t('playlist_text_import.change_file')
                        : t('playlist_text_import.choose_file')}
                </Button>
            </div>

            {/* ── 解析信息 + 顺序选择 ── */}
            {hasTracks && (
                <div className="p-txt-import__options">
                    <div className="p-txt-import__parse-note">
                        {t('playlist_text_import.parse_note', {
                            tracks: total,
                            duplicates: state.duplicates,
                            skipped: state.skippedLines,
                        })}
                    </div>
                    <div className="p-txt-import__order">
                        <span className="p-txt-import__order-label">
                            {t('playlist_text_import.order_label')}
                        </span>
                        <Select
                            value={state.order}
                            onChange={handleOrderChange}
                            options={[
                                {
                                    value: 'title-artist',
                                    label: t('playlist_text_import.order_title_artist'),
                                },
                                {
                                    value: 'artist-title',
                                    label: t('playlist_text_import.order_artist_title'),
                                },
                            ]}
                        />
                    </div>
                </div>
            )}

            {/* ── 继续上次任务提示 ── */}
            {hasTracks && (state.status === 'paused' || state.status === 'interrupted') && (
                <div className="p-txt-import__notice">
                    <Ellipsis size={15} />
                    <span>
                        {t('playlist_text_import.interrupted_tip', {
                            completed: state.completed,
                            total,
                        })}
                    </span>
                </div>
            )}

            {/* ── 统计卡片 ── */}
            {hasTracks && (
                <div className="p-txt-import__stats">
                    <div className="p-txt-import__stat">
                        <div className="p-txt-import__stat-value">{total}</div>
                        <div className="p-txt-import__stat-label">
                            {t('playlist_text_import.stat_total')}
                        </div>
                    </div>
                    <div className="p-txt-import__stat is-matched">
                        <div className="p-txt-import__stat-value">{matched + review}</div>
                        <div className="p-txt-import__stat-label">
                            {t('playlist_text_import.stat_matched')}
                        </div>
                    </div>
                    <div className="p-txt-import__stat is-review">
                        <div className="p-txt-import__stat-value">{review}</div>
                        <div className="p-txt-import__stat-label">
                            {t('playlist_text_import.stat_review')}
                        </div>
                    </div>
                    <div className="p-txt-import__stat is-missing">
                        <div className="p-txt-import__stat-value">{missing}</div>
                        <div className="p-txt-import__stat-label">
                            {t('playlist_text_import.stat_missing')}
                        </div>
                    </div>
                    <div className="p-txt-import__stat is-pending">
                        <div className="p-txt-import__stat-value">{pending}</div>
                        <div className="p-txt-import__stat-label">
                            {t('playlist_text_import.stat_pending')}
                        </div>
                    </div>
                    <div className="p-txt-import__stat is-skipped">
                        <div className="p-txt-import__stat-value">{skipped}</div>
                        <div className="p-txt-import__stat-label">
                            {t('playlist_text_import.stat_skipped')}
                        </div>
                    </div>
                </div>
            )}

            {/* ── 进度条 ── */}
            {hasTracks && (
                <div className="p-txt-import__progress">
                    <div className="p-txt-import__progress-bar">
                        <div
                            className="p-txt-import__progress-fill"
                            style={{ width: `${total > 0 ? (state.completed / total) * 100 : 0}%` }}
                        />
                    </div>
                    <div className="p-txt-import__progress-text">
                        {t('playlist_text_import.progress_text', {
                            completed: state.completed,
                            total,
                        })}
                        {' · '}
                        {t('playlist_text_import.unique_count', { count: selectedCount })}
                    </div>
                </div>
            )}

            {/* ── 操作栏 ── */}
            {hasTracks && (
                <div className="p-txt-import__actions">
                    {!started && !running && !paused && (
                        <Button
                            variant="primary"
                            size="md"
                            icon={<Play size={15} />}
                            onClick={handleStart}
                        >
                            {t('playlist_text_import.start_match')}
                        </Button>
                    )}
                    {running && (
                        <Button
                            variant="secondary"
                            size="md"
                            icon={<Pause size={15} />}
                            onClick={() => playlistTextImport.pauseMatching()}
                        >
                            {t('playlist_text_import.pause')}
                        </Button>
                    )}
                    {(paused || state.status === 'interrupted' || state.status === 'failed') && (
                        <Button
                            variant="primary"
                            size="md"
                            icon={<Play size={15} />}
                            onClick={handleResume}
                        >
                            {t('playlist_text_import.resume')}
                        </Button>
                    )}
                    {started && !running && (
                        <Button
                            variant="secondary"
                            size="md"
                            icon={<RefreshCw size={15} />}
                            onClick={handleRetryAll}
                        >
                            {t('playlist_text_import.retry_all')}
                        </Button>
                    )}
                    {started && (
                        <Button
                            variant="secondary"
                            size="md"
                            icon={<Save size={15} />}
                            onClick={handleSave}
                        >
                            {t('playlist_text_import.save_progress')}
                        </Button>
                    )}
                    <div className="p-txt-import__actions-spacer" />
                    <Button
                        variant="primary"
                        size="md"
                        icon={<ListPlus size={15} />}
                        disabled={selectedCount === 0}
                        loading={creating}
                        onClick={handleCreatePlaylist}
                    >
                        {t('playlist_text_import.create_playlist', { count: selectedCount })}
                    </Button>
                </div>
            )}

            {/* ── 曲目列表 ── */}
            {hasTracks ? (
                <div className="p-txt-import__list">
                    {state.tracks.map((track, index) => {
                        const result = results[index] ?? null;
                        return (
                            <ImportTrackRow
                                key={`${track.lineNumber}-${index}`}
                                track={track}
                                result={result}
                                index={index}
                                expanded={expanded.has(index)}
                                running={running}
                                paused={paused}
                                onToggleExpand={toggleExpand}
                                onRematch={(i) => void playlistTextImport.rematchTrack(i)}
                                onSelectCandidate={(i, item) =>
                                    playlistTextImport.selectCandidate(i, item)
                                }
                                onSkip={(i) => playlistTextImport.skipTrack(i)}
                                onUnskip={(i) => playlistTextImport.unskipTrack(i)}
                            />
                        );
                    })}
                </div>
            ) : (
                <div className="p-txt-import__empty">
                    <FileText size={40} />
                    <div>{t('playlist_text_import.preview_empty')}</div>
                </div>
            )}
        </div>
    );
}
