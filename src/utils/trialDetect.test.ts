import {
    isTrialByteSize,
    isTrialDuration,
    parseContentRangeTotal,
} from './trialDetect';

describe('isTrialDuration', () => {
    it('30 秒试听、标称 3 分钟时判定为试听', () => {
        expect(isTrialDuration(30_000, 210_000)).toBe(true);
        expect(isTrialDuration(60_000, 240_000)).toBe(true);
    });

    it('完整曲目不误判', () => {
        expect(isTrialDuration(210_000, 210_000)).toBe(false);
        expect(isTrialDuration(150_000, 210_000)).toBe(false);
        expect(isTrialDuration(95_000, 120_000)).toBe(false);
    });

    it('短歌 / 缺时长 / 无效值一律放行', () => {
        expect(isTrialDuration(30_000, 90_000)).toBe(false);
        expect(isTrialDuration(30_000, undefined)).toBe(false);
        expect(isTrialDuration(undefined, 210_000)).toBe(false);
        expect(isTrialDuration(0, 210_000)).toBe(false);
        expect(isTrialDuration(Number.NaN, 210_000)).toBe(false);
    });
});

describe('parseContentRangeTotal', () => {
    it('解析 bytes 0-0/总长度', () => {
        expect(parseContentRangeTotal('bytes 0-0/480000')).toBe(480000);
        expect(parseContentRangeTotal('BYTES 0-0/12345')).toBe(12345);
    });

    it('未知总长度或非 Range 响应返回 null', () => {
        expect(parseContentRangeTotal('bytes 0-0/*')).toBeNull();
        expect(parseContentRangeTotal(null)).toBeNull();
        expect(parseContentRangeTotal('')).toBeNull();
    });
});

describe('isTrialByteSize', () => {
    it('标称 3 分钟但音频仅 480 KB（约 30 秒 128k）判定为试听', () => {
        expect(isTrialByteSize(480_000, 210_000)).toBe(true);
    });

    it('完整曲目大小放行', () => {
        expect(isTrialByteSize(3_500_000, 210_000)).toBe(false);
        expect(isTrialByteSize(1_000_000, 210_000)).toBe(false);
    });

    it('标称时长较短或缺失时放行', () => {
        expect(isTrialByteSize(480_000, 90_000)).toBe(false);
        expect(isTrialByteSize(480_000, undefined)).toBe(false);
        expect(isTrialByteSize(undefined, 210_000)).toBe(false);
    });
});
