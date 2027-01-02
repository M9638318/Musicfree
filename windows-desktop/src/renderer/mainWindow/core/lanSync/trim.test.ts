/** 变速追平纯函数与输出速率控制器的单元测试 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { effectiveRate, OutputRate, trimDeltaForDrift } from './trim';

import type { LanSyncPlayer } from './types';

describe('lanSync/trim trimDeltaForDrift', () => {
    it('死区内不动', () => {
        assert.equal(trimDeltaForDrift(30, false), 0);
        assert.equal(trimDeltaForDrift(-30, false), 0);
    });

    it('按剩余偏差 / 3 秒换算速率偏移，限幅 ±3%', () => {
        assert.ok(Math.abs(trimDeltaForDrift(60, false) - 0.02) < 1e-6);
        assert.ok(Math.abs(trimDeltaForDrift(150, false) - 0.03) < 1e-6);
        assert.ok(Math.abs(trimDeltaForDrift(600, false) - 0.03) < 1e-6);
        assert.ok(Math.abs(trimDeltaForDrift(-150, false) + 0.03) < 1e-6);
    });

    it('已在追平时带迟滞：降到 20ms 以内才停，滞回区继续', () => {
        assert.ok(Math.abs(trimDeltaForDrift(30, true) - 0.01) < 1e-6);
        assert.equal(trimDeltaForDrift(20, true), 0);
    });
});

describe('lanSync/trim effectiveRate', () => {
    it('叠加限幅并保留 3 位小数', () => {
        assert.equal(effectiveRate(1, 0.03), 1.03);
        assert.equal(effectiveRate(1.2, -0.03), 1.17);
        assert.equal(effectiveRate(2, 0.03), 2);
        assert.equal(effectiveRate(0.5, -0.03), 0.5);
    });
});

describe('lanSync/trim OutputRate', () => {
    function makePlayer() {
        const calls: (number | null)[] = [];
        const player = {
            setSyncRate: async (rate: number | null) => {
                calls.push(rate);
            },
        } as unknown as LanSyncPlayer;
        return { player, calls };
    }

    it('跟随主设备速率且只在变化时下发', async () => {
        const { player, calls } = makePlayer();
        const rate = new OutputRate(player);
        await rate.followMaster(1);
        await rate.followMaster(1); // 无变化不下发
        assert.deepEqual(calls, [1]);
        await rate.setTrim(0.03);
        assert.deepEqual(calls, [1, 1.03]);
        await rate.setTrim(0.03); // 无变化不下发
        await rate.reset();
        assert.deepEqual(calls, [1, 1.03, 1]);
        assert.equal(rate.trimming, false);
    });

    it('主设备变速时旧追平偏移作废，按新速率重算', async () => {
        const { player, calls } = makePlayer();
        const rate = new OutputRate(player);
        await rate.followMaster(1);
        await rate.setTrim(0.03);
        assert.equal(rate.trimming, true);
        await rate.followMaster(1.2);
        assert.equal(rate.trimming, false);
        assert.deepEqual(calls, [1, 1.03, 1.2]);
    });

    it('restore 撤销临时速率恢复用户偏好', async () => {
        const { player, calls } = makePlayer();
        const rate = new OutputRate(player);
        await rate.followMaster(1);
        await rate.setTrim(-0.03);
        await rate.restore();
        assert.deepEqual(calls, [1, 0.97, null]);
        // 未下发过时 restore 不动作
        const p2 = makePlayer();
        const rate2 = new OutputRate(p2.player);
        await rate2.restore();
        assert.deepEqual(p2.calls, []);
    });
});
