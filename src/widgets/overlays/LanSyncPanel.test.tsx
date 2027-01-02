/**
 * 局域网同步面板：角色切换、设备列表、主设备提拔从设备
 */
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { showLanSyncPanel } from './LanSyncPanel';

const mockShowToast = jest.fn();
const mockSetRole = jest.fn((..._args: unknown[]) => Promise.resolve());
const mockPromotePeer = jest.fn((..._args: unknown[]) => Promise.resolve());
const state = {
    role: 'master' as 'off' | 'master' | 'slave',
    status: 'ready' as string,
    peers: [] as Array<{
        id: string;
        name: string;
        address: string;
        port: number;
        role: string;
        lastSeenMs: number;
    }>,
    slaveCount: 2,
    lanAvailable: true,
    driftMs: null as number | null,
    clockOffsetMs: null as number | null,
    localName: '客厅手机',
};

jest.mock('@/components/overlay', () => ({
    definePanel: (view: unknown) => view,
    showToast: (...args: unknown[]) => mockShowToast(...args),
}));
jest.mock('@/components/ui/Button', () => ({ Button: 'Button' }));
jest.mock('@/components/ui/ChipRow', () => ({ ChipRow: 'ChipRow' }));
jest.mock('@/components/ui/ContentUnavailable', () => ({
    ContentUnavailable: 'ContentUnavailable',
}));
jest.mock('@/components/ui/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@/components/ui/Tag', () => ({ Tag: 'Tag' }));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/core/lanSync', () => ({
    lanSync: {
        setRole: (...args: unknown[]) => mockSetRole(...args),
        promotePeer: (...args: unknown[]) => mockPromotePeer(...args),
    },
    useLanSyncRole: () => state.role,
    useLanSyncStatus: () => state.status,
    useLanSyncPeers: () => state.peers,
    useLanSyncSlaveCount: () => state.slaveCount,
    useLanSyncLanAvailable: () => state.lanAvailable,
    useLanSyncLastDriftMs: () => state.driftMs,
    useLanSyncClockOffsetMs: () => state.clockOffsetMs,
    useLanSyncLocalName: () => state.localName,
}));
jest.mock('@/design', () => {
    const token = new Proxy({}, { get: () => 8 });
    return {
        borderWidth: token,
        layout: token,
        radius: token,
        space: token,
        useColors: () => ({ border: '#000', warning: '#f00' }),
    };
});
jest.mock('@/i18n', () => ({
    useT: () => (key: string, params?: Record<string, unknown>) =>
        `${key}${params ? JSON.stringify(params) : ''}`,
}));

const Panel = showLanSyncPanel as unknown as React.ComponentType<
    Record<string, unknown>
>;

function render() {
    let r!: ReactTestRenderer;
    act(() => {
        r = create(<Panel close={jest.fn()} />);
    });
    return r;
}

function pressWhere(
    renderer: ReactTestRenderer,
    type: string,
    predicate: (props: Record<string, unknown>) => boolean,
) {
    const node = renderer.root
        .findAllByType(type as never)
        .find(n => predicate(n.props as Record<string, unknown>));
    expect(node).toBeDefined();
    act(() => {
        (node!.props as { onPress: () => void }).onPress();
    });
}

beforeEach(() => {
    jest.clearAllMocks();
    state.role = 'master';
    state.status = 'ready';
    state.peers = [];
    state.slaveCount = 2;
    state.lanAvailable = true;
    state.driftMs = null;
    state.clockOffsetMs = null;
});

describe('LanSyncPanel', () => {
    it('切换角色并展示主设备连接数', async () => {
        const r = render();
        expect(JSON.stringify(r.toJSON())).toContain(
            'lanSyncPanel.statusMaster',
        );
        const chipRow = r.root.findByType('ChipRow' as never);
        await act(async () => {
            (chipRow.props as { onSelect: (k: string) => void }).onSelect(
                'slave',
            );
        });
        expect(mockSetRole).toHaveBeenCalledWith('slave');
    });

    it('主设备可把从设备提拔为主设备', async () => {
        state.peers = [
            {
                id: 'p1',
                name: '卧室手机',
                address: '192.168.1.22',
                port: 47821,
                role: 'slave',
                lastSeenMs: 1,
            },
        ];
        const r = render();
        await act(async () => {
            pressWhere(r, 'Button', p => p.children === 'lanSyncPanel.promote');
        });
        expect(mockPromotePeer).toHaveBeenCalledWith('p1');
        expect(mockShowToast).toHaveBeenCalledWith('lanSyncPanel.promoted', {
            type: 'success',
        });
    });

    it('未连 Wi-Fi 时显示提示', () => {
        state.lanAvailable = false;
        const r = render();
        expect(JSON.stringify(r.toJSON())).toContain('lanSyncPanel.noLan');
    });

    it('从设备未校准时提示校准中，校准后显示时差与实测误差', () => {
        state.role = 'slave';
        state.clockOffsetMs = null;
        const before = render();
        expect(JSON.stringify(before.toJSON())).toContain(
            'lanSyncPanel.clockSyncing',
        );
        state.clockOffsetMs = 2_000;
        state.driftMs = 380;
        const after = render();
        const text = JSON.stringify(after.toJSON());
        expect(text).toContain('lanSyncPanel.clockSynced{\\"offset\\":2000}');
        expect(text).toContain('lanSyncPanel.drift{\\"ms\\":380}');
    });

    it('主设备展示从设备回执的实测误差', () => {
        state.role = 'master';
        state.driftMs = 420;
        const r = render();
        expect(JSON.stringify(r.toJSON())).toContain(
            'lanSyncPanel.drift{\\"ms\\":420}',
        );
    });
});
