import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronUp, RotateCcw, SkipForward, Undo2 } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import type { IPersistTrack, IPersistTrackResult } from '@infra/playlistTextImport/renderer';

export type TrackRowStatus = 'matched' | 'review' | 'missing' | 'skipped' | 'pending';

export function getTrackRowStatus(result: IPersistTrackResult | null): TrackRowStatus {
    if (!result) return 'pending';
    return result.status;
}

interface ImportTrackRowProps {
    track: IPersistTrack;
    result: IPersistTrackResult | null;
    index: number;
    expanded: boolean;
    running: boolean;
    paused: boolean;
    onToggleExpand: (index: number) => void;
    onRematch: (index: number) => void;
    onSelectCandidate: (index: number, item: IMusic.IMusicItem) => void;
    onSkip: (index: number) => void;
    onUnskip: (index: number) => void;
}

/** TXT 导入曲目单行（含候选展开） */
export function ImportTrackRow({
    track,
    result,
    index,
    expanded,
    running,
    paused,
    onToggleExpand,
    onRematch,
    onSelectCandidate,
    onSkip,
    onUnskip,
}: ImportTrackRowProps) {
    const { t } = useTranslation();
    const status = getTrackRowStatus(result);

    const subtitleParts: string[] = [t('playlist_text_import.line_no', { line: track.lineNumber })];
    if (track.artist) subtitleParts.push(track.artist);
    if (track.album) subtitleParts.push(track.album);

    let reviewReason = '';
    if (status === 'review') {
        if (!track.artist) {
            reviewReason = t('playlist_text_import.review_reason_no_artist');
        } else if ((result?.candidates.length ?? 0) > 1) {
            reviewReason = t('playlist_text_import.review_reason_multiple');
        } else {
            reviewReason = t('playlist_text_import.review_reason_low');
        }
    }

    const selected = result?.selected;
    const selectedScore = selected
        ? result?.candidates.find(
              (c) =>
                  c.item.platform === selected.platform &&
                  String(c.item.id) === String(selected.id),
          )?.score
        : undefined;

    return (
        <div className={`p-txt-import__row is-${status}`}>
            <div className="p-txt-import__row-head">
                <div className="p-txt-import__row-index">{index + 1}</div>
                <div className="p-txt-import__row-main">
                    <div className="p-txt-import__row-title">
                        {track.title || t('playlist_text_import.untitled')}
                    </div>
                    <div className="p-txt-import__row-sub">{subtitleParts.join(' · ')}</div>
                </div>

                <div className="p-txt-import__row-result">
                    {status === 'pending' ||
                    status === 'skipped' ||
                    status === 'missing' ||
                    !selected ? (
                        <span className={`p-txt-import__badge is-${status}`}>
                            {t(`playlist_text_import.status_${status}`)}
                        </span>
                    ) : (
                        <>
                            <span className={`p-txt-import__badge is-${status}`}>
                                {status === 'matched'
                                    ? t('playlist_text_import.status_matched')
                                    : t('playlist_text_import.status_review')}
                            </span>
                            <div className="p-txt-import__selected">
                                <div
                                    className="p-txt-import__selected-title"
                                    title={`${selected.title ?? ''}${
                                        selected.artist ? ` - ${selected.artist}` : ''
                                    }`}
                                >
                                    {selected.title}
                                    {selected.artist ? ` - ${selected.artist}` : ''}
                                </div>
                                <div className="p-txt-import__selected-meta">
                                    {t('playlist_text_import.candidate_meta', {
                                        platform: selected.platform,
                                        score: Math.round((selectedScore ?? 0) * 100),
                                    })}
                                </div>
                                {reviewReason && (
                                    <div className="p-txt-import__review-reason">
                                        {reviewReason}
                                    </div>
                                )}
                            </div>
                        </>
                    )}
                </div>

                <div className="p-txt-import__row-actions">
                    {(status === 'matched' || status === 'review' || status === 'missing') && (
                        <>
                            <Button
                                variant="secondary"
                                size="sm"
                                icon={
                                    expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />
                                }
                                disabled={!result || result.candidates.length === 0}
                                onClick={() => onToggleExpand(index)}
                            >
                                {expanded
                                    ? t('playlist_text_import.collapse_candidates')
                                    : t('playlist_text_import.select_candidate')}
                            </Button>
                            {!running && !paused && (
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    icon={<RotateCcw size={14} />}
                                    onClick={() => onRematch(index)}
                                >
                                    {t('playlist_text_import.rematch_one')}
                                </Button>
                            )}
                        </>
                    )}
                    {status === 'skipped' ? (
                        <Button
                            variant="ghost"
                            size="sm"
                            icon={<Undo2 size={14} />}
                            disabled={running}
                            onClick={() => onUnskip(index)}
                        >
                            {t('playlist_text_import.unskip')}
                        </Button>
                    ) : (
                        <Button
                            variant="ghost"
                            size="sm"
                            icon={<SkipForward size={14} />}
                            disabled={running}
                            onClick={() => onSkip(index)}
                        >
                            {t('playlist_text_import.skip')}
                        </Button>
                    )}
                </div>
            </div>

            {expanded && result && (
                <div className="p-txt-import__candidates">
                    {result.candidates.length === 0 ? (
                        <div className="p-txt-import__candidates-empty">
                            {t('playlist_text_import.no_candidates')}
                        </div>
                    ) : (
                        result.candidates.map((candidate, ci) => {
                            const item = candidate.item;
                            const isSelected =
                                !!selected &&
                                selected.platform === item.platform &&
                                String(selected.id) === String(item.id);
                            return (
                                <button
                                    key={`${item.platform}-${item.id}-${ci}`}
                                    type="button"
                                    className={`p-txt-import__candidate${
                                        isSelected ? ' is-selected' : ''
                                    }`}
                                    onClick={() => onSelectCandidate(index, item)}
                                >
                                    <div className="p-txt-import__candidate-main">
                                        <div className="p-txt-import__candidate-title">
                                            {item.title}
                                            {item.artist ? ` - ${item.artist}` : ''}
                                        </div>
                                        <div className="p-txt-import__candidate-meta">
                                            {t('playlist_text_import.candidate_meta', {
                                                platform: item.platform,
                                                score: Math.round(candidate.score * 100),
                                            })}
                                            {item.album ? ` · ${item.album}` : ''}
                                        </div>
                                    </div>
                                    {isSelected && (
                                        <span className="p-txt-import__candidate-check">
                                            {t('playlist_text_import.selected_tag')}
                                        </span>
                                    )}
                                </button>
                            );
                        })
                    )}
                </div>
            )}
        </div>
    );
}
