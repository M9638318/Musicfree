/** 从设备时钟校准的单元测试 */
import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { ClockSync } from './clockSync';

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('lanSync/clockSync', () => {
    let sent: { peerId: string; json: any }[];
    let clock: ClockSync;
    let onChange: (v: number | null) => void;
    let changes: (number | null)[];

    function makeClock(role: 'slave' | 'master' = 'slave') {
        sent = [];
        changes = [];
        clock = new ClockSync(
            {
                getDeviceId: () => 's-1',
                sendToPeer: async (peerId, json) => {
                    sent.push({ peerId, json: JSON.parse(json) });
                },
                getRole: () => role,
                now: () => 1_000_000,
            },
            (v) => {
                changes.push(v);
                onChange(v);
            },
        );
    }

    beforeEach(() => {
        onChange = () => {};
    });

    afterEach(() => {
        clock?.reset();
    });

    it('ensureSynced 立即发 ping，周期探测由 start 启动', async () => {
        makeClock();
        clock.setMaster('m-1');
        clock.start();
        await clock.ensureSynced();
        assert.equal(sent.length, 1);
        assert.equal(sent[0].peerId, 'm-1');
        assert.equal(sent[0].json.t, 'ping');
        assert.equal(sent[0].json.t0, 1_000_000);
        clock.reset();
    });

    it('非从设备角色不发 ping', async () => {
        makeClock('master');
        clock.setMaster('m-1');
        clock.start();
        await delay(10);
        assert.equal(sent.length, 0);
        clock.reset();
    });

    it('record 丢弃 RTT 过大的样本，保留最优样本', () => {
        makeClock();
        clock.setMaster('m-1');
        // RTT 2000 超限丢弃
        clock.record(0, 1000, 1000, 2000);
        assert.equal(clock.synced, false);
        // 好样本
        clock.record(0, 100, 100, 200); // rtt 200, offset 100
        // 更好的样本（rtt 20, offset 120）覆盖
        clock.record(0, 130, 130, 20);
        assert.equal(clock.synced, true);
        assert.equal(clock.offsetMs, 120);
        assert.deepEqual(changes[changes.length - 1], 120);
    });

    it('偏移突变（系统时间被改）时清空历史样本直接采用新值', () => {
        makeClock();
        clock.setMaster('m-1');
        clock.record(0, 150, 150, 100); // rtt 100, offset 100
        assert.equal(clock.offsetMs, 100);
        // 突变 5000ms：旧样本全部作废
        clock.record(0, 5000, 5000, 0);
        assert.equal(clock.offsetMs, 5000);
    });

    it('更换主设备时清空旧偏移并重新等待校准', () => {
        makeClock();
        clock.setMaster('m-1');
        clock.record(0, 100, 100, 200);
        assert.equal(clock.synced, true);
        const changed = clock.setMaster('m-2');
        assert.equal(changed, true);
        assert.equal(clock.synced, false);
        assert.equal(clock.offsetMs, 0);
        assert.equal(changes[changes.length - 1], null);
        // 同主设备不触发
        assert.equal(clock.setMaster('m-2'), false);
    });

    it('masterNow 按偏移换算', () => {
        makeClock();
        clock.setMaster('m-1');
        clock.record(0, 250, 250, 100); // offset 200, rtt 100
        assert.equal(clock.masterNow(1_000), 1_200);
    });

    it('ensureSynced 首次等待校时，超时放行', async () => {
        makeClock();
        clock.setMaster('m-1');
        const startedAt = Date.now();
        // 不回 pong：等待 160ms 超时后继续
        await clock.ensureSynced();
        assert.ok(Date.now() - startedAt >= 150);
        assert.equal(sent.length >= 1, true);
        clock.reset();
    });
});
