/**
 * 系统均衡器（本分支新增）：非官方签名包的回退方案
 *
 * 上游自研音效引擎闭源且只对官方签名安装包开放（非官方包 fxSetChain 返回 E_FX_UNLICENSED），
 * 因此这里用 Android 自带的 android.media.audiofx.Equalizer 提供一套可用的均衡器：
 * 开关 + 设备预设 + 手动频段增益，绑在 AudioEngine 固定的 audioSessionId 上，全局即时生效
 * config 是持久化真相源（独立键 audioEffect.systemEq*，不干扰上游 legacyEq 迁移），atoms 是反应式镜像
 * 设备不支持（无频段）时 status = unsupported，界面回退为不可用提示
 */
import { atom, useAtomValue } from 'jotai';

import { audioEngine } from '@/native/audioEngine';
import { atomStore } from '@/utils/atomStore';

import type { IConfig } from '@/core/config';
import type { SystemEqBand } from '@/native/audioEngine';

export type SystemEqStatus = 'idle' | 'pending' | 'ready' | 'unsupported';

/** 设备频段元信息（序号 / 中心频率 / 增益范围 / 当前增益） */
export type SystemEqBandMeta = Omit<SystemEqBand, 'gain'>;

/** 均衡器状态：setup 后落定；idle / pending 时界面显示加载态 */
const statusAtom = atom<SystemEqStatus>('idle');
/** 设备是否提供系统均衡器（setup 后确定） */
const availableAtom = atom(false);
/** 设备频段元信息；setup 加载一次 */
const bandsAtom = atom<readonly SystemEqBandMeta[]>([]);
/** 系统内置预设英文名列表；setup 加载一次 */
const presetsAtom = atom<readonly string[]>([]);
/** 开关（持久化配置的反应式镜像） */
const enabledAtom = atom(false);
/** 各频段当前增益（millibel）；反应式镜像 */
const gainsAtom = atom<readonly number[]>([]);
/** 选中预设英文名；null = 自定义 */
const presetAtom = atom<string | null>(null);

/** 供测试与细粒度订阅读取的 atoms 集合 */
const systemEqAtoms = {
    statusAtom,
    availableAtom,
    bandsAtom,
    presetsAtom,
    enabledAtom,
    gainsAtom,
    presetAtom,
};

/** 归一化到有限整数并夹到设备区间（millibel）；非数字 / NaN → 0 */
function normalizeGain(value: unknown, min: number, max: number): number {
    const n =
        typeof value === 'number' && Number.isFinite(value)
            ? Math.round(value)
            : 0;
    return n < min ? min : n > max ? max : n;
}

export interface SystemEqDeps {
    config: IConfig;
}

export class SystemEqualizer {
    readonly #config: IConfig;
    #setupPromise: Promise<void> | null = null;
    /** 曲线编辑代次：拖频段 / 重置 / 套预设各 +1；预设回读发现代次已变即丢弃 */
    #editSeq = 0;
    /** 原生曲线可能与 JS 不一致（预设回读未完成 / 有段没写成功），单段编辑要整条重申 */
    #presetUnsynced = false;
    /** 曲线同步代次：迟到的整条重申不能清掉更新的分叉 */
    #syncSeq = 0;

    constructor(deps: SystemEqDeps) {
        this.#config = deps.config;
    }

    setup(): Promise<void> {
        this.#setupPromise ??= this.#runSetup();
        return this.#setupPromise;
    }

