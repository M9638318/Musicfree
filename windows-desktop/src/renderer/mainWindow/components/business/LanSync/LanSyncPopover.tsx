// ============================================================================
// LanSyncPopover — 「局域网同步」按钮与面板（底部播放栏、播放详情页共用）
// ============================================================================
//
// 面板：本机身份 + 局域网状态；三选一角色（不同步 / 主设备 / 从设备）；
// 主设备显示已连从设备数与从设备偏差，从设备显示时钟校准状态与实时偏差；
// 底部列出局域网内发现的设备。面板从按钮上方弹出、右边与按钮对齐。

import { memo, useCallback, useEffect, useRef } from 'react';
import { useAtomValue } from 'jotai';
import { Loader2, MonitorSmartphone, Radio } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@common/cn';
import {
    lanSync,
    useLanSyncClockOffsetMs,
    useLanSyncLastDriftMs,
    useLanSyncLanAvailable,
    useLanSyncLocalName,
    useLanSyncPeers,
    useLanSyncRole,
    useLanSyncSlaveCount,
    useLanSyncStatus,
    type LanSyncRole,
} from '@renderer/mainWindow/core/lanSync';
import { fullscreenPlayerOpenAtom } from '../../layout/FullscreenPlayer/fullscreenPlayerState';
import {
    lanSyncPopoverOwnerAtom,
    setLanSyncPopoverOpen,
    type LanSyncPopoverOwner,
} from './lanSyncPopoverState';
import './lanSyncPopover.scss';

const ROLE_OPTIONS: { role: LanSyncRole; labelKey: string; descKey: string }[] = [
    { role: 'off', labelKey: 'lanSync.role.off', descKey: 'lanSync.role.off_desc' },
    { role: 'master', labelKey: 'lanSync.role.master', descKey: 'lanSync.role.master_desc' },
    { role: 'slave', labelKey: 'lanSync.role.slave', descKey: 'lanSync.role.slave_desc' },
];

/** 面板主体：角色选择 + 状态 + 设备列表 */
function LanSyncPanelBody() {
    const { t } = useTranslation();
    const role = useLanSyncRole();
    const status = useLanSyncStatus();
    const lanAvailable = useLanSyncLanAvailable();
    const localName = useLanSyncLocalName();
    const slaveCount = useLanSyncSlaveCount();
    const lastDriftMs = useLanSyncLastDriftMs();
    const clockOffsetMs = useLanSyncClockOffsetMs();
    const peers = useLanSyncPeers();

    return (
        <>
            <div className="l-lan-sync-popover__header">
                <MonitorSmartphone size={14} />
                <span className="l-lan-sync-popover__device" title={localName}>
                    {localName || t('lanSync.self')}
                </span>
                <span
                    className={cn('l-lan-sync-popover__lan', lanAvailable ? 'is-ok' : 'is-bad')}
                    title={lanAvailable ? t('lanSync.lan_available') : t('lanSync.lan_unavailable')}
                />
            </div>

            <div role="menu" aria-label={t('lanSync.title')}>
                {ROLE_OPTIONS.map((option) => {
                    const checked = role === option.role;
                    return (
                        <button
                            key={option.role}
                            type="button"
                            role="menuitemradio"
                            aria-checked={checked}
                            tabIndex={checked ? 0 : -1}
                            className={cn('l-lan-sync-popover__option', checked && 'is-checked')}
                            disabled={status === 'starting'}
                            onClick={() => {
                                if (!checked) {
                                    lanSync.setRole(option.role).catch(() => {});
                                }
                            }}
                        >
                            <span className="l-lan-sync-popover__option-main">
                                {option.role !== 'off' && (
                                    <Radio size={14} className="l-lan-sync-popover__option-icon" />
                                )}
                                {t(option.labelKey)}
                            </span>
                            <span className="l-lan-sync-popover__option-desc">
                                {t(option.descKey)}
                            </span>
                        </button>
                    );
                })}
            </div>

            <div className="l-lan-sync-popover__divider" />

            <div className="l-lan-sync-popover__status">
                {status === 'starting' && (
                    <div className="l-lan-sync-popover__status-row">
                        <Loader2 size={13} className="l-lan-sync-popover__spinner" />
                        {t('lanSync.connecting')}
                    </div>
                )}
                {status === 'error' && (
                    <div className="l-lan-sync-popover__status-row is-error">
                        {t('lanSync.error')}
                    </div>
                )}
                {status === 'ready' && role === 'master' && (
                    <>
                        <div className="l-lan-sync-popover__status-row">
                            {t('lanSync.master_status', { count: slaveCount })}
                        </div>
                        <div className="l-lan-sync-popover__status-row">
                            {lastDriftMs == null
                                ? t('lanSync.master_wait_ack')
                                : t('lanSync.drift', { ms: lastDriftMs })}
                        </div>
                    </>
                )}
                {status === 'ready' && role === 'slave' && (
                    <>
                        <div className="l-lan-sync-popover__status-row">
                            {clockOffsetMs == null
                                ? t('lanSync.slave_clock_syncing')
                                : t('lanSync.slave_clock_synced', { ms: clockOffsetMs })}
                        </div>
                        <div className="l-lan-sync-popover__status-row">
                            {lastDriftMs == null
                                ? t('lanSync.slave_wait_master')
                                : t('lanSync.drift', { ms: lastDriftMs })}
                        </div>
                    </>
                )}
                {status === 'ready' && role === 'off' && (
                    <div className="l-lan-sync-popover__status-row">
                        {t('lanSync.role.off_desc')}
                    </div>
                )}
            </div>

            <div className="l-lan-sync-popover__divider" />
            <div className="l-lan-sync-popover__section-title">
                {t('lanSync.peers_title', { count: peers.length })}
            </div>
            {peers.length === 0 ? (
                <div className="l-lan-sync-popover__no-peers">{t('lanSync.no_peers')}</div>
            ) : (
                <div className="l-lan-sync-popover__peers">
                    {peers.map((peer) => (
                        <div key={peer.id} className="l-lan-sync-popover__peer">
                            <span className="l-lan-sync-popover__peer-name" title={peer.name}>
                                {peer.name}
                            </span>
                            <span className="l-lan-sync-popover__peer-role">
                                {t(
                                    peer.role === 'master'
                                        ? 'lanSync.peer_role.master'
                                        : peer.role === 'slave'
                                          ? 'lanSync.peer_role.slave'
                                          : 'lanSync.peer_role.off',
                                )}
                            </span>
                        </div>
                    ))}
                </div>
            )}
        </>
    );
}

