/** 增量更新面板：在线检查 / 安装 / 本地导入 / 回退 / 重启 */
import { getDefaultStore } from 'jotai';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import * as hotUpdateModule from '@/core/hotUpdate';

import { showHotUpdatePanel } from './HotUpdatePanel';

import type { UpdateManifest } from '@/core/hotUpdate';

jest.mock('@/components/overlay', () => ({
    definePanel: (view: unknown) => view,
    showToast: jest.fn(),
}));
jest.mock('@/components/ui/Button', () => ({ Button: 'Button' }));
jest.mock('@/components/ui/Tag', () => ({ Tag: 'Tag' }));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/core/hotUpdate', () => {
    const { atom } = jest.requireActual('jotai');
    class MockHotUpdateError extends Error {
        code: string;
        constructor(code: string, message?: string) {
            super(message ?? code);
            this.code = code;
        }
    }
    return {
        HotUpdateError: MockHotUpdateError,
        hotUpdateStatusAtom: atom({
            hostVersion: 'host-1',
            activeVersion: null,
            activeSha256: null,
            usingPatch: false,
        }),
        hotUpdateAvailableAtom: atom(null),
        hotUpdateBusyAtom: atom(false),
        hotUpdateErrorAtom: atom(null),
        hotUpdate: {
            available: true,
            refreshStatus: jest.fn(async () => {}),
            checkOnline: jest.fn(async () => null),
            downloadAndApply: jest.fn(async () => {}),
            applyLocalFile: jest.fn(async () => {}),
            rollback: jest.fn(async () => {}),
            restart: jest.fn(),
        },
    };
});
jest.mock('@/design', () => {
    const token = new Proxy({}, { get: () => 8 });
    return {
        borderWidth: token,
        radius: token,
        space: token,
        useColors: () => ({ border: '#000' }),
    };
});
jest.mock('@/i18n', () => ({
    useT: () => (key: string, params?: Record<string, unknown>) =>
        `${key}${params ? JSON.stringify(params) : ''}`,
}));

const { showToast: mockShowToast } = jest.requireMock('@/components/overlay');
const {
    hotUpdate,
    HotUpdateError,
    hotUpdateStatusAtom,
    hotUpdateAvailableAtom,
} = hotUpdateModule;
const mockRefreshStatus = hotUpdate.refreshStatus as jest.Mock;
const mockCheckOnline = hotUpdate.checkOnline as jest.Mock;
const mockDownloadAndApply = hotUpdate.downloadAndApply as jest.Mock;
const mockApplyLocalFile = hotUpdate.applyLocalFile as jest.Mock;
const mockRollback = hotUpdate.rollback as jest.Mock;

const availableManifest: UpdateManifest = {
    version: 'js-1.0.8.1',
    minHostVersion: 'host-1',
    sha256: 'a'.repeat(64),
    url: 'https://example.com/p.mfpatch',
    notes: '修复入口',
};

const Panel = showHotUpdatePanel as unknown as React.ComponentType<
    Record<string, unknown>
>;

let current!: ReactTestRenderer;

function render() {
    act(() => {
        current = create(<Panel close={jest.fn()} />);
    });
    return current;
}

function pressButton(r: ReactTestRenderer, label: string) {
    const node = r.root
        .findAllByType('Button' as never)
        .find(n =>
            String((n.props as { children?: unknown }).children).includes(
                label,
            ),
        );
    expect(node).toBeDefined();
    act(() => {
        (node!.props as { onPress: () => void }).onPress();
    });
}

beforeEach(() => {
    jest.clearAllMocks();
    act(() => {
        getDefaultStore().set(hotUpdateStatusAtom, {
            hostVersion: 'host-1',
            activeVersion: null,
            activeSha256: null,
            usingPatch: false,
        });
        getDefaultStore().set(hotUpdateAvailableAtom, null);
    });
});

afterEach(() => {
    act(() => current.unmount());
});

describe('HotUpdatePanel', () => {
    it('展示内置版本并刷新状态', () => {
        const r = render();
        expect(JSON.stringify(r.toJSON())).toContain(
            'hotUpdate.currentBuiltin',
        );
        expect(mockRefreshStatus).toHaveBeenCalledTimes(1);
    });

    it('检查到新补丁后显示下载安装按钮并安装', async () => {
        mockCheckOnline.mockImplementationOnce(async () => {
            getDefaultStore().set(hotUpdateAvailableAtom, availableManifest);
            return availableManifest;
        });
        const r = render();
        await act(async () => {
            pressButton(r, 'hotUpdate.check');
        });
        expect(mockShowToast).toHaveBeenCalledWith(
            'hotUpdate.available{"version":"js-1.0.8.1"}',
        );
        expect(JSON.stringify(r.toJSON())).toContain('hotUpdate.notes');
        await act(async () => {
            pressButton(r, 'hotUpdate.apply');
        });
        expect(mockDownloadAndApply).toHaveBeenCalledWith(availableManifest);
        expect(
            r.root
                .findAllByType('Button' as never)
                .some(
                    n =>
                        (n.props as { children?: unknown }).children ===
                        'hotUpdate.restart',
                ),
        ).toBe(true);
    });

    it('导入本地补丁与回退内置', async () => {
        const r = render();
        await act(async () => {
            pressButton(r, 'hotUpdate.importLocal');
        });
        expect(mockApplyLocalFile).toHaveBeenCalledTimes(1);

        act(() => {
            getDefaultStore().set(hotUpdateStatusAtom, {
                hostVersion: 'host-1',
                activeVersion: 'js-1.0.8.1',
                activeSha256: 'a'.repeat(64),
                usingPatch: true,
            });
        });
        await act(async () => {
            pressButton(r, 'hotUpdate.rollback');
        });
        expect(mockRollback).toHaveBeenCalledTimes(1);
    });

    it('校验失败时展示对应错误文案', async () => {
        mockCheckOnline.mockRejectedValueOnce(new HotUpdateError('sha256'));
        const r = render();
        await act(async () => {
            pressButton(r, 'hotUpdate.check');
        });
        expect(mockShowToast).toHaveBeenCalledWith('hotUpdate.sha256', {
            type: 'error',
        });
    });

    it('网络错误时附带具体原因，便于排查', async () => {
        mockCheckOnline.mockRejectedValueOnce(
            new HotUpdateError('network', 'HTTP 429'),
        );
        const r = render();
        await act(async () => {
            pressButton(r, 'hotUpdate.check');
        });
        expect(mockShowToast).toHaveBeenCalledWith(
            'hotUpdate.networkDetail{"detail":"HTTP 429"}',
            { type: 'error' },
        );
    });
});
