import {
    buildTrackMatch,
    matchPlaylistTracks,
    normalizeMusicText,
    scoreMusicCandidate,
} from './matching';

import type { PlaylistTextTrack } from './parse';
import type { Plugin } from '@/core/plugin';
import type { MusicItem } from '@/types';

const track: PlaylistTextTrack = {
    lineNumber: 1,
    title: '晴天',
    artist: '周杰伦',
    album: '叶惠美',
};

function music(patch: Partial<MusicItem> = {}): MusicItem {
    return {
        platform: 'test',
        id: '1',
        title: '晴天',
        artist: '周杰伦',
        album: '叶惠美',
        artwork: '',
        duration: 0,
        ...patch,
    };
}

describe('playlist text matching', () => {
    it('normalizes full-width characters and punctuation', () => {
        expect(normalizeMusicText(' Ｓｕｎｎｙ－晴天！ ')).toBe('sunny晴天');
    });

    it('gives a high score to matching title, artist and album', () => {
        expect(scoreMusicCandidate(track, music())).toBe(1);
    });

    it('penalizes a different artist', () => {
        expect(
            scoreMusicCandidate(track, music({ artist: '林俊杰' })),
        ).toBeLessThan(0.82);
    });

    it('automatically selects a high-confidence result', () => {
        const result = buildTrackMatch(track, [music()]);
        expect(result.status).toBe('matched');
        expect(result.selected?.id).toBe('1');
    });

    it('leaves ambiguous results for manual confirmation', () => {
        const result = buildTrackMatch(track, [
            music({ artist: '林俊杰', album: '' }),
        ]);
        expect(result.status).toBe('review');
        expect(result.selected).toBeUndefined();
    });

    it('does not auto-pick same-title songs with different artists when the TXT omits the artist', () => {
        const titleOnly = { ...track, artist: undefined, album: undefined };
        const result = buildTrackMatch(titleOnly, [
            music({ id: '1', artist: '周杰伦', album: '' }),
            music({ id: '2', artist: '林俊杰', album: '' }),
        ]);
        expect(result.status).toBe('review');
        expect(result.selected).toBeUndefined();
    });

    it('resumes from initial results and only searches unfinished tracks', async () => {
        const second: PlaylistTextTrack = {
            lineNumber: 2,
            title: '稻香',
            artist: '周杰伦',
        };
        const search = jest.fn(async (query: string) => ({
            data: [
                music({
                    id: query.includes('稻香') ? '2' : '1',
                    title: query.includes('稻香') ? '稻香' : '晴天',
                }),
            ],
        }));
        const plugin = { methods: { search } } as unknown as Plugin;
        const existing = buildTrackMatch(track, [music()]);
        const progress: number[] = [];

        const results = await matchPlaylistTracks(
            [track, second],
            [plugin],
            completed => progress.push(completed),
            [existing],
        );

        expect(search).toHaveBeenCalledTimes(1);
        expect(results[0]).toBe(existing);
        expect(results[1]?.selected?.id).toBe('2');
        expect(progress).toEqual([2]);
    });
});
