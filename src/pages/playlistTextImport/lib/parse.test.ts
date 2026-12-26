import { parsePlaylistText } from './parse';

describe('parsePlaylistText', () => {
    it('parses plain titles, title-artist lines and tab/pipe columns', () => {
        expect(
            parsePlaylistText(
                [
                    '1. 晴天 - 周杰伦',
                    '夜曲|周杰伦|十一月的萧邦',
                    '不能说的秘密\t周杰伦\t不能说的秘密 OST',
                    '稻香,周杰伦,魔杰座',
                ].join('\n'),
            ),
        ).toEqual([
            {
                lineNumber: 1,
                title: '晴天',
                artist: '周杰伦',
                album: undefined,
            },
            {
                lineNumber: 2,
                title: '夜曲',
                artist: '周杰伦',
                album: '十一月的萧邦',
            },
            {
                lineNumber: 3,
                title: '不能说的秘密',
                artist: '周杰伦',
                album: '不能说的秘密 OST',
            },
            { lineNumber: 4, title: '稻香', artist: '周杰伦', album: '魔杰座' },
        ]);
    });

    it('skips empty lines and tabular headers', () => {
        expect(parsePlaylistText('歌名\t歌手\n\n晴天\t周杰伦')).toEqual([
            {
                lineNumber: 3,
                title: '晴天',
                artist: '周杰伦',
                album: undefined,
            },
        ]);
    });

    it('parses key-value rows', () => {
        expect(
            parsePlaylistText('歌名：晴天 歌手：周杰伦 专辑：叶惠美'),
        ).toEqual([
            { lineNumber: 1, title: '晴天', artist: '周杰伦', album: '叶惠美' },
        ]);
    });

    it('supports artist-title lines exported by GoMusic', () => {
        expect(
            parsePlaylistText(
                ['1. 周杰伦 - 晴天', '周杰伦|夜曲|十一月的萧邦'].join('\n'),
                'artist-title',
            ),
        ).toEqual([
            {
                lineNumber: 1,
                title: '晴天',
                artist: '周杰伦',
                album: undefined,
            },
            {
                lineNumber: 2,
                title: '夜曲',
                artist: '周杰伦',
                album: '十一月的萧邦',
            },
        ]);
    });

    it('skips artist-first tabular headers', () => {
        expect(
            parsePlaylistText('歌手\t歌名\n周杰伦\t晴天', 'artist-title'),
        ).toEqual([
            {
                lineNumber: 2,
                title: '晴天',
                artist: '周杰伦',
                album: undefined,
            },
        ]);
    });
});