    async #runSetup(): Promise<void> {
        atomStore.set(statusAtom, 'pending');
        const raw = await this.#getBands();
        if (raw.length === 0) {
            atomStore.set(statusAtom, 'unsupported');
            return;
        }
        const meta: SystemEqBandMeta[] = raw.map(b => ({
            index: b.index,
            centerFreq: b.centerFreq,
            minGain: b.minGain,
            maxGain: b.maxGain,
        }));
        // 「Flat」（全 0）与自定义 / 原声等价、冗余，不作为可选预设呈现
        const presets = (await this.#getPresets()).filter(p => p !== 'Flat');

        const enabled =
            this.#config.get('audioEffect.systemEqEnabled') ?? false;
        const persisted = this.#config.get('audioEffect.systemEqGains');

        // 段数匹配 → 归一化重放；首次 / 换设备段数不符 → 拉平并落库
        let gains: number[];
        if (Array.isArray(persisted) && persisted.length === meta.length) {
            let changed = false;
            gains = meta.map((m, i) => {
                const g = normalizeGain(persisted[i], m.minGain, m.maxGain);
                if (g !== persisted[i]) {
                    changed = true;
                }
                return g;
            });
            if (changed) {
                this.#config.set('audioEffect.systemEqGains', gains);
            }
        } else {
            gains = meta.map(() => 0);
            this.#config.set('audioEffect.systemEqGains', gains);
            this.#config.set('audioEffect.systemEqPreset', undefined);
        }

        // 选中预设仅当仍在设备预设列表内才保留，否则回落自定义
        let preset = this.#config.get('audioEffect.systemEqPreset') ?? null;
        if (preset !== null && !presets.includes(preset)) {
            preset = null;
            this.#config.set('audioEffect.systemEqPreset', undefined);
        }

        // 重放到原生（配置真相源 → 设备）
        for (const m of meta) {
            await this.#writeBand(m.index, gains[m.index] ?? 0);
        }
        await audioEngine.eqSetEnabled(enabled).catch(() => {});

        atomStore.set(bandsAtom, meta);
        atomStore.set(presetsAtom, presets);
        atomStore.set(gainsAtom, gains);
        atomStore.set(enabledAtom, enabled);
        atomStore.set(presetAtom, preset);
        atomStore.set(availableAtom, true);
        atomStore.set(statusAtom, 'ready');
    }

    setEnabled(enabled: boolean): Promise<void> {
        if (!atomStore.get(availableAtom)) {
            return Promise.resolve();
        }
        atomStore.set(enabledAtom, enabled);
        this.#config.set('audioEffect.systemEqEnabled', enabled);
        return audioEngine.eqSetEnabled(enabled).catch(() => {});
    }

    setBandGain(index: number, millibel: number): Promise<void> {
        const band = atomStore.get(bandsAtom)[index];
        if (!band) {
            return Promise.resolve();
        }
        this.#editSeq++;
        const gain = normalizeGain(millibel, band.minGain, band.maxGain);
        const gains = atomStore.get(gainsAtom).slice();
        gains[index] = gain;
        this.#commitGains(gains);
        this.#dropPreset();
        if (this.#turnOnIfOff()) {
            audioEngine.eqSetEnabled(true).catch(() => {});
        }
        if (this.#presetUnsynced) {
            return this.#postAllGains(gains);
        }
        return this.#writeBand(index, gain).then(() => undefined);
    }

