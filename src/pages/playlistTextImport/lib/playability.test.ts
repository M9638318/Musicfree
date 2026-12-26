import {
    canPlayMusicItem,
    filterPlayableCandidates,
    isTrialMediaSource,
} from './playability';

import type { Plugin } from '@/core/plugin';
import type { MusicItem } from '@/types';

function song(id: string, title: string, platform = 'test'): MusicItem {
    return {
        platform,
        id,
        title,
        artist: 'Artist',
        album: '',
        artwork: '',
        duration: 0,
    };
}

function plugin(
    platform: string,
    getMediaSource: (item: MusicItem) => Promise<{ url?: string } | null>,
): Plugin {
    return {
        platform,
        supportedMethods: new Set(['search', 'getMediaSource']),
        methods: {
            search: jest.fn(),
            getMediaSource,
        },
    } as unknown as Plugin;
}

describe('canPlayMusicItem', () => {
    it('能拿到播放地址时返回 true', async () => {
        const p = plugin('test', async () => ({ url: 'https://ex/a.mp3' }));
        await expect(canPlayMusicItem(song('1', 'A'), [p])).resolves.toBe(true);
    });

    it('取源为空、抛错或超时都按不可播放处理', async () => {
        const empty = plugin('test', async () => null);
        const failed = plugin('test', async () => {
            throw new Error('vip required');
        });
        const hung = plugin('test', () => new Promise(() => undefined));
        await expect(
            canPlayMusicItem(song('1', 'A'), [empty], 20),
        ).resolves.toBe(false);
        await expect(
            canPlayMusicItem(song('1', 'A'), [failed], 20),
        ).resolves.toBe(false);
        await expect(
            canPlayMusicItem(song('1', 'A'), [hung], 20),
        ).resolves.toBe(false);
    });

    it('自带可用音源的候选无需再探测', async () => {
        const getMediaSource = jest.fn();
        const p = plugin('test', getMediaSource);
        const item = {
            ...song('1', 'A'),
            source: { standard: { url: 'https://ex/a.mp3' } },
        };
        await expect(canPlayMusicItem(item, [p])).resolves.toBe(true);
        expect(getMediaSource).not.toHaveBeenCalled();
    });

    it('没有任何取源插件时不误杀候选', async () => {
        const searchOnly = {
            platform: 'test',
            supportedMethods: new Set(['search']),
            methods: { search: jest.fn() },
        } as unknown as Plugin;
        await expect(
            canPlayMusicItem(song('1', 'A'), [searchOnly]),
        ).resolves.toBe(true);
    });
});

describe('filterPlayableCandidates', () => {
    it('剔除不可播候选，保留可播候选供选择', async () => {
        const p = plugin('test', async item =>
            item.id === '1' ? null : { url: `https://ex/${item.id}.mp3` },
        );
        const items = [song('1', 'A'), song('2', 'B'), song('3', 'C')];
        await expect(filterPlayableCandidates(items, [p])).resolves.toEqual([
            song('2', 'B'),
            song('3', 'C'),
        ]);
    });

    it('高分都不可播时会继续查后备候选', async () => {
        const p = plugin('test', async item =>
            item.id === '4' ? { url: 'https://ex/4.mp3' } : null,
        );
        const items = [
            song('1', 'A'),
            song('2', 'B'),
            song('3', 'C'),
            song('4', 'D'),
        ];
        await expect(
            filterPlayableCandidates(items, [p], 3, 20),
        ).resolves.toEqual([song('4', 'D')]);
    });

    it('30 秒试听候选被剔除，保留完整版候选', async () => {
        const p = plugin('test', async item =>
            item.id === '1'
                ? { url: 'https://ex/trial.mp3', size: 480_000 }
                : { url: 'https://ex/full.mp3', size: 3_500_000 },
        );
        const items = [
            { ...song('1', 'A'), duration: 210_000 },
            { ...song('2', 'B'), duration: 210_000 },
        ];
        await expect(filterPlayableCandidates(items, [p])).resolves.toEqual([
            { ...song('2', 'B'), duration: 210_000 },
        ]);
    });
});

describe('isTrialMediaSource', () => {
    const originalFetch = global.fetch;

    afterEach(() => {
        global.fetch = originalFetch;
    });

    it('用 Range 响应估算并识别试听片段', async () => {
        const fetchMock = jest.fn(async () => ({
            status: 206,
            headers: {
                get: (name: string) =>
                    name === 'Content-Range' ? 'bytes 0-0/480000' : null,
            },
            body: undefined,
        }));
        global.fetch = fetchMock as unknown as typeof fetch;

        await expect(
            isTrialMediaSource({ url: 'https://ex/trial.mp3' }, 210_000),
        ).resolves.toBe(true);
        expect(fetchMock).toHaveBeenCalledWith(
            'https://ex/trial.mp3',
            expect.objectContaining({
                headers: expect.objectContaining({ Range: 'bytes=0-0' }),
            }),
        );
    });

    it('完整音频大小放行；不支持 Range 时保守放行', async () => {
        global.fetch = jest.fn(async () => ({
            status: 206,
            headers: {
                get: (name: string) =>
                    name === 'Content-Range' ? 'bytes 0-0/3500000' : null,
            },
            body: undefined,
        })) as unknown as typeof fetch;
        await expect(
            isTrialMediaSource({ url: 'https://ex/full.mp3' }, 210_000),
        ).resolves.toBe(false);

        global.fetch = jest.fn(async () => ({
            status: 200,
            headers: { get: () => null },
            body: undefined,
        })) as unknown as typeof fetch;
        await expect(
            isTrialMediaSource({ url: 'https://ex/unknown.mp3' }, 210_000),
        ).resolves.toBe(false);
    });
});
