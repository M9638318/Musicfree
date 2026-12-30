import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    interpretSizeProbe,
    isHlsUrl,
    isTrialByteSize,
    isTrialDuration,
    isTrialProbe,
    parseContentRangeTotal,
    TRIAL_MAX_ACTUAL_MS,
    TRIAL_MAX_DURATION_RATIO,
    TRIAL_MIN_EXPECTED_MS,
} from './trialDetect';

describe('试听判定常量与规则', () => {
    it('常量与 Android 增强版一致', () => {
        assert.equal(TRIAL_MAX_ACTUAL_MS, 90000);
        assert.equal(TRIAL_MIN_EXPECTED_MS, 120000);
        assert.equal(TRIAL_MAX_DURATION_RATIO, 0.6);
    });

    it('正常完整歌曲不判为试听', () => {
        assert.equal(isTrialDuration(240_000, 240_000), false);
        assert.equal(isTrialDuration(200_000, 240_000), false);
        // 实测略短于标称（编码误差、缺了片尾静音）也不算
        assert.equal(isTrialDuration(150_000, 240_000), false);
        assert.equal(isTrialDuration(120_000, 240_000), false, '实测超过 90 秒上限不判为试听');
    });

    it('30 秒试听判为试听', () => {
        assert.equal(isTrialDuration(30_000, 240_000), true);
        assert.equal(isTrialDuration(30_000, 180_000), true);
    });

    it('60 秒试听：标称 2 分钟以上且不足 60% 才判为试听', () => {
        assert.equal(isTrialDuration(60_000, 200_000), true);
        assert.equal(isTrialDuration(60_000, 110_000), false);
        assert.equal(isTrialDuration(90_000, 150_000), false, '恰好 60% 不算');
        assert.equal(isTrialDuration(89_999, 150_000), true);
    });

    it('短歌曲（标称不足 2 分钟）不做试听判定', () => {
        assert.equal(isTrialDuration(20_000, 60_000), false);
        assert.equal(isTrialDuration(30_000, 119_999), false);
        assert.equal(isTrialDuration(70_000, 119_000), false);
    });

    it('实测超过 90 秒一律不算试听', () => {
        assert.equal(isTrialDuration(90_001, 300_000), false);
        assert.equal(isTrialDuration(95_000, 300_000), false);
    });

    it('缺少时长 / 非法时长保守放行', () => {
        assert.equal(isTrialDuration(undefined, 240_000), false);
        assert.equal(isTrialDuration(null, 240_000), false);
        assert.equal(isTrialDuration(NaN, 240_000), false);
        assert.equal(isTrialDuration(Infinity, 240_000), false);
        assert.equal(isTrialDuration(30_000, undefined), false);
        assert.equal(isTrialDuration(30_000, NaN), false);
        assert.equal(isTrialDuration(30_000, Infinity), false);
        assert.equal(isTrialDuration(0, 240_000), false);
    });
});

describe('字节数估算', () => {
    it('parseContentRangeTotal 解析各种 Content-Range', () => {
        assert.equal(parseContentRangeTotal('bytes 0-0/480000'), 480000);
        assert.equal(parseContentRangeTotal('bytes 0-0/480000 '), 480000);
        assert.equal(parseContentRangeTotal('bytes */12345'), 12345);
        assert.equal(parseContentRangeTotal('bytes 0-0/*'), null);
        assert.equal(parseContentRangeTotal('bytes 0-1/480000'), 480000);
        assert.equal(parseContentRangeTotal('bytes 0-1/*'), null);
        assert.equal(parseContentRangeTotal('items 0-0/100'), null);
        assert.equal(parseContentRangeTotal(null), null);
        assert.equal(parseContentRangeTotal(''), null);
        assert.equal(parseContentRangeTotal('bytes 0-0/0'), null);
    });

    it('96kbps 估算：标称 2 分钟以上且不足 60 秒的音频判为试听', () => {
        // 30 秒试听 ≈ 360KB
        assert.equal(isTrialByteSize(360_000, 240_000), true);
        // 60 秒 ≈ 720KB（12KB/s 下 60 秒正好 720000，不小于 60 秒不判）
        assert.equal(isTrialByteSize(719_999, 240_000), true);
        assert.equal(isTrialByteSize(720_000, 240_000), false);
        // 4 分钟 96kbps ≈ 2.88MB
        assert.equal(isTrialByteSize(2_880_000, 240_000), false);
        // 标称不足 2 分钟不判
        assert.equal(isTrialByteSize(100_000, 60_000), false);
        // 缺失不判
        assert.equal(isTrialByteSize(null, 240_000), false);
        assert.equal(isTrialByteSize(360_000, undefined), false);
    });

    it('isHlsUrl 识别 m3u8 / m3u', () => {
        assert.equal(isHlsUrl('https://a.com/x/index.m3u8?token=1'), true);
        assert.equal(isHlsUrl('https://a.com/x/index.M3U8#t'), true);
        assert.equal(isHlsUrl('https://a.com/x/list.m3u'), true);
        assert.equal(isHlsUrl('https://a.com/x/song.mp3'), false);
        assert.equal(isHlsUrl(null), false);
    });
});

