/**
 * 系统均衡器（非官方签名包回退）：设备不支持时降级、setup 归一化与重放、
 * 手动调增益自动开启与转自定义、套预设回读与自定义快照、重置与写入失败后的整条重申
 */
import type { SystemEqualizer as SystemEqualizerClass } from './systemEqualizer';
import type { ConfigKey, ConfigSchema, IConfig } from '@/core/config';

const mockEngine = {
    eqGetBands: jest.fn(),
    eqSetBandGain: jest.fn(),
    eqSetEnabled: jest.fn(),
    eqGetPresets: jest.fn(),
    eqUsePreset: jest.fn(),
};

jest.mock('@/native/audioEngine', () => ({ audioEngine: mockEngine }));

interface TestConfig extends IConfig {
    store: Map<string, unknown>;
}

function makeConfig(initial: Record<string, unknown> = {}): TestConfig {
    const store = new Map<string, unknown>(Object.entries(initial));
    return {
        store,
        get: <K extends ConfigKey>(key: K) =>
            store.get(key) as ConfigSchema[K] | undefined,
        getStored: <K extends ConfigKey>(key: K) =>
            store.get(key) as ConfigSchema[K] | undefined,
        set: <K extends ConfigKey>(key: K, value?: ConfigSchema[K]) => {
            if (value === undefined) {
                store.delete(key);
            } else {
                store.set(key, value);
            }
        },
        isValid: <K extends ConfigKey>(
            _k: K,
            _v: unknown,
        ): _v is ConfigSchema[K] => true,
        subscribe: () => () => undefined,
    };
}

const BANDS = [
    { index: 0, centerFreq: 60, gain: 0, minGain: -1500, maxGain: 1500 },
    { index: 1, centerFreq: 230, gain: 0, minGain: -1500, maxGain: 1500 },
    { index: 2, centerFreq: 910, gain: 0, minGain: -1500, maxGain: 1500 },
];

function bandsWithGains(gains: number[]) {
    return BANDS.map((b, i) => ({ ...b, gain: gains[i] ?? 0 }));
}

function load(initial: Record<string, unknown> = {}) {
    jest.resetModules();
    const mod: typeof import('./systemEqualizer') = require('./systemEqualizer');
    const atomStore: typeof import('@/utils/atomStore')['atomStore'] =
        require('@/utils/atomStore').atomStore;
    const config = makeConfig(initial);
    const eq: SystemEqualizerClass = new mod.SystemEqualizer({ config });
    return { atoms: mod.systemEqAtoms, atomStore, config, eq };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockEngine.eqGetBands.mockResolvedValue(BANDS);
    mockEngine.eqGetPresets.mockResolvedValue(['Normal', 'Rock']);
    mockEngine.eqSetBandGain.mockResolvedValue(undefined);
    mockEngine.eqSetEnabled.mockResolvedValue(undefined);
    mockEngine.eqUsePreset.mockResolvedValue(undefined);
});

