import { readFile, stat } from '@dr.pogodin/react-native-fs';
import { Buffer } from 'buffer';
import { useCallback, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AppBar } from '@/components/layout/AppBar';
import { ContentColumn } from '@/components/layout/ContentColumn';
import { PaperPane } from '@/components/layout/PaperPane';
import { Screen } from '@/components/layout/Screen';
import { showToast } from '@/components/overlay';
import { Button } from '@/components/ui/Button';
import { ContentUnavailable } from '@/components/ui/ContentUnavailable';
import { Icon } from '@/components/ui/Icon';
import { ListItem } from '@/components/ui/ListItem';
import { Loading } from '@/components/ui/Loading';
import { Text } from '@/components/ui/Text';
import { pluginManager, type Plugin } from '@/core/plugin';
import { layout, radius, space, useColors } from '@/design';
import { useBackAction } from '@/hooks/useBackAction';
import { useT } from '@/i18n';
import { pickFile } from '@/infra/documentPicker';
import { mediaKey } from '@/utils/media';
import { firstNonBlank } from '@/utils/text';
import { showActionSheetPanel } from '@/widgets/overlays/ActionSheetPanel';
import { showAddToPlaylistPanel } from '@/widgets/overlays/AddToPlaylistPanel';

import { matchPlaylistTracks, type PlaylistTrackMatch } from './lib/matching';
import { parsePlaylistText, type PlaylistTextTrack } from './lib/parse';

import type { MusicItem } from '@/types';

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TRACKS = 1000;

interface ImportedTextFile {
    name: string;
    tracks: PlaylistTextTrack[];
}

/** 按 BOM 解码 UTF-8 / UTF-16；Hermes 的 TextDecoder 不支持 GBK 等多字节旧编码 */
function decodePlaylistText(base64: string): string {
    const bytes = Buffer.from(base64, 'base64');
    const view = new Uint8Array(bytes.length);
    for (let index = 0; index < bytes.length; index += 1) {
        view[index] = bytes[index] ?? 0;
    }

    let encoding = 'utf-8';
    if (view[0] === 0xff && view[1] === 0xfe) {
        encoding = 'utf-16le';
    } else if (view[0] === 0xfe && view[1] === 0xff) {
        encoding = 'utf-16be';
    }
    return new TextDecoder(encoding, { fatal: true }).decode(view);
}

function playlistNameFromFile(name: string): string {
    return name.replace(/\.txt$/i, '').trim();
}

