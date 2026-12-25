import { buildTrackMatch, normalizeMusicText, scoreMusicCandidate } from './matching';

import type { MusicItem } from '@/types';
import type { PlaylistTextTrack } from './parse';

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
        expect(scoreMusicCandidate(track, music({ artist: '林俊杰' }))).toBeLessThan(0.82);
    });

    it('automatically selects a high-confidence result', () => {
        const result = buildTrackMatch(track, [music()]);
        expect(result.status).toBe('matched');
        expect(result.selected?.id).toBe('1');
    });

    it('leaves ambiguous results for manual confirmation', () => {
        const result = buildTrackMatch(track, [music({ artist: '林俊杰', album: '' })]);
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
});
