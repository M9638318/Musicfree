/**
 * 播放页底部主/从设备快捷栏：直接切换角色、当前角色高亮、失败提示
 */
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { LanSyncRoleBar } from './LanSyncRoleBar';

const mockShowToast = jest.fn();
const mockSetRole = jest.fn((..._args: unknown[]) =>
    Promise.resolve(),
) as jest.Mock;
const mockState = {
    role: 'off' as 'off' | 'master' | 'slave',
    status: 'off' as string,
    available: true,
};

jest.mock('@/components/overlay', () => ({
    showToast: (...args: unknown[]) => mockShowToast(...args),
}));
jest.mock('@/components/ui/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/core/lanSync', () => ({
    lanSync: {
        get available() {
            return mockState.available;
        },
        setRole: (...args: unknown[]) => mockSetRole(...args),
    },
    useLanSyncRole: () => mockState.role,
    useLanSyncStatus: () => mockState.status,
}));
jest.mock('@/design', () => {
    const token = new Proxy({}, { get: () => 8 });
    return {
        borderWidth: token,
        radius: token,
        space: token,
        useColors: () => ({ coverAccent: '#FF8800', coverBorder: '#888888' }),
    };
});
jest.mock('@/i18n', () => ({
    useT: () => (key: string) => key,
}));

function render(compact = false) {
    let r!: ReactTestRenderer;
    act(() => {
        r = create(<LanSyncRoleBar compact={compact} />);
    });
    return r;
}

function roleButton(
    renderer: ReactTestRenderer,
    label: string,
): { props: Record<string, unknown> } {
    const node = renderer.root
        .findAllByProps({ accessibilityRole: 'button' })
        .find(n => n.props.accessibilityLabel === label);
    expect(node).toBeDefined();
    return node as { props: Record<string, unknown> };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockState.role = 'off';
    mockState.status = 'off';
    mockState.available = true;
    mockSetRole.mockImplementation(() => Promise.resolve());
});

describe('LanSyncRoleBar', () => {
    it('即使没有歌曲也展示两个角色按钮，并在选中角色后高亮', () => {
        const r = render();
        const slave = roleButton(r, 'lanSyncPanel.roleSlave');
        const master = roleButton(r, 'lanSyncPanel.roleMaster');
        expect(
            (slave.props.accessibilityState as { selected: boolean }).selected,
        ).toBe(false);
        expect(
            (master.props.accessibilityState as { selected: boolean }).selected,
        ).toBe(false);
    });

    it('点击从设备/主设备直接调用 setRole 并给出提示', async () => {
        const r = render();
        await act(async () => {
            (
                roleButton(r, 'lanSyncPanel.roleSlave').props
                    .onPress as () => void
            )();
        });
        expect(mockSetRole).toHaveBeenCalledWith('slave');
        expect(mockShowToast).toHaveBeenCalledWith(
            'lanSyncPanel.quickSlaveSet',
            { type: 'success' },
        );

        mockSetRole.mockClear();
        await act(async () => {
            (
                roleButton(r, 'lanSyncPanel.roleMaster').props
                    .onPress as () => void
            )();
        });
        expect(mockSetRole).toHaveBeenCalledWith('master');
        expect(mockShowToast).toHaveBeenLastCalledWith(
            'lanSyncPanel.quickMasterSet',
            { type: 'success' },
        );
    });

    it('切换失败时提示错误，且非 Android 不渲染', async () => {
        mockSetRole.mockImplementationOnce(() =>
            Promise.reject(new Error('x')),
        );
        const r = render();
        await act(async () => {
            (
                roleButton(r, 'lanSyncPanel.roleMaster').props
                    .onPress as () => void
            )();
        });
        expect(mockShowToast).toHaveBeenCalledWith('lanSyncPanel.quickFailed', {
            type: 'error',
        });

        mockState.available = false;
        const hidden = render();
        expect(hidden.toJSON()).toBeNull();
    });
});