/** TXT 歌单迁移：解析原始列表 → 跨启用插件匹配 → 由用户确认后加入本地歌单 */
export default function PlaylistTextImportScreen() {
    const t = useT();
    const colors = useColors();
    const back = useBackAction();
    const [file, setFile] = useState<ImportedTextFile>();
    const [matches, setMatches] = useState<PlaylistTrackMatch[]>([]);
    const [matching, setMatching] = useState(false);
    const [reading, setReading] = useState(false);
    const [completed, setCompleted] = useState(0);
    const [error, setError] = useState<string>();

    const matchedItems = useMemo(() => {
        const seen = new Set<string>();
        const items: MusicItem[] = [];
        for (const result of matches) {
            const item = result.selected;
            if (!item) {
                continue;
            }
            const key = mediaKey(item);
            if (!seen.has(key)) {
                seen.add(key);
                items.push(item);
            }
        }
        return items;
    }, [matches]);
    const selectedCount = matches.filter(item => item.selected != null).length;
    const reviewCount = matches.filter(item => item.status === 'review').length;
    const missingCount = matches.filter(item => item.status === 'missing').length;

    const selectFile = useCallback(async () => {
        if (reading || matching) {
            return;
        }
        setFile(undefined);
        setMatches([]);
        setReading(true);
        setError(undefined);
        try {
            const picked = await pickFile({ types: ['text/plain'] });
            if (!picked) {
                return;
            }
            const metadata = await stat(picked.uri);
            if (metadata.size > MAX_FILE_BYTES) {
                setError(t('playlistTextImport.fileTooLarge'));
                return;
            }
            const base64 = await readFile(picked.uri, 'base64');
            let text: string;
            try {
                text = decodePlaylistText(base64);
            } catch {
                setError(t('playlistTextImport.encodingUnsupported'));
                return;
            }
            const tracks = parsePlaylistText(text);
            if (tracks.length === 0) {
                setError(t('playlistTextImport.noTracks'));
                setFile(undefined);
                setMatches([]);
                return;
            }
            if (tracks.length > MAX_TRACKS) {
                setError(t('playlistTextImport.tooManyTracks', { count: MAX_TRACKS }));
                setFile(undefined);
                setMatches([]);
                return;
            }
            setFile({ name: picked.name, tracks });
            setMatches([]);
            setCompleted(0);
        } catch {
            showToast(t('playlistTextImport.readFailed'), { type: 'error' });
        } finally {
            setReading(false);
        }
    }, [matching, reading, t]);

    const startMatching = useCallback(async () => {
        if (!file || matching) {
            return;
        }
        const plugins: Plugin[] = pluginManager.getSearchablePlugins('music');
        if (plugins.length === 0) {
            showToast(t('playlistTextImport.noSearchPlugin'), { type: 'info' });
            return;
        }
        setMatching(true);
        setCompleted(0);
        setMatches([]);
        try {
            const results = await matchPlaylistTracks(
                file.tracks,
                plugins,
                setCompleted,
            );
            setMatches(results);
        } catch {
            showToast(t('playlistTextImport.matchFailed'), { type: 'error' });
        } finally {
            setMatching(false);
        }
    }, [file, matching, t]);

    const openCandidatePicker = useCallback(
        (index: number) => {
            const result = matches[index];
            if (!result || result.candidates.length === 0) {
                return;
            }
            const options = result.candidates.map(candidate => {
                const item = candidate.item;
                const title = firstNonBlank(item.title) ?? t('media.unknownTitle');
                const artist = firstNonBlank(item.artist) ?? t('media.unknownArtist');
                return {
                    label: `${title} · ${artist} · ${item.platform}`,
                    selected: result.selected != null && mediaKey(result.selected) === mediaKey(item),
                    onPress: () => {
                        setMatches(current =>
                            current.map((entry, entryIndex) =>
                                entryIndex === index
                                    ? { ...entry, selected: item, status: 'matched' }
                                    : entry,
                            ),
                        );
                    },
                };
            });
            options.push({
                label: t('playlistTextImport.clearMatch'),
                selected: false,
                onPress: () => {
                    setMatches(current =>
                        current.map((entry, entryIndex) =>
                            entryIndex === index
                                ? {
                                      ...entry,
                                      selected: undefined,
                                      status: entry.candidates.length > 0 ? 'review' : 'missing',
                                  }
                                : entry,
                        ),
                    );
                },
            });
            showActionSheetPanel({
                title: t('playlistTextImport.chooseCandidate'),
                items: options,
            });
        },
        [matches, t],
    );

    const importMatched = useCallback(() => {
        if (!file || matchedItems.length === 0) {
            return;
        }
        void showAddToPlaylistPanel({
            items: matchedItems,
            suggestedPlaylistName: playlistNameFromFile(file.name),
        });
    }, [file, matchedItems]);

    const progressLabel = t('playlistTextImport.matchingProgress', {
        completed,
        total: file?.tracks.length ?? 0,
    });

    return (
        <Screen edges={['bottom']}>
            <AppBar
                title={t('playlistTextImport.title')}
                leading={back}
                contentWidth="list"
                actions={[
                    {
                        icon: 'import',
                        label: t('playlistTextImport.chooseFile'),
                        onPress: selectFile,
                        disabled: reading || matching,
                    },
                ]}
            />
            <PaperPane width="list">
                <ScrollView
                    contentContainerStyle={styles.content}
                    keyboardShouldPersistTaps="handled"
                    showsVerticalScrollIndicator={false}
                >
                    {!file ? (
                        <ContentUnavailable
                            icon="list-music"
                            title={error ?? t('playlistTextImport.emptyTitle')}
                            description={t('playlistTextImport.emptyDescription')}
                            action={{
                                icon: 'import',
                                label: reading
                                    ? t('common.loading')
                                    : t('playlistTextImport.chooseFile'),
                                onPress: selectFile,
                            }}
                            style={styles.empty}
                        />
                    ) : (
                        <ContentColumn kind="list" style={styles.inner}>
                            <View style={styles.fileHeader}>
                                <View style={styles.fileIcon}>
                                    <Icon name="list-music" size="xl" color="primary" />
                                </View>
                                <View style={styles.fileInfo}>
                                    <Text size="lg" weight="medium" numberOfLines={1}>
                                        {file.name}
                                    </Text>
                                    <Text size="sm" color="textSecondary">
                                        {t('playlistTextImport.trackCount', {
                                            count: file.tracks.length,
                                        })}
                                    </Text>
                                </View>
                            </View>

                            {matching ? (
                                <Loading variant="fullscreen" label={progressLabel} />
                            ) : matches.length === 0 ? (
                                <>
                                    <Text size="md" weight="medium">
                                        {t('playlistTextImport.previewTitle')}
                                    </Text>
                                    <View
                                        style={[
                                            styles.preview,
                                            { backgroundColor: colors.surfaceVariant },
                                        ]}
                                    >
                                        {file.tracks.slice(0, 8).map(track => (
                                            <Text
                                                key={track.lineNumber}
                                                size="sm"
                                                color="textSecondary"
                                                numberOfLines={1}
                                            >
                                                {track.artist
                                                    ? `${track.title} — ${track.artist}`
                                                    : track.title}
                                            </Text>
                                        ))}
                                        {file.tracks.length > 8 ? (
                                            <Text size="xs" color="textTertiary">
                                                {t('playlistTextImport.morePreview', {
                                                    count: file.tracks.length - 8,
                                                })}
                                            </Text>
                                        ) : null}
                                    </View>
                                    <Button
                                        icon="search"
                                        loading={matching}
                                        onPress={startMatching}
                                    >
                                        {t('playlistTextImport.startMatching')}
                                    </Button>
                                </>
                            ) : (
                                <>
                                    <View style={styles.summary}>
                                        <Text size="md" weight="medium">
                                            {t('playlistTextImport.resultSummary', {
                                                matched: selectedCount,
                                                total: file.tracks.length,
                                            })}
                                        </Text>
                                        <Text size="sm" color="textSecondary">
                                            {t('playlistTextImport.resultDetails', {
                                                review: reviewCount,
                                                missing: missingCount,
                                            })}
                                        </Text>
                                    </View>
                                    <View style={styles.actions}>
                                        <Button
                                            icon="list-plus"
                                            disabled={matchedItems.length === 0}
                                            onPress={importMatched}
                                            style={styles.importButton}
                                        >
                                            {t('playlistTextImport.addMatched', {
                                                count: matchedItems.length,
                                            })}
                                        </Button>
                                        <Button
                                            variant="outline"
                                            tone="neutral"
                                            onPress={() => {
                                                setMatches([]);
                                                setCompleted(0);
                                            }}
                                        >
                                            {t('playlistTextImport.retryMatching')}
                                        </Button>
                                    </View>
                                    <View style={styles.resultList}>
                                        {matches.map((result, index) => {
                                            const selected = result.selected;
                                            const candidate = result.candidates[0]?.item;
                                            const isMatched = selected != null;
                                            const icon = isMatched
                                                ? 'circle-check'
                                                : result.status === 'review'
                                                  ? 'circle-help'
                                                  : 'circle-x';
                                            const statusText = isMatched
                                                ? t('playlistTextImport.status.matched')
                                                : result.status === 'review'
                                                  ? t('playlistTextImport.status.review')
                                                  : t('playlistTextImport.status.missing');
                                            const subtitle = [
                                                firstNonBlank(selected?.artist, candidate?.artist, result.track.artist),
                                                selected?.platform ?? candidate?.platform,
                                                statusText,
                                            ]
                                                .filter(Boolean)
                                                .join(' · ') || t('playlistTextImport.noCandidate');
                                            return (
                                                <ListItem
                                                    key={`${result.track.lineNumber}:${index}`}
                                                    onPress={() => openCandidatePicker(index)}
                                                    leading={
                                                        <Icon
                                                            name={icon}
                                                            color={isMatched ? 'success' : 'textSecondary'}
                                                        />
                                                    }
                                                    title={
                                                        <Text size="md" numberOfLines={1}>
                                                            {result.track.title}
                                                        </Text>
                                                    }
                                                    subtitle={
                                                        <Text size="sm" color="textSecondary" numberOfLines={1}>
                                                            {subtitle}
                                                        </Text>
                                                    }
                                                />
                                            );
                                        })}
                                    </View>
                                </>
                            )}
                        </ContentColumn>
                    )}
                </ScrollView>
            </PaperPane>
        </Screen>
    );
}

const styles = StyleSheet.create({
    content: {
        flexGrow: 1,
        paddingVertical: space.lg,
    },
    inner: {
        flex: 1,
        gap: space.lg,
        paddingHorizontal: space.lg,
    },
    empty: {
        flex: 1,
        minHeight: 360,
    },
    fileHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
    },
    fileIcon: {
        width: layout.controlHeight.lg,
        height: layout.controlHeight.lg,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: radius.md,
    },
    fileInfo: {
        flex: 1,
        gap: space.xs,
    },
    preview: {
        gap: space.sm,
        padding: space.md,
        borderRadius: radius.md,
    },
    summary: {
        gap: space.xs,
    },
    actions: {
        gap: space.sm,
    },
    importButton: {
        width: '100%',
    },
    resultList: {
        marginHorizontal: -space.lg,
    },
});
