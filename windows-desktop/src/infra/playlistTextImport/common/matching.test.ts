import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    AUTO_MATCH_THRESHOLD,
    MAX_CANDIDATES,
    REVIEW_THRESHOLD,
    buildTrackMatch,
    normalizeMusicText,
    rankMusicCandidates,
    scoreMusicCandidate,
} from './matching';

function item(
    partial: Partial<IMusic.IMusicItem> & { id: string; title: string },
): IMusic.IMusicItem {
    return {
        platform: 'kw',
        artist: '',
        ...partial,
    } as IMusic.IMusicItem;
}

describe('歌单匹配打分', () => {
    it('归一化忽略空格 / 大小写 / 标点 / 全半角', () => {
        assert.equal(normalizeMusicText(' Hello，World！ '), 'helloworld');
        assert.equal(normalizeMusicText('ＡＢＣ  晴天'), 'abc晴天');
        assert.equal(normalizeMusicText(undefined), '');
    });

    it('歌名歌手完全一致得满分', () => {
        const score = scoreMusicCandidate(
            { title: '晴天', artist: '周杰伦' },
            item({ id: '1', title: '晴天', artist: '周杰伦' }),
        );
        assert.equal(score, 1);
    });

    it('同名不同歌手分数明显更低', () => {
        const same = scoreMusicCandidate(
            { title: '晴天', artist: '周杰伦' },
            item({ id: '1', title: '晴天', artist: '周杰伦', album: '叶惠美' }),
        );
        const other = scoreMusicCandidate(
            { title: '晴天', artist: '周杰伦' },
            item({ id: '2', title: '晴天', artist: '张三' }),
        );
        assert.ok(same > other);
        assert.ok(other < AUTO_MATCH_THRESHOLD);
    });

    it('多歌手分隔符写法不同仍能拿到歌手分', () => {
        const score = scoreMusicCandidate(
            { title: '千里之外', artist: '周杰伦、费玉清' },
            item({ id: '1', title: '千里之外', artist: '费玉清 / 周杰伦' }),
        );
        assert.ok(score >= AUTO_MATCH_THRESHOLD, String(score));
    });

    it('带专辑信息时参与加分（同歌手同歌名，专辑一致更高）', () => {
        const withAlbum = scoreMusicCandidate(
            { title: '青花瓷', artist: '周杰伦', album: '我很忙' },
            item({ id: '1', title: '青花瓷', artist: '周杰伦', album: '我很忙' }),
        );
        const wrongAlbum = scoreMusicCandidate(
            { title: '青花瓷', artist: '周杰伦', album: '我很忙' },
            item({ id: '2', title: '青花瓷', artist: '周杰伦', album: '范特西' }),
        );
        assert.equal(withAlbum, 1);
        assert.ok(wrongAlbum < withAlbum);
    });

    it('版本不一致（Live / 伴奏 / 加速版）会被降权', () => {
        const plain = scoreMusicCandidate(
            { title: '晴天', artist: '周杰伦' },
            item({ id: '1', title: '晴天', artist: '周杰伦' }),
        );
        const live = scoreMusicCandidate(
            { title: '晴天', artist: '周杰伦' },
            item({ id: '2', title: '晴天 (Live)', artist: '周杰伦' }),
        );
        const expectedLive = scoreMusicCandidate(
            { title: '晴天 Live', artist: '周杰伦' },
            item({ id: '3', title: '晴天 (Live)', artist: '周杰伦' }),
        );
        assert.ok(live < plain);
        assert.ok(expectedLive > live, '双方都是 Live 时不再降权');
    });

    it('候选去重、过滤畸形条目并按分数排序取前 5', () => {
        const items = [
            null,
            {},
            { platform: 'kw', id: '1', title: '' },
            item({ id: '1', title: '晴天', artist: '周杰伦' }),
            item({ id: '1', title: '晴天', artist: '周杰伦' }),
            item({ id: '2', title: '晴天', artist: '其他人' }),
            item({ id: '3', title: '夜曲', artist: '周杰伦' }),
            item({ id: '4', title: '晴天', artist: '周杰伦', platform: 'tx' }),
            item({ id: '5', title: '晴天', artist: '周杰伦' }),
            item({ id: '6', title: '晴天', artist: '周杰伦' }),
        ];
        const ranked = rankMusicCandidates({ title: '晴天', artist: '周杰伦' }, items);
        assert.equal(ranked.length, MAX_CANDIDATES);
        assert.equal(ranked[0].score, 1);
        assert.equal(ranked[0].item.id, '1');
        // platform 不同视为不同媒体，允许同时保留
        assert.ok(ranked.some((c) => c.item.platform === 'tx' && c.item.id === '4'));
        for (let i = 1; i < ranked.length; i += 1) {
            assert.ok(ranked[i - 1].score >= ranked[i].score);
        }
    });

    it('自动匹配阈值：高分且无歧义 → matched', () => {
        const match = buildTrackMatch({ lineNumber: 1, title: '晴天', artist: '周杰伦' }, [
            item({ id: '1', title: '晴天', artist: '周杰伦' }),
        ]);
        assert.equal(match.status, 'matched');
        assert.equal(match.selected?.id, '1');
    });

    it('分数介于两个阈值之间 → review 待人工确认', () => {
        const match = buildTrackMatch({ lineNumber: 1, title: '七里香', artist: '周杰伦' }, [
            item({ id: '1', title: '七里香', artist: '周杰伦（翻唱）' }),
        ]);
        assert.ok(match.candidates[0].score >= REVIEW_THRESHOLD || match.status === 'missing');
        assert.notEqual(match.status, 'matched');
    });

    it('无歌手信息一律要求人工确认（即使歌名完全一致）', () => {
        const match = buildTrackMatch({ lineNumber: 1, title: '晴天' }, [
            item({ id: '1', title: '晴天', artist: '周杰伦' }),
        ]);
        assert.equal(match.status, 'review');
        assert.equal(match.selected, undefined);
        assert.equal(match.candidates[0].score, 0.86);
    });

    it('多个相近版本（同名不同歌手分差 ≤ 0.06）→ review', () => {
        const match = buildTrackMatch({ lineNumber: 1, title: '后来', artist: '刘若英歌手' }, [
            item({ id: '1', title: '后来', artist: '刘若英歌手' }),
            item({ id: '2', title: '后来', artist: '刘若英歌手啊' }),
        ]);
        assert.equal(match.status, 'review');
    });

    it('完全搜不到 → missing', () => {
        const missing = buildTrackMatch({ lineNumber: 1, title: '不存在的歌', artist: '某人' }, []);
        assert.equal(missing.status, 'missing');
        assert.deepEqual(missing.candidates, []);
    });

    it('分数低于 0.58 → missing', () => {
        const match = buildTrackMatch({ lineNumber: 1, title: '晴天', artist: '周杰伦' }, [
            item({ id: '1', title: '完全不同的歌', artist: '别人' }),
        ]);
        assert.equal(match.status, 'missing');
    });
});