    async applyPreset(name: string): Promise<void> {
        if (!atomStore.get(availableAtom)) {
            return;
        }
        if (!atomStore.get(presetsAtom).includes(name)) {
            return;
        }
        // 自定义 → 预设：先快照当前曲线，供之后切回自定义
        if (atomStore.get(presetAtom) === null) {
            this.#config.set(
                'audioEffect.systemEqCustomGains',
                atomStore.get(gainsAtom).slice(),
            );
        }
        const gen = ++this.#editSeq;
        if (this.#turnOnIfOff()) {
            audioEngine.eqSetEnabled(true).catch(() => {});
        }
        audioEngine.eqUsePreset(name).catch(() => {});
        this.#presetUnsynced = true;
        this.#syncSeq++;
        const bands = await this.#getBands();
        if (gen !== this.#editSeq) {
            return;
        }
        const meta = atomStore.get(bandsAtom);
        if (bands.length !== meta.length) {
            return;
        }
        const gains = meta.map((m, i) =>
            normalizeGain(bands[i]?.gain, m.minGain, m.maxGain),
        );
        this.#commitGains(gains);
        this.#presetUnsynced = false;
        atomStore.set(presetAtom, name);
        this.#config.set('audioEffect.systemEqPreset', name);
    }

    /** 切回自定义：恢复自定义槽曲线（无有效快照则全 0），关闭时自动开启 */
    applyCustom(): Promise<void> {
        const meta = atomStore.get(bandsAtom);
        if (meta.length === 0) {
            return Promise.resolve();
        }
        this.#editSeq++;
        const gains =
            atomStore.get(presetAtom) === null
                ? atomStore.get(gainsAtom).slice()
                : this.#restoreCustomGains(meta);
        this.#commitGains(gains);
        this.#dropPreset();
        if (this.#turnOnIfOff()) {
            audioEngine.eqSetEnabled(true).catch(() => {});
        }
        return this.#postAllGains(gains);
    }

    /** 重置：各段归零，转自定义，开关不变 */
    reset(): Promise<void> {
        const meta = atomStore.get(bandsAtom);
        if (meta.length === 0) {
            return Promise.resolve();
        }
        this.#editSeq++;
        const gains = meta.map(() => 0);
        this.#commitGains(gains);
        this.#dropPreset();
        return this.#postAllGains(gains);
    }

    async #postAllGains(gains: readonly number[]): Promise<void> {
        const seq = ++this.#syncSeq;
        const results = await Promise.all(
            atomStore
                .get(bandsAtom)
                .map(m => this.#writeBand(m.index, gains[m.index] ?? 0)),
        );
        if (results.every(Boolean) && seq === this.#syncSeq) {
            this.#presetUnsynced = false;
        }
    }

    async #writeBand(index: number, gain: number): Promise<boolean> {
        try {
            await audioEngine.eqSetBandGain(index, gain);
            return true;
        } catch {
            this.#presetUnsynced = true;
            return false;
        }
    }

    #restoreCustomGains(meta: readonly SystemEqBandMeta[]): number[] {
        const saved = this.#config.get('audioEffect.systemEqCustomGains');
        if (!Array.isArray(saved) || saved.length !== meta.length) {
            return meta.map(() => 0);
        }
        return meta.map((m, i) =>
            normalizeGain(saved[i], m.minGain, m.maxGain),
        );
    }

    #commitGains(gains: number[]): void {
        atomStore.set(gainsAtom, gains);
        this.#config.set('audioEffect.systemEqGains', gains);
    }

    /** 手动改动 → 退预设高亮转自定义（幂等） */
    #dropPreset(): void {
        if (atomStore.get(presetAtom) !== null) {
            atomStore.set(presetAtom, null);
            this.#config.set('audioEffect.systemEqPreset', undefined);
        }
    }

    /** 关闭态 → 置开启（返回是否翻转，供调用方决定要不要 post 原生） */
    #turnOnIfOff(): boolean {
        if (atomStore.get(enabledAtom)) {
            return false;
        }
        atomStore.set(enabledAtom, true);
        this.#config.set('audioEffect.systemEqEnabled', true);
        return true;
    }

    async #getBands(): Promise<SystemEqBand[]> {
        try {
            const bands = await audioEngine.eqGetBands();
            return Array.isArray(bands) ? bands : [];
        } catch {
            return [];
        }
    }

    async #getPresets(): Promise<string[]> {
        try {
            const presets = await audioEngine.eqGetPresets();
            return Array.isArray(presets) ? presets : [];
        } catch {
            return [];
        }
    }
}

/** 裸对象 live-binding，UX 直接 systemEqualizer.xxx；由 app/container 装配 */
let systemEqualizer: SystemEqualizer;

/** 仅 app/container 调：装配 systemEqualizer 单例 */
function provideSystemEqualizer(instance: SystemEqualizer): void {
    systemEqualizer = instance;
}

function useSystemEqStatus(): SystemEqStatus {
    return useAtomValue(statusAtom);
}

function useSystemEqAvailable(): boolean {
    return useAtomValue(availableAtom);
}

function useSystemEqBands(): readonly SystemEqBandMeta[] {
    return useAtomValue(bandsAtom);
}

function useSystemEqPresets(): readonly string[] {
    return useAtomValue(presetsAtom);
}

function useSystemEqEnabled(): boolean {
    return useAtomValue(enabledAtom);
}

function useSystemEqGains(): readonly number[] {
    return useAtomValue(gainsAtom);
}

function useSystemEqPreset(): string | null {
    return useAtomValue(presetAtom);
}

export {
    systemEqAtoms,
    systemEqualizer,
    provideSystemEqualizer,
    useSystemEqAvailable,
    useSystemEqBands,
    useSystemEqEnabled,
    useSystemEqGains,
    useSystemEqPreset,
    useSystemEqPresets,
    useSystemEqStatus,
};