describe('SystemEqualizer', () => {
    it('设备不提供系统均衡器时进入 unsupported，不写配置', async () => {
        mockEngine.eqGetBands.mockResolvedValue([]);
        const { atoms, atomStore, config, eq } = load();
        await eq.setup();
        expect(atomStore.get(atoms.statusAtom)).toBe('unsupported');
        expect(atomStore.get(atoms.availableAtom)).toBe(false);
        expect(config.store.size).toBe(0);
        expect(mockEngine.eqGetPresets).not.toHaveBeenCalled();
    });

    it('setup 归一化持久化增益、过滤 Flat 预设并重放到原生', async () => {
        mockEngine.eqGetPresets.mockResolvedValue(['Normal', 'Rock', 'Flat']);
        const { atoms, atomStore, config, eq } = load({
            'audioEffect.systemEqEnabled': true,
            'audioEffect.systemEqGains': [99999, -99999, 500],
            'audioEffect.systemEqPreset': 'Rock',
        });
        await eq.setup();
        expect(atomStore.get(atoms.statusAtom)).toBe('ready');
        expect(atomStore.get(atoms.availableAtom)).toBe(true);
        expect(atomStore.get(atoms.presetsAtom)).toEqual(['Normal', 'Rock']);
        expect(atomStore.get(atoms.gainsAtom)).toEqual([1500, -1500, 500]);
        expect(atomStore.get(atoms.enabledAtom)).toBe(true);
        expect(atomStore.get(atoms.presetAtom)).toBe('Rock');
        expect(config.store.get('audioEffect.systemEqGains')).toEqual([
            1500, -1500, 500,
        ]);
        expect(mockEngine.eqSetBandGain.mock.calls).toEqual([
            [0, 1500],
            [1, -1500],
            [2, 500],
        ]);
        expect(mockEngine.eqSetEnabled).toHaveBeenCalledWith(true);
    });

    it('首次使用 / 换设备段数不符时拉平并清掉无效预设', async () => {
        const { atoms, atomStore, config, eq } = load({
            'audioEffect.systemEqGains': [100, 200, 300, 400],
            'audioEffect.systemEqPreset': 'Unknown',
        });
        await eq.setup();
        expect(atomStore.get(atoms.gainsAtom)).toEqual([0, 0, 0]);
        expect(config.store.get('audioEffect.systemEqGains')).toEqual([
            0, 0, 0,
        ]);
        expect(config.store.has('audioEffect.systemEqPreset')).toBe(false);
        expect(atomStore.get(atoms.presetAtom)).toBeNull();
        expect(mockEngine.eqSetEnabled).toHaveBeenCalledWith(false);
    });

    it('setBandGain：夹紧增益、转自定义、关闭态自动开启并落库', async () => {
        const { atoms, atomStore, config, eq } = load({
            'audioEffect.systemEqPreset': 'Rock',
        });
        await eq.setup();
        await eq.setBandGain(1, 5000);
        expect(atomStore.get(atoms.gainsAtom)).toEqual([0, 1500, 0]);
        expect(atomStore.get(atoms.presetAtom)).toBeNull();
        expect(atomStore.get(atoms.enabledAtom)).toBe(true);
        expect(config.store.get('audioEffect.systemEqEnabled')).toBe(true);
        expect(config.store.get('audioEffect.systemEqGains')).toEqual([
            0, 1500, 0,
        ]);
        expect(config.store.has('audioEffect.systemEqPreset')).toBe(false);
        expect(mockEngine.eqSetBandGain).toHaveBeenLastCalledWith(1, 1500);
        expect(mockEngine.eqSetEnabled).toHaveBeenCalledWith(true);
    });

    it('applyPreset 回读设备增益并保留自定义快照，applyCustom 恢复快照', async () => {
        mockEngine.eqGetBands
            .mockResolvedValueOnce(bandsWithGains([600, 0, 0]))
            .mockResolvedValueOnce(bandsWithGains([300, 100, -200]));
        const { atoms, atomStore, config, eq } = load({
            'audioEffect.systemEqGains': [600, 0, 0],
        });
        await eq.setup();
        await eq.applyPreset('Rock');
        expect(mockEngine.eqUsePreset).toHaveBeenCalledWith('Rock');
        expect(mockEngine.eqSetEnabled).toHaveBeenCalledWith(true);
        expect(atomStore.get(atoms.presetAtom)).toBe('Rock');
        expect(atomStore.get(atoms.gainsAtom)).toEqual([300, 100, -200]);
        expect(config.store.get('audioEffect.systemEqPreset')).toBe('Rock');
        expect(config.store.get('audioEffect.systemEqCustomGains')).toEqual([
            600, 0, 0,
        ]);

        mockEngine.eqGetBands.mockResolvedValueOnce(bandsWithGains([0, 0, 0]));
        await eq.applyCustom();
        expect(atomStore.get(atoms.presetAtom)).toBeNull();
        expect(atomStore.get(atoms.gainsAtom)).toEqual([600, 0, 0]);
        expect(config.store.get('audioEffect.systemEqGains')).toEqual([
            600, 0, 0,
        ]);
        expect(config.store.has('audioEffect.systemEqPreset')).toBe(false);
        expect(mockEngine.eqSetBandGain.mock.calls.slice(-3)).toEqual([
            [0, 600],
            [1, 0],
            [2, 0],
        ]);
    });

    it('reset 归零并转自定义，不改变开关状态', async () => {
        const { atoms, atomStore, config, eq } = load({
            'audioEffect.systemEqEnabled': true,
            'audioEffect.systemEqGains': [100, 200, 300],
            'audioEffect.systemEqPreset': 'Rock',
        });
        await eq.setup();
        mockEngine.eqSetEnabled.mockClear();
        await eq.reset();
        expect(atomStore.get(atoms.gainsAtom)).toEqual([0, 0, 0]);
        expect(atomStore.get(atoms.presetAtom)).toBeNull();
        expect(atomStore.get(atoms.enabledAtom)).toBe(true);
        expect(config.store.get('audioEffect.systemEqEnabled')).toBe(true);
        expect(config.store.has('audioEffect.systemEqPreset')).toBe(false);
        expect(mockEngine.eqSetEnabled).not.toHaveBeenCalled();
        expect(mockEngine.eqSetBandGain.mock.calls.slice(-3)).toEqual([
            [0, 0],
            [1, 0],
            [2, 0],
        ]);
    });

    it('写入失败后下一次单段编辑整条重申', async () => {
        const { atoms, atomStore, eq } = load();
        await eq.setup();
        mockEngine.eqSetBandGain.mockReset();
        mockEngine.eqSetBandGain.mockRejectedValueOnce(new Error('bad band'));
        await eq.setBandGain(0, 300);
        expect(mockEngine.eqSetBandGain).toHaveBeenCalledTimes(1);
        expect(mockEngine.eqSetBandGain).toHaveBeenLastCalledWith(0, 300);
        // 界面态仍记录这次改动；下一次单段编辑把整条曲线重申到原生
        expect(atomStore.get(atoms.gainsAtom)).toEqual([300, 0, 0]);
        mockEngine.eqSetBandGain.mockReset();
        mockEngine.eqSetBandGain.mockResolvedValue(undefined);
        await eq.setBandGain(1, -300);
        expect(mockEngine.eqSetBandGain.mock.calls).toEqual([
            [0, 300],
            [1, -300],
            [2, 0],
        ]);
    });

    it('setEnabled 只改开关并持久化', async () => {
        const { atoms, atomStore, config, eq } = load();
        await eq.setup();
        await eq.setEnabled(true);
        expect(atomStore.get(atoms.enabledAtom)).toBe(true);
        expect(config.store.get('audioEffect.systemEqEnabled')).toBe(true);
        expect(mockEngine.eqSetEnabled).toHaveBeenLastCalledWith(true);
        await eq.setEnabled(false);
        expect(atomStore.get(atoms.enabledAtom)).toBe(false);
        expect(config.store.get('audioEffect.systemEqEnabled')).toBe(false);
        expect(mockEngine.eqSetEnabled).toHaveBeenLastCalledWith(false);
    });
});
