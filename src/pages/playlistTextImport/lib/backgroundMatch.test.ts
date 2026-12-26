import type { Plugin } from '@/core/plugin';
import type { MusicItem } from '@/types';

let mockData = new Map<string, string>();
let mockPlugins: Plugin[] = [];

jest.mock('@/infra/storage', () => ({
    getOrCreateMMKV: () => ({
        getString: (key: string) => mockData.get(key),
        set: (key: string, value: string) => {
            mockData.set(key, value);
        },
        remove: (key: string) => {
            mockData.delete(key);
        },
    }),
    getObject: <T>(_mmkv: unknown, key: string): T | undefined => {
        const raw = mockData.get(key);
        return raw ? (JSON.parse(raw) as T) : undefined;
    },
    setObject: (_mmkv: unknown, key: string, value: unknown) => {
        if (value === undefined) {
            mockData.delete(key);
        } else {
            mockData.set(key, JSON.stringify(value));
        }
        return true;
    },
}));

jest.mock('@/components/overlay', () => ({
    showToast: jest.fn(),
}));

jest.mock('@/i18n', () => ({
    t: (key: string) => key,
}));

jest.mock('@/core/plugin', () => ({
    pluginManager: {
        getSearchablePlugins: () => mockPlugins,
    },
}));

const firstTrack = { lineNumber: 1, title: '晴天', artist: '周杰伦' };
const secondTrack = { lineNumber: 2, title: '稻香', artist: '周杰伦' };

function song(id: string, title: string): MusicItem {
    return {
        platform: 'test',
        id,
        title,
        artist: '周杰伦',
        album: '',
        artwork: '',
        duration: 0,
    };
}

function fakePlugin(): Plugin {
    return {
        methods: {
            search: jest.fn(async (query: string) => ({
                data: [
                    song(
                        query.includes('稻香') ? '2' : '1',
                        query.includes('稻香') ? '稻香' : '晴天',
                    ),
                ],
            })),
        },
    } as unknown as Plugin;
}

describe('playlist text background matching', () => {
    beforeEach(() => {
        mockData = new Map();
        mockPlugins = [fakePlugin()];
        jest.clearAllMocks();
        jest.resetModules();
    });

    it('keeps running after no component is subscribed and persists the result', async () => {
        const manager =
            require('./backgroundMatch') as typeof import('./backgroundMatch');
        manager.prepareFile('songs.txt', [firstTrack, secondTrack]);
        manager.startMatching();

        expect(manager.getMatchState().status).toBe('running');
        await new Promise(resolve => setTimeout(resolve, 0));

        const done = manager.getMatchState();
        expect(done.status).toBe('done');
        expect(done.completed).toBe(2);
        expect(done.results.map(result => result?.selected?.id)).toEqual([
            '1',
            '2',
        ]);
        const { showToast } = require('@/components/overlay') as {
            showToast: jest.Mock;
        };
        expect(showToast).toHaveBeenCalledWith(
            'playlistTextImport.matchCompletedToast',
            expect.objectContaining({ type: 'success' }),
        );
    });

    it('marks an interrupted process as resumable and skips completed tracks', async () => {
        const search = jest.fn(async (query: string) => ({
            data: [
                song(
                    query.includes('稻香') ? '2' : '1',
                    query.includes('稻香') ? '稻香' : '晴天',
                ),
            ],
        }));
        mockPlugins = [{ methods: { search } } as unknown as Plugin];
        mockData.set(
            'backgroundMatch',
            JSON.stringify({
                status: 'running',
                fileName: 'songs.txt',
                tracks: [firstTrack, secondTrack],
                results: [
                    {
                        track: firstTrack,
                        candidates: [],
                        selected: song('1', '晴天'),
                        status: 'matched',
                    },
                    null,
                ],
                completed: 1,
            }),
        );

        const manager =
            require('./backgroundMatch') as typeof import('./backgroundMatch');
        expect(manager.getMatchState().status).toBe('interrupted');
        expect(manager.resumeMatching()).toBe(true);

        await new Promise(resolve => setTimeout(resolve, 0));
        expect(search).toHaveBeenCalledTimes(1);
        expect(manager.getMatchState().status).toBe('done');
        expect(manager.getMatchState().results[1]?.selected?.id).toBe('2');
    });
});
