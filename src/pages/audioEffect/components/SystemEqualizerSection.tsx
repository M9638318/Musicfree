/**
 * 系统均衡器（本分支新增）：非官方签名包在官方音效引擎不可用时的回退界面
 * 结构：说明 → 标题 + 主开关 → 设备预设 Chips（自定义常驻首位）→ 频段竖滑块（横向可滚）→ 重置
 * 关闭态控件降透明度但仍可交互：拖动 / 选预设由 core 自动开启
 */
import { memo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { Switch } from '@/components/ui/Switch';
import { Text } from '@/components/ui/Text';
import { VerticalSlider } from '@/components/ui/VerticalSlider';
import {
    systemEqualizer,
    useSystemEqBands,
    useSystemEqEnabled,
    useSystemEqGains,
    useSystemEqPreset,
    useSystemEqPresets,
} from '@/core/audioEffect';
import { borderWidth, space, useColors } from '@/design';
import { useT } from '@/i18n';

import { formatHz, formatHzWithUnit } from '../lib/format';

import type { SystemEqBandMeta } from '@/core/audioEffect';
import type { PlainKey } from '@/i18n';

/** 频段增益吸附步长（millibel）：100 = 1 dB */
const GAIN_STEP = 100;
/** 频段竖滑块轨道高度 */
const BAND_HEIGHT = 124;
/** 每频段列固定宽度，各列等宽 */
const BAND_WIDTH = 56;

/** millibel → 展示（+6 dB / 0 dB / −2 dB） */
function formatMillibelDb(millibel: number): string {
    const db = Math.round(millibel / 100);
    if (db > 0) {
        return `+${db} dB`;
    }
    if (db < 0) {
        return `−${-db} dB`;
    }
    return '0 dB';
}

/** 系统预设英文原名 → i18n key；未知 OEM 预设原样显示 */
const PRESET_KEYS = {
    Normal: 'audioEffect.systemEq.presets.normal',
    Classical: 'audioEffect.systemEq.presets.classical',
    Dance: 'audioEffect.systemEq.presets.dance',
    Folk: 'audioEffect.systemEq.presets.folk',
    'Heavy Metal': 'audioEffect.systemEq.presets.heavyMetal',
    'Hip Hop': 'audioEffect.systemEq.presets.hipHop',
    Jazz: 'audioEffect.systemEq.presets.jazz',
    Pop: 'audioEffect.systemEq.presets.pop',
    Rock: 'audioEffect.systemEq.presets.rock',
} satisfies Record<string, PlainKey>;

/** 取「英文原名 → 本地化展示名」的映射函数；随语言变化 */
function usePresetLabel(): (name: string) => string {
    const t = useT();
    return name => {
        const key = (PRESET_KEYS as Record<string, PlainKey>)[name];
        return key ? t(key) : name;
    };
}

interface BandColumnProps {
    band: SystemEqBandMeta;
    gain: number;
}

/** 单频段列：dB 文案 + 双极竖滑块 + 频率文案；拖动中显示实时 dB，松手提交 */
const BandColumn = memo(function BandColumnBase({
    band,
    gain,
}: BandColumnProps) {
    const t = useT();
    const [live, setLive] = useState<number | null>(null);
    const value = live ?? gain;
    const dbLabel = formatMillibelDb(value);
    const freqLabel = formatHz(band.centerFreq);
    return (
        <View style={styles.band}>
            <Text
                size="xs"
                weight="bold"
                numberOfLines={1}
                color={value === 0 ? 'textSecondary' : 'primary'}
            >
                {dbLabel}
            </Text>
            <VerticalSlider
                value={gain}
                min={band.minGain}
                max={band.maxGain}
                step={GAIN_STEP}
                baseline={0}
                showBaseline
                height={BAND_HEIGHT}
                onChange={setLive}
                onChangeEnd={v => {
                    setLive(null);
                    systemEqualizer.setBandGain(band.index, v).catch(() => {});
                }}
                onChangeCancel={() => setLive(null)}
                accessibilityLabel={t('audioEffect.systemEq.a11y.band', {
                    freq: formatHzWithUnit(band.centerFreq),
                })}
                accessibilityValueText={dbLabel}
                style={styles.slider}
            />
            <Text size="xs" color="textSecondary" numberOfLines={1}>
                {freqLabel}
            </Text>
        </View>
    );
});

function SystemEqualizerSection() {
    const t = useT();
    const colors = useColors();
    const presetLabel = usePresetLabel();
    const bands = useSystemEqBands();
    const gains = useSystemEqGains();
    const enabled = useSystemEqEnabled();
    const presets = useSystemEqPresets();
    const selected = useSystemEqPreset();

    return (
        <View style={styles.root}>
            <View
                style={[
                    styles.notice,
                    { backgroundColor: colors.surfaceVariant },
                ]}
            >
                <Text size="sm" color="textSecondary">
                    {t('audioEffect.systemEq.hint')}
                </Text>
            </View>

            <View style={styles.header}>
                <Text size="lg" weight="medium" style={styles.title}>
                    {t('audioEffect.systemEq.title')}
                </Text>
                <Switch
                    checked={enabled}
                    onChange={v => {
                        systemEqualizer.setEnabled(v).catch(() => {});
                    }}
                    accessibilityLabel={t('audioEffect.systemEq.a11y.toggle')}
                />
            </View>

            <View style={[styles.controls, !enabled && styles.dimmed]}>
                <Text size="sm" color="textSecondary">
                    {t('audioEffect.systemEq.presetLabel')}
                </Text>
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.chipsRow}
                    accessibilityRole="radiogroup"
                    accessibilityLabel={t(
                        'audioEffect.systemEq.a11y.curveGroup',
                    )}
                >
                    <Chip
                        label={t('audioEffect.systemEq.custom')}
                        selected={selected === null}
                        accessibilityRole="radio"
                        onPress={() => {
                            systemEqualizer.applyCustom().catch(() => {});
                        }}
                    />
                    {presets.map(name => (
                        <Chip
                            key={name}
                            label={presetLabel(name)}
                            selected={selected === name}
                            accessibilityRole="radio"
                            onPress={() => {
                                systemEqualizer
                                    .applyPreset(name)
                                    .catch(() => {});
                            }}
                        />
                    ))}
                </ScrollView>

                <View
                    style={[styles.divider, { backgroundColor: colors.border }]}
                />

                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.bands}
                >
                    {bands.map(band => (
                        <BandColumn
                            key={band.index}
                            band={band}
                            gain={gains[band.index] ?? 0}
                        />
                    ))}
                </ScrollView>

                <Button
                    variant="soft"
                    onPress={() => {
                        systemEqualizer.reset().catch(() => {});
                    }}
                    accessibilityLabel={t('audioEffect.systemEq.a11y.reset')}
                >
                    {t('audioEffect.systemEq.reset')}
                </Button>
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    root: {
        gap: space.md,
        paddingHorizontal: space.lg,
        paddingTop: space.md,
        paddingBottom: space.lg,
    },
    notice: {
        padding: space.md,
        borderRadius: space.sm,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: space.md,
    },
    title: {
        flexShrink: 1,
    },
    controls: {
        gap: space.md,
    },
    dimmed: {
        opacity: 0.42,
    },
    chipsRow: {
        flexDirection: 'row',
        gap: space.sm,
        paddingRight: space.lg,
    },
    divider: {
        height: borderWidth.hairline,
    },
    bands: {
        flexGrow: 1,
        justifyContent: 'space-around',
        paddingVertical: space.sm,
    },
    band: {
        width: BAND_WIDTH,
        alignItems: 'center',
        gap: space.xs,
    },
    slider: {
        marginVertical: space.sm,
    },
});

export { SystemEqualizerSection };
export type { BandColumnProps };
