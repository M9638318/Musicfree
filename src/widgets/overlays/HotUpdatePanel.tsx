/**
 * 增量更新面板：在线检查 / 下载安装 .mfpatch、本地导入、回退内置 bundle、重启生效。
 * 所有校验都在 core/hotUpdate 与原生侧完成；这里只负责状态展示与反馈。
 */
import { useAtomValue } from 'jotai';
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { definePanel, showToast } from '@/components/overlay';
import { Button } from '@/components/ui/Button';
import { Tag } from '@/components/ui/Tag';
import { Text } from '@/components/ui/Text';
import {
    HotUpdateError,
    hotUpdate,
    hotUpdateAvailableAtom,
    hotUpdateBusyAtom,
    hotUpdateStatusAtom,
} from '@/core/hotUpdate';
import { borderWidth, radius, space, useColors } from '@/design';
import { useT } from '@/i18n';

import type { OverlayProps } from '@/components/overlay';
import type { HotUpdateErrorCode } from '@/core/hotUpdate';

function useErrorMessage() {
    const t = useT();
    return useCallback(
        (e: unknown) => {
            const code: HotUpdateErrorCode =
                e instanceof HotUpdateError ? e.code : 'install';
            const detail =
                e instanceof Error && e.message && e.message !== code
                    ? e.message
                    : '';
            if (code === 'network' && detail) {
                showToast(
                    t('hotUpdate.networkDetail', {
                        detail: detail.slice(0, 60),
                    }),
                    { type: 'error' },
                );
                return;
            }
            showToast(t(`hotUpdate.${code}`), { type: 'error' });
        },
        [t],
    );
}

function HotUpdatePanelView({ close }: OverlayProps<void, void>) {
    const t = useT();
    const colors = useColors();
    const status = useAtomValue(hotUpdateStatusAtom);
    const available = useAtomValue(hotUpdateAvailableAtom);
    const busy = useAtomValue(hotUpdateBusyAtom);
    const [checking, setChecking] = useState(false);
    const [needRestart, setNeedRestart] = useState(false);
    const reportError = useErrorMessage();

    useEffect(() => {
        hotUpdate.refreshStatus().catch(() => {});
    }, []);

    const onCheck = useCallback(async () => {
        setChecking(true);
        try {
            const found = await hotUpdate.checkOnline();
            if (found) {
                showToast(t('hotUpdate.available', { version: found.version }));
            } else {
                showToast(t('hotUpdate.upToDate'), { type: 'success' });
            }
        } catch (e) {
            reportError(e);
        } finally {
            setChecking(false);
        }
    }, [reportError, t]);

    const onApplyOnline = useCallback(async () => {
        if (!available) {
            return;
        }
        try {
            await hotUpdate.downloadAndApply(available);
            setNeedRestart(true);
            showToast(t('hotUpdate.success'), { type: 'success' });
        } catch (e) {
            reportError(e);
        }
    }, [available, reportError, t]);

    const onImportLocal = useCallback(async () => {
        try {
            const next = await hotUpdate.applyLocalFile();
            if (next) {
                setNeedRestart(true);
                showToast(t('hotUpdate.success'), { type: 'success' });
            }
        } catch (e) {
            reportError(e);
        }
    }, [reportError, t]);

    const onRollback = useCallback(async () => {
        try {
            await hotUpdate.rollback();
            setNeedRestart(true);
            showToast(t('hotUpdate.rollbackDone'), { type: 'success' });
        } catch (e) {
            reportError(e);
        }
    }, [reportError, t]);

    return (
        <View style={styles.root}>
            <View style={styles.header}>
                <View style={styles.headerText}>
                    <Text size="xl" weight="bold" numberOfLines={1}>
                        {t('hotUpdate.title')}
                    </Text>
                    <Text size="sm" color="textSecondary">
                        {t('hotUpdate.hint')}
                    </Text>
                </View>
                <Button size="sm" variant="ghost" onPress={close}>
                    {t('common.close')}
                </Button>
            </View>

            <ScrollView contentContainerStyle={styles.content}>
                <View style={[styles.card, { borderColor: colors.border }]}>
                    <View style={styles.row}>
                        <Text weight="medium">
                            {status.activeVersion
                                ? t('hotUpdate.current', {
                                      version: status.activeVersion,
                                  })
                                : t('hotUpdate.currentBuiltin')}
                        </Text>
                        <Tag
                            label={
                                status.usingPatch
                                    ? t('hotUpdate.entry')
                                    : t('hotUpdate.host', {
                                          version: status.hostVersion,
                                      })
                            }
                        />
                    </View>
                    {status.usingPatch ? (
                        <Text size="sm" color="textSecondary">
                            {t('hotUpdate.patchNote')}
                        </Text>
                    ) : null}
                </View>

                {available ? (
                    <View style={[styles.card, { borderColor: colors.border }]}>
                        <Text weight="medium">
                            {t('hotUpdate.available', {
                                version: available.version,
                            })}
                        </Text>
                        {available.notes ? (
                            <Text size="sm" color="textSecondary">
                                {t('hotUpdate.notes', {
                                    notes: available.notes,
                                })}
                            </Text>
                        ) : null}
                        <Button
                            size="sm"
                            variant="filled"
                            disabled={busy}
                            onPress={() => {
                                onApplyOnline().catch(() => {});
                            }}
                        >
                            {busy
                                ? t('hotUpdate.applying')
                                : t('hotUpdate.apply')}
                        </Button>
                    </View>
                ) : null}

                <View style={styles.actions}>
                    <Button
                        size="sm"
                        variant="outline"
                        disabled={busy || checking || !hotUpdate.available}
                        onPress={() => {
                            onCheck().catch(() => {});
                        }}
                    >
                        {checking
                            ? t('hotUpdate.checking')
                            : t('hotUpdate.check')}
                    </Button>
                    <Button
                        size="sm"
                        variant="outline"
                        disabled={busy || checking || !hotUpdate.available}
                        onPress={() => {
                            onImportLocal().catch(() => {});
                        }}
                    >
                        {t('hotUpdate.importLocal')}
                    </Button>
                    {status.usingPatch ? (
                        <Button
                            size="sm"
                            variant="outline"
                            disabled={busy || checking}
                            onPress={() => {
                                onRollback().catch(() => {});
                            }}
                        >
                            {t('hotUpdate.rollback')}
                        </Button>
                    ) : null}
                    {needRestart ? (
                        <Button
                            size="sm"
                            variant="filled"
                            onPress={() => hotUpdate.restart()}
                        >
                            {t('hotUpdate.restart')}
                        </Button>
                    ) : null}
                </View>
            </ScrollView>
        </View>
    );
}

export const showHotUpdatePanel = definePanel<void, void>(HotUpdatePanelView);

const styles = StyleSheet.create({
    root: { flexGrow: 1, flexShrink: 1 },
    header: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: space.sm,
        paddingHorizontal: space.lg,
        paddingBottom: space.md,
    },
    headerText: { flex: 1, gap: space.xs },
    content: {
        gap: space.sm,
        paddingHorizontal: space.lg,
        paddingBottom: space.lg,
    },
    card: {
        gap: space.xs,
        padding: space.md,
        borderRadius: radius.md,
        borderWidth: borderWidth.hairline,
    },
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: space.sm,
    },
    actions: { gap: space.xs },
});