const LanSyncPopover = memo(function LanSyncPopover({ owner }: { owner: LanSyncPopoverOwner }) {
    const { t } = useTranslation();
    const role = useLanSyncRole();
    const open = useAtomValue(lanSyncPopoverOwnerAtom) === owner;
    // 所在界面是否在前台：详情页打开时主界面底栏被盖住；详情页关闭后有约 0.5 秒退场动画，组件还挂着
    const fullscreenOpen = useAtomValue(fullscreenPlayerOpenAtom);
    const visible = owner === 'fullscreen' ? fullscreenOpen : !fullscreenOpen;
    const triggerRef = useRef<HTMLButtonElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);

    const setOpen = useCallback((next: boolean) => setLanSyncPopoverOpen(owner, next), [owner]);

    useEffect(() => {
        if (visible) return;
        setOpen(false);
    }, [visible, setOpen]);
    useEffect(
        () => () => {
            setOpen(false);
        },
        [setOpen],
    );

    // 点面板和按钮以外的地方关闭；延迟绑定，避免打开面板的那次点击立刻把它关掉
    useEffect(() => {
        if (!open) return;
        const onMouseDown = (e: MouseEvent) => {
            const target = e.target as Node;
            if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
            setOpen(false);
        };
        const onKeyDown = (e: globalThis.KeyboardEvent) => {
            if (e.key === 'Escape') setOpen(false);
        };
        const timer = setTimeout(() => document.addEventListener('mousedown', onMouseDown), 0);
        window.addEventListener('keydown', onKeyDown);
        return () => {
            clearTimeout(timer);
            document.removeEventListener('mousedown', onMouseDown);
            window.removeEventListener('keydown', onKeyDown);
        };
    }, [open, setOpen]);

    return (
        <div className="l-lan-sync-popover">
            <button
                ref={triggerRef}
                type="button"
                className={cn(
                    'l-player-bar__ctrl-btn',
                    role !== 'off' && 'is-active',
                    open && 'is-open',
                )}
                aria-haspopup="dialog"
                aria-expanded={open}
                aria-label={t('lanSync.title')}
                title={t('lanSync.title')}
                onClick={() => {
                    if (visible) setOpen(!open);
                }}
            >
                <MonitorSmartphone size={15} />
            </button>
            {open && (
                <div
                    ref={panelRef}
                    className="l-lan-sync-popover__panel"
                    role="dialog"
                    aria-label={t('lanSync.title')}
                >
                    <LanSyncPanelBody />
                </div>
            )}
        </div>
    );
});

export default LanSyncPopover;
