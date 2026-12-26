/**
 * allowTrialSwitch：试听片段不是播放错误，即使没开「播放失败时尝试更换音源」也允许跨插件换完整版
 */
import { SourceResolver } from './sourceResolver';

import type { SourceCache } from './sourceCache';
import type { IConfig } from '@/core/config';
import type { IMediaMeta } from '@/core/mediaMeta';
import type { IPluginManager, Plugin } from '@/core/plugin';
import type { MusicItem } from '@/types';

jest.mock('@/native/audioEngine', () => ({
    StreamType: { Progressive: 'progressive', Hls: 'hls', Dash: 'dash' },
}));
jest.mock('@/infra/storage', () => ({
    getOrCreateMMKV: () => ({}),
    getObject: () => undefined,
    setObject: () => true,
}));
jest.mock('@/infra/network', () => ({
    getNetworkClass: async () => 'nonCellular',
    onNetworkClassChange: () => () => undefined,
}));
jest.mock('@dr.pogodin/react-native-fs', () => ({
    exists: async () => false,
}));
jest.mock('@/infra/timer', () => {
    class TimeoutError extends Error {}
    return {
        TimeoutError,
        delay: () => Promise.resolve(),
        withTimeout: <T>(promise: Promise<T>) => promise,
    };
});

const item = {
    platform: 'demo',
    id: 's1',
    title: 't',
    duration: 210_000,
} as MusicItem;

function pluginWith(platform: string, url: string): Plugin {
    return {
        platform,
        supportedMethods: new Set(['search', 'getMediaSource']),
        methods: {
            search: jest.fn().mockResolvedValue({
                data: [{ platform: 'other', id: 'x', title: 't' }],
            }),
            getMediaSource: jest.fn().mockResolvedValue({ url }),
        },
        definition: {},
    } as unknown as Plugin;
}

function createResolver() {
    const origin = pluginWith('demo', 'https://demo/trial.mp3');
    const foreign = pluginWith('other', 'https://other/full.mp3');
    const config = {
        get: (key: string) =>
            key === 'basic.useCelluarNetworkPlay' ? true : undefined,
    } as unknown as IConfig;
    const cache = {
        rememberStreamType: jest.fn(),
        resolveWith: async (
            _key: string,
            factory: () => Promise<{ resolved: unknown } | null>,
        ) => (await factory())?.resolved ?? null,
    } as unknown as SourceCache;
    const resolver = new SourceResolver({
        pluginManager: {
            pickSourcePlugin: () => origin,
            getAll: () => [origin, foreign],
            isEnabled: () => true,
        } as unknown as IPluginManager,
        mediaMeta: { getLocalFiles: () => [] } as unknown as IMediaMeta,
        config,
        cache,
    });
    return { resolver, origin, foreign };
}

describe('SourceResolver allowTrialSwitch', () => {
    it('失败换源开关关闭时仍可跨插件找完整版', async () => {
        const { resolver, origin, foreign } = createResolver();
        expect(resolver.similarFallbackEnabled()).toBe(false);

        const outcome = await resolver.resolve(item, 'standard', {
            allowSimilarFallback: true,
            similarOnly: true,
            allowTrialSwitch: true,
        });

        expect(origin.methods.getMediaSource).not.toHaveBeenCalled();
        expect(foreign.methods.getMediaSource).toHaveBeenCalled();
        expect(outcome).toMatchObject({
            ok: true,
            source: {
                source: { url: 'https://other/full.mp3' },
                approximate: true,
            },
        });
    });

    it('不带 allowTrialSwitch 时不绕过失败换源开关', async () => {
        const { resolver, foreign } = createResolver();

        const outcome = await resolver.resolve(item, 'standard', {
            allowSimilarFallback: true,
            similarOnly: true,
        });

        expect(foreign.methods.getMediaSource).not.toHaveBeenCalled();
        expect(outcome).toEqual({ ok: false, reason: 'unavailable' });
    });
});