describe('HTTP 探测解释（Range / Content-Range / 不支持 Range / HLS / 中断）', () => {
    it('206 + Content-Range：取总字节数并标记支持 Range', () => {
        const probe = interpretSizeProbe({
            url: 'https://a.com/song.mp3',
            status: 206,
            contentRange: 'bytes 0-0/2400000',
            contentLength: 1,
        });
        assert.deepEqual(probe, { totalBytes: 2400000, rangeSupported: true, isHls: false });
        assert.equal(isTrialProbe(probe, 240_000), false);
    });

    it('206 + Content-Range 显示只有 30 秒：判为试听', () => {
        const probe = interpretSizeProbe({
            url: 'https://a.com/song.mp3',
            status: 206,
            contentRange: 'bytes 0-0/360000',
        });
        assert.equal(isTrialProbe(probe, 240_000), true);
    });

    it('206 但缺 Content-Range：退回插件提供的 size', () => {
        const probe = interpretSizeProbe({
            url: 'https://a.com/song.flac',
            status: 206,
            fallbackSize: 400000,
        });
        assert.equal(probe.totalBytes, 400000);
        assert.equal(isTrialProbe(probe, 240_000), true);
    });

    it('416 Range Not Satisfiable：`bytes */total` 也能拿到总长度', () => {
        const probe = interpretSizeProbe({
            url: 'https://a.com/song.mp3',
            status: 416,
            contentRange: 'bytes */360000',
        });
        assert.deepEqual(probe, { totalBytes: 360000, rangeSupported: true, isHls: false });
        assert.equal(isTrialProbe(probe, 240_000), true);
    });

    it('200 不支持 Range：服务器返回完整体，用 Content-Length 当总长度', () => {
        const probe = interpretSizeProbe({
            url: 'https://a.com/song.mp3',
            status: 200,
            contentLength: '360000',
        });
        assert.deepEqual(probe, { totalBytes: 360000, rangeSupported: false, isHls: false });
        assert.equal(isTrialProbe(probe, 240_000), true);
    });

    it('200 且没有 Content-Length（分块编码）：保守放行', () => {
        const probe = interpretSizeProbe({
            url: 'https://a.com/song.mp3',
            status: 200,
            contentLength: null,
        });
        assert.equal(probe.totalBytes, null);
        assert.equal(isTrialProbe(probe, 240_000), false);
    });

    it('HLS 分段音频不做字节估算，交给播放器实测时长', () => {
        const probe = interpretSizeProbe({
            url: 'https://a.com/hls/index.m3u8',
            status: 206,
            contentRange: 'bytes 0-0/200',
        });
        assert.deepEqual(probe, { totalBytes: null, rangeSupported: false, isHls: true });
        assert.equal(isTrialProbe(probe, 240_000), false);
    });

    it('网络中断 / 超时（探测结果为 null）按无法判断保守放行', () => {
        assert.equal(isTrialProbe(null, 240_000), false);
        assert.equal(isTrialProbe(undefined, 240_000), false);
    });

    it('3xx / 未知状态码：不误判', () => {
        const probe = interpretSizeProbe({
            url: 'https://a.com/song.mp3',
            status: 302,
            contentRange: 'bytes 0-0/360000',
        });
        assert.equal(probe.totalBytes, null);
        assert.equal(isTrialProbe(probe, 240_000), false);
    });
});
