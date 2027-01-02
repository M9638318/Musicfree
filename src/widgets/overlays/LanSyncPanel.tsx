/**
 * 局域网多设备同步播放面板：
 * 选择本机角色（关闭 / 主设备 / 从设备），查看同一局域网内发现的其它设备，
 * 主设备可把任意从设备提拔为主、并统一控制播放与媒体音量。
 */
import { useCallback, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { definePanel, showToast } from '@/components/overlay';
import { Button } from '@/components/ui/Button';
import { ChipRow } from '@/components/ui/ChipRow';
import { ContentUnavailable } from '@/components/ui/ContentUnavailable';
import { Icon } from '@/components/ui/Icon';
import { Tag } from '@/components/ui/Tag';
import { Text } from '@/components/ui/Text';
import {
    lanSync,
    useLanSyncClockOffsetMs,
    useLanSyncLanAvailable,
    useLanSyncLastDriftMs,
    useLanSyncLocalName,
    useLanSyncPeers,
    useLanSyncRole,
    useLanSyncSlaveCount,
    useLanSyncStatus,
} from '@/core/lanSync';
import { borderWidth, layout, radius, space, useColors } from '@/design';
import { useT } from '@/i18n';

import type { OverlayProps } from '@/components/overlay';

function LanSyncPanelView({ close }: OverlayProps<void, void>) {
    const t = useT();
    const colors = useColors();
    const role = useLanSyncRole();
    const status = useLanSyncStatus();
    const peers = useLanSyncPeers();
    const slaveCount = useLanSyncSlaveCount();
    const lanAvailable = useLanSyncLanAvailable();
    const driftMs = useLanSyncLastDriftMs();
    const clockOffsetMs = useLanSyncClockOffsetMs();
    const localName = useLanSyncLocalName();
    const [busy, setBusy] = useState(false);

    const roleItems = useMemo(
        () => [
            { key: 'off', label: t('lanSyncPanel.roleOff') },
            { key: 'master', label: t('lanSyncPanel.roleMaster') },
            { key: 'slave', label: t('lanSyncPanel.roleSlave') },
        ],
        [t],
    );

    const masterPeer = useMemo(
        () => peers.find(p => p.role === 'master'),
        [peers],
    );

    const onRole = useCallback(
        async (key: string) => {
            if (busy) {
                return;
            }
            setBusy(true);
            try {
                await lanSync.setRole(key as 'off' | 'master' | 'slave');
            } finally {
                setBusy(false);
            }
        },
        [busy],
    );

    const onPromote = useCallback(
        async (peerId: string) => {
            if (busy) {
                return;
            }
            setBusy(true);
            try {
                await lanSync.promotePeer(peerId);
                showToast(t('lanSyncPanel.promoted'), { type: 'success' });
            } catch {
                showToast(t('lanSyncPanel.promoteFailed'), { type: 'error' });
            } finally {
                setBusy(false);
            }
        },
        [busy, t],
    );

    const statusText = (() => {
        if (role === 'off') {
            return t('lanSyncPanel.statusOff');
        }
        if (status === 'starting') {
            return t('lanSyncPanel.starting');
        }
        if (status === 'error') {
            return t('lanSyncPanel.error');
        }
        if (role === 'master') {
            return t('lanSyncPanel.statusMaster', { count: slaveCount });
        }
        return t('lanSyncPanel.statusSlave', {
            name: masterPeer?.name ?? t('lanSyncPanel.waitingMaster'),
        });
    })();

    return (
        <View style={styles.root}>
            <View style={styles.header}>
                <View style={styles.headerText}>
                    <Text size="xl" weight="bold" numberOfLines={1}>
                        {t('lanSyncPanel.title')}
                    </Text>
                    <Text size="sm" color="textSecondary">
                        {t('lanSyncPanel.hint')}
                    </Text>
                </View>
                <Button size="sm" variant="ghost" onPress={close}>
                    {t('common.close')}
                </Button>
            </View>

            <ScrollView contentContainerStyle={styles.content}>
                {!lanAvailable ? (
                    <View style={styles.warn}>
                        <Icon name="triangle-alert" size="sm" color="warning" />
                        <Text size="sm" color="warning">
                            {t('lanSyncPanel.noLan')}
                        </Text>
                    </View>
                ) : null}

                <Text size="sm" weight="medium" color="textSecondary">
                    {t('lanSyncPanel.roleTitle')}
                </Text>
                <ChipRow
                    items={roleItems}
                    activeKey={role}
                    onSelect={key => {
                        onRole(key).catch(() => {});
                    }}
                />

                <View style={[styles.card, { borderColor: colors.border }]}>
                    <Text weight="medium">{statusText}</Text>
                    <Text size="sm" color="textSecondary">
                        {t('lanSyncPanel.localName', {
                            name: localName || t('media.unknownTitle'),
                        })}
                    </Text>
                    {role === 'slave' && clockOffsetMs == null ? (
                        <Text size="sm" color="textSecondary">
                            {t('lanSyncPanel.clockSyncing')}
                        </Text>
                    ) : null}
                    {role === 'slave' && clockOffsetMs != null ? (
                        <Text size="sm" color="textSecondary">
                            {t('lanSyncPanel.clockSynced', {
                                offset: Math.abs(Math.round(clockOffsetMs)),
                            })}
                        </Text>
                    ) : null}
                    {(role === 'slave' || role === 'master') &&
                    driftMs != null ? (
                        <Text size="sm" color="textSecondary">
                            {t('lanSyncPanel.drift', {
                                ms: Math.abs(Math.round(driftMs)),
                            })}
                        </Text>
                    ) : null}
                    {role !== 'off' ? (
                        <Text size="sm" color="textSecondary">
                            {t('lanSyncPanel.volumeHint')}
                        </Text>
                    ) : null}
                </View>

                <Text size="sm" weight="medium" color="textSecondary">
                    {t('lanSyncPanel.devicesTitle')}
                </Text>
                {peers.length === 0 ? (
                    <ContentUnavailable
                        icon="smartphone"
                        title={t('lanSyncPanel.noPeers')}
                        description={t('lanSyncPanel.noPeersHint')}
                    />
                ) : (
                    <View style={styles.list}>
                        {peers.map(peer => (
                            <View
                                key={peer.id}
                                style={[
                                    styles.row,
                                    { borderColor: colors.border },
                                ]}
                            >
                                <View style={styles.rowText}>
                                    <Text weight="medium" numberOfLines={1}>
                                        {peer.name}
                                    </Text>
                                    <Text
                                        size="sm"
                                        color="textSecondary"
                                        numberOfLines={1}
                                    >
                                        {peer.address}
                                    </Text>
                                </View>
                                <Tag
                                    label={
                                        peer.role === 'master'
                                            ? t('lanSyncPanel.masterTag')
                                            : peer.role === 'slave'
                                            ? t('lanSyncPanel.slaveTag')
                                            : t('lanSyncPanel.offTag')
                                    }
                                />
                                {role === 'master' && peer.role === 'slave' ? (
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        disabled={busy}
                                        onPress={() => {
                                            onPromote(peer.id).catch(() => {});
                                        }}
                                    >
                                        {t('lanSyncPanel.promote')}
                                    </Button>
                                ) : null}
                            </View>
                        ))}
                    </View>
                )}

                <Text size="sm" color="textSecondary">
                    {t('lanSyncPanel.requirements')}
                </Text>
            </ScrollView>
        </View>
    );
}

export const showLanSyncPanel = definePanel<void, void>(LanSyncPanelView);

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
    warn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        padding: space.sm,
        borderRadius: radius.sm,
        borderWidth: borderWidth.hairline,
    },
    card: {
        gap: space.xs,
        padding: space.md,
        borderRadius: radius.md,
        borderWidth: borderWidth.hairline,
    },
    list: { gap: space.xs },
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        paddingVertical: space.sm,
        paddingHorizontal: space.sm,
        borderRadius: radius.sm,
        borderWidth: borderWidth.hairline,
        minHeight: layout.hitTarget,
    },
    rowText: { flex: 1, gap: 2 },
    foot: { paddingTop: space.xs },
});
