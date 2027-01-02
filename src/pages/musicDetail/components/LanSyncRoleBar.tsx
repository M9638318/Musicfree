/**
 * 播放页底部的局域网同步角色快捷栏：
 * 不打开设置面板也能直接选择本机是主设备还是从设备（无歌曲时同样可用）。
 * 点击后立即切换并给出提示；完整状态、设备列表与提拔操作仍走三点菜单里的同步面板。
 */
import { memo, useCallback, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { showToast } from '@/components/overlay';
import { Icon } from '@/components/ui/Icon';
import { Text } from '@/components/ui/Text';
import { lanSync, useLanSyncRole, useLanSyncStatus } from '@/core/lanSync';
import { borderWidth, radius, space, useColors } from '@/design';
import { useT } from '@/i18n';
import { colord } from '@/utils/color';

type RoleChoice = 'master' | 'slave';

export interface LanSyncRoleBarProps {
    /** 矮窗口形态：按钮更紧凑，避免挤占内容 */
    compact?: boolean;
}

/** 选中态的淡强调底色：与歌词画布开关同一口径，主题强调色自带透明度时取较小者 */
function selectedFill(accent: string): string {
    const color = colord(accent);
    return color.alpha(Math.min(color.alpha(), 0.16)).toRgbString();
}

export const LanSyncRoleBar = memo(function LanSyncRoleBarBase({
    compact = false,
}: LanSyncRoleBarProps) {
    const t = useT();
    const colors = useColors();
    const role = useLanSyncRole();
    const status = useLanSyncStatus();
    const [busy, setBusy] = useState(false);

    const onPick = useCallback(
        async (next: RoleChoice) => {
            if (busy || (role === next && status !== 'error')) {
                return;
            }
            setBusy(true);
            try {
                await lanSync.setRole(next);
                showToast(
                    next === 'master'
                        ? t('lanSyncPanel.quickMasterSet')
                        : t('lanSyncPanel.quickSlaveSet'),
                    { type: 'success' },
                );
            } catch {
                showToast(t('lanSyncPanel.quickFailed'), { type: 'error' });
            } finally {
                setBusy(false);
            }
        },
        [busy, role, status, t],
    );

    if (!lanSync.available) {
        return null;
    }

    const choice = (next: RoleChoice, label: string) => {
        const selected = role === next;
        return (
            <Pressable
                onPress={() => {
                    onPick(next).catch(() => {});
                }}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ selected, disabled: busy }}
                style={[
                    styles.choice,
                    compact && styles.choiceCompact,
                    selected
                        ? {
                              backgroundColor: selectedFill(colors.coverAccent),
                              borderColor: colors.coverAccent,
                          }
                        : { borderColor: colors.coverBorder },
                    busy && styles.busy,
                ]}
            >
                <Text
                    size="xs"
                    color={selected ? 'coverAccent' : 'coverText'}
                    weight={selected ? 'medium' : 'regular'}
                >
                    {label}
                </Text>
            </Pressable>
        );
    };

    return (
        <View
            style={[styles.row, compact && styles.rowCompact]}
            accessibilityLabel={t('lanSyncPanel.quickTitle')}
        >
            <View style={styles.label}>
                <Icon name="smartphone" size="sm" color="coverTextSecondary" />
                <Text size="xs" color="coverTextSecondary" numberOfLines={1}>
                    {t('lanSyncPanel.quickTitle')}
                </Text>
            </View>
            <View style={styles.choices}>
                {choice('slave', t('lanSyncPanel.roleSlave'))}
                {choice('master', t('lanSyncPanel.roleMaster'))}
            </View>
        </View>
    );
});

const styles = StyleSheet.create({
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: space.sm,
        minHeight: 32,
    },
    rowCompact: {
        minHeight: 28,
    },
    label: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.xs,
        flexShrink: 1,
    },
    choices: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.xs,
    },
    choice: {
        paddingHorizontal: space.md,
        paddingVertical: 5,
        borderRadius: radius.full,
        borderWidth: borderWidth.hairline,
        justifyContent: 'center',
        alignItems: 'center',
    },
    choiceCompact: {
        paddingHorizontal: space.sm,
        paddingVertical: 3,
    },
    busy: {
        opacity: 0.6,
    },
});
