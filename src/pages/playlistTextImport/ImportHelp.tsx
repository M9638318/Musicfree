import { useCallback } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { showToast } from '@/components/overlay';
import { Button } from '@/components/ui/Button';
import { Text } from '@/components/ui/Text';
import { space } from '@/design';
import { useT } from '@/i18n';

import type { PlaylistTextOrder } from './lib/parse';

const GO_MUSIC_URL = 'https://music.unmeta.cn/';

export function useOpenGoMusic() {
    const t = useT();
    return useCallback(
        () =>
            Linking.openURL(GO_MUSIC_URL).catch(() =>
                showToast(t('playlistTextImport.openLinkFailed'), {
                    type: 'error',
                }),
            ),
        [t],
    );
}

/** TXT 歌单来源指引与行顺序切换（GoMusic 支持歌名 - 歌手 / 歌手 - 歌名） */
export function ImportHelp({
    order,
    disabled,
    onToggleOrder,
}: {
    order: PlaylistTextOrder;
    disabled?: boolean;
    onToggleOrder: () => void;
}) {
    const t = useT();
    const openLink = useOpenGoMusic();
    return (
        <View style={styles.section}>
            <Text size="sm" color="textSecondary">
                {t('playlistTextImport.formatHint')}
            </Text>
            <Button
                variant="outline"
                tone="neutral"
                icon="external-link"
                onPress={openLink}
            >
                {t('playlistTextImport.howToGetTxt')}
            </Button>
            <Button
                variant="outline"
                tone="neutral"
                onPress={onToggleOrder}
                disabled={disabled}
            >
                {t('playlistTextImport.orderButton', {
                    order:
                        order === 'title-artist'
                            ? t('playlistTextImport.orderTitleFirst')
                            : t('playlistTextImport.orderArtistFirst'),
                })}
            </Button>
        </View>
    );
}

const styles = StyleSheet.create({
    section: {
        gap: space.sm,
        paddingHorizontal: space.lg,
        paddingBottom: space.lg,
    },
});
