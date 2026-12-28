/**
 * 搜索歌词面板点「目标歌自身」时：应清掉手动关联/编辑恢复默认歌词，而不是报「不能关联到自身」；
 * 点其它结果仍走关联流程；恢复失败提示失败且不关面板
 */
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { showLyricSearchPanel } from './LyricSearchPanel';

import type { LyricItem, MusicItem } from '@/types';

const mockResetLyric = jest.fn((..._args: unknown[]) => Promise.resolve());
const mockAssociateLyric = jest.fn((..._args: unknown[]) =>
    Promise.resolve(true),
);
const mockShowToast = jest.fn();
const mockClose = jest.fn();
const mockSourcePlugin = {
    platform: '示例源',
    supportedMethods: new Set(['search', 'getLyric']),
};
let mockItems: LyricItem[] = [];

jest.mock('@tanstack/react-query', () => ({
    useInfiniteQuery: () => ({
        data: { pages: [{ data: mockItems, isEnd: true }] },
        isLoading: false,
        isError: false,
        hasNextPage: false,
        isFetchingNextPage: false,
        isFetchNextPageError: false,
        fetchNextPage: jest.fn(),
        refetch: jest.fn(),
    }),
}));
jest.mock('@/components/overlay', () => ({
    definePanel: (view: unknown) => view,
    showToast: (...args: unknown[]) => mockShowToast(...args),
    useOverlayStatus: () => ({}),
}));
jest.mock('@/components/ui/Box', () => ({ Box: 'Box' }));
jest.mock('@/components/ui/Button', () => ({ Button: 'Button' }));
jest.mock('@/components/ui/ChipRow', () => ({ ChipRow: 'ChipRow' }));
jest.mock('@/components/ui/ContentUnavailable', () => ({
    ContentUnavailable: 'ContentUnavailable',
}));
jest.mock('@/components/ui/IconButton', () => ({
    IconButton: 'IconButton',
    iconButtonEdgeInset: (v: number) => v,
}));
jest.mock('@/components/ui/Input', () => ({ Input: 'Input' }));
jest.mock('@/components/ui/ListItem', () => ({ ListItem: 'ListItem' }));
jest.mock('@/components/ui/MediaList', () => ({
    MediaList: ({
        data,
        renderItem,
    }: {
        data: LyricItem[];
        renderItem: (arg: { item: LyricItem }) => React.ReactNode;
    }) => {
        const ReactLib = require('react');
        return data.map(item => (
            <ReactLib.Fragment key={item.id}>
                {renderItem({ item })}
            </ReactLib.Fragment>
        ));
    },
}));
jest.mock('@/components/ui/Spinner', () => ({ Spinner: 'Spinner' }));
jest.mock('@/components/ui/Tag', () => ({ Tag: 'Tag' }));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/core/lyric', () => ({
    lyric: {
        resetLyric: (...args: unknown[]) => mockResetLyric(...args),
        associateLyric: (...args: unknown[]) => mockAssociateLyric(...args),
    },
}));
jest.mock('@/core/plugin', () => ({
    useSearchablePlugins: () => [mockSourcePlugin],
    pluginQueryKey: (...args: unknown[]) => args.join(':'),
}));
jest.mock('@/design', () => {
    const token = new Proxy({}, { get: () => 8 });
    return {
        iconButtonEdgeInset: (v: number) => v,
        layout: token,
        space: token,
    };
});
jest.mock('@/hooks/useOrientation', () => ({
    useOrientation: () => 'portrait',
}));
jest.mock('@/i18n', () => ({ useT: () => (key: string) => key }));

const Panel = showLyricSearchPanel as unknown as React.ComponentType<
    Record<string, unknown>
>;

const TARGET: MusicItem = {
    platform: '示例源',
    id: 'same',
    title: '同一首歌',
    artist: '某歌手',
    album: '某专辑',
    artwork: '',
    duration: 200,
};
const OTHER: LyricItem = {
    platform: '示例源',
    id: 'other',
    title: '另一版本',
    artist: '某歌手',
    album: '某专辑',
    artwork: '',
    duration: 200,
};

function render(items: LyricItem[]) {
    mockItems = items;
    let r!: ReactTestRenderer;
    act(() => {
        r = create(<Panel payload={{ item: TARGET }} close={mockClose} />);
    });
    return r;
}

function pressRow(renderer: ReactTestRenderer, index: number) {
    const rows = renderer.root.findAllByType('ListItem' as never);
    expect(rows[index]).toBeDefined();
    act(() => {
        (rows[index]!.props as { onPress: () => void }).onPress();
    });
}

beforeEach(() => {
    jest.clearAllMocks();
    mockResetLyric.mockResolvedValue(undefined);
    mockAssociateLyric.mockResolvedValue(true);
});

describe('LyricSearchPanel 自结果处理', () => {
    it('点目标歌自身时恢复默认歌词，不弹自关联错误', async () => {
        const renderer = render([TARGET, OTHER]);
        const first = renderer.root.findAllByType('ListItem' as never)[0]!;
        expect(first.props.accessibilityLabel).toBe(
            'lyricSearchPanel.a11y.restoreDefault',
        );
        let titleRenderer!: ReactTestRenderer;
        act(() => {
            titleRenderer = create(first.props.title as React.ReactElement);
        });
        expect(
            titleRenderer.root
                .findAllByType('Tag' as never)
                .some(
                    tag =>
                        tag.props.label === 'lyricSearchPanel.defaultLyricTag',
                ),
        ).toBe(true);
        await act(async () => {
            pressRow(renderer, 0);
        });
        expect(mockResetLyric).toHaveBeenCalledWith(TARGET);
        expect(mockAssociateLyric).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith(
            'musicDetail.restoreDefaultLyricSuccess',
            { type: 'success' },
        );
        expect(mockClose).toHaveBeenCalledTimes(1);
    });

    it('点其它结果仍走关联流程', async () => {
        const renderer = render([TARGET, OTHER]);
        await act(async () => {
            pressRow(renderer, 1);
        });
        expect(mockAssociateLyric).toHaveBeenCalledWith(TARGET, OTHER);
        expect(mockResetLyric).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith(
            'lyricSearchPanel.associateSuccess',
            { type: 'success' },
        );
        expect(mockClose).toHaveBeenCalledTimes(1);
    });

    it('恢复默认歌词失败时提示失败并保留面板', async () => {
        mockResetLyric.mockRejectedValueOnce(new Error('write failed'));
        const renderer = render([TARGET]);
        await act(async () => {
            pressRow(renderer, 0);
        });
        expect(mockShowToast).toHaveBeenCalledWith('feedback.operationFailed', {
            type: 'error',
        });
        expect(mockClose).not.toHaveBeenCalled();
    });
});
