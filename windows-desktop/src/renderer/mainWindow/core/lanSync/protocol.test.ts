/** 线协议纯函数的单元测试 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
    clampVolume,
    computeClockOffset,
    expectedPositionMs,
    frameMusicItem,
    parseCommand,
    songKey,
    toMusicItem,
    toSyncItem,
    toSyncSong,
    pickBestClockSample,
} from './protocol';

const stateFrame = {
    t: 'state',
    masterId: 'm-1',
    song: {
        platform: 'kugou',
        id: '42',
        title: '歌名',
        artist: '歌手',
        album: '专辑',
        artwork: 'http://x/y.jpg',
        duration: 240,
    },
    state: 'playing',
    positionMs: 12_000,
    wallClockMs: 1_700_000_000_000,
    volume: 0.6,
    rate: 1,
    seq: 3,
};

describe('lanSync/protocol parseCommand', () => {
    it('解析合法状态帧', () => {
        const frame = parseCommand(JSON.stringify(stateFrame));
        assert.ok(frame && frame.t === 'state');
        assert.equal((frame as any).masterId, 'm-1');
    });

    it('拒绝垃圾文本与缺字段的状态帧', () => {
        assert.equal(parseCommand('not json'), null);
        assert.equal(parseCommand('{"t":"identify","id":"x"}'), null);
        const bad = { ...stateFrame, wallClockMs: 'oops' };
        assert.equal(parseCommand(JSON.stringify(bad)), null);
        // song 必须是 null 或完整 SyncSong
        const badSong = { ...stateFrame, song: { platform: 'x' } };
        assert.equal(parseCommand(JSON.stringify(badSong)), null);
    });

    it('解析 ack / ping / pong / setRole', () => {
        const ack = parseCommand(
            JSON.stringify({
                t: 'ack',
                id: 's-1',
                positionMs: 100,
                wallClockMs: 1,
                driftMs: -5,
                measured: true,
                clockSynced: true,
            }),
        );
        assert.ok(ack && ack.t === 'ack');

        const ping = parseCommand(JSON.stringify({ t: 'ping', id: 's-1', seq: 1, t0: 2 }));
        assert.ok(ping && ping.t === 'ping');

        const pong = parseCommand(
            JSON.stringify({
                t: 'pong',
                id: 'm-1',
                to: 's-1',
                seq: 1,
                t0: 2,
                t1: 3,
                t2: 4,
            }),
        );
        assert.ok(pong && pong.t === 'pong');

        const setRole = parseCommand(JSON.stringify({ t: 'setRole', role: 'master', from: 'm-1' }));
        assert.ok(setRole && setRole.t === 'setRole');
    });
});

describe('lanSync/protocol 曲目转换', () => {
    it('toSyncItem 剔除歌词大字段并保留其余字段', () => {
        const item = {
            platform: 'kugou',
            id: '42',
            title: '歌名',
            artist: '歌手',
            album: '专辑',
            artwork: '',
            duration: 240,
            url: 'http://a/b.mp3',
            rawLrc: '[00:00.0] x',
            lrc: 'http://lrc',
        };
        const synced = toSyncItem(item as any) as Record<string, unknown>;
        assert.equal(synced.rawLrc, undefined);
        assert.equal(synced.lrc, undefined);
        assert.equal(synced.url, 'http://a/b.mp3');
    });

    it('frameMusicItem 优先用完整 music，身份不匹配时回退基础字段', () => {
        const base = toMusicItem(stateFrame.song);
        const full = frameMusicItem({
            song: stateFrame.song,
            music: toSyncItem({ ...base, url: 'http://a' } as any),
        });
        assert.equal((full as any).url, 'http://a');
        // platform/id 不匹配 → 只回退基础字段
        const mismatch = frameMusicItem({
            song: stateFrame.song,
            music: { ...base, platform: 'netease', url: 'http://a' } as any,
        });
        assert.equal((mismatch as any).url, undefined);
        assert.equal(mismatch.platform, 'kugou');
    });

    it('songKey 与 toSyncSong', () => {
        const song = toSyncSong({
            platform: 'kugou',
            id: 42,
            duration: null,
            artwork: null,
        } as any);
        assert.equal(song.platform, 'kugou');
        assert.equal(song.id, '42');
        assert.equal(song.duration, 0);
        assert.equal(song.artwork, '');
        assert.equal(songKey(song), 'kugou\u000042');
    });
});

describe('lanSync/protocol 时间与音量', () => {
    it('expectedPositionMs 按主设备时钟推算并支持起播余量', () => {
        const frame = { positionMs: 10_000, wallClockMs: 1_000_000 };
        assert.equal(expectedPositionMs(frame, 1_000_500), 10_500);
        assert.equal(expectedPositionMs(frame, 1_000_500, 400), 10_900);
        // 只会比主设备位置落后，不会落到负数区间
        assert.equal(expectedPositionMs(frame, 999_999), 9_999);
    });

    it('clampVolume 限幅与非数字兜底', () => {
        assert.equal(clampVolume(1.5), 1);
        assert.equal(clampVolume(-0.2), 0);
        assert.equal(clampVolume(0.42), 0.42);
        assert.equal(clampVolume(Number.NaN), 1);
    });

    it('computeClockOffset 与 pickBestClockSample', () => {
        // 从设备比主设备慢 100ms，上行 10ms 下行 10ms
        const t0 = 1_000;
        const t1 = t0 + 100 + 10; // 主设备收到
        const t2 = t1 + 2; // 主设备发出
        const t3 = t0 + 22; // 从设备收到
        const sample = computeClockOffset(t0, t1, t2, t3);
        assert.equal(sample.rttMs, 20);
        assert.equal(sample.offsetMs, 100);
        // 挑 RTT 最小的样本
        const best = pickBestClockSample([
            { rttMs: 300, offsetMs: 90 },
            { rttMs: 20, offsetMs: 100 },
            { rttMs: 80, offsetMs: 120 },
        ]);
        assert.equal(best?.offsetMs, 100);
        assert.equal(pickBestClockSample([]), null);
    });
});
