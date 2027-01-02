import { useAtomValue } from 'jotai';

import { Section } from '@/components/ui/Section';
import { hotUpdateStatusAtom } from '@/core/hotUpdate';
import { useT } from '@/i18n';
import { showHotUpdatePanel } from '@/widgets/overlays/HotUpdatePanel';

import { ActionRow } from './SettingRows';

/** 增量更新分区：只读状态摘要，点开面板检查 / 导入 / 回退 */
export function HotUpdateSection() {
    const t = useT();
    const status = useAtomValue(hotUpdateStatusAtom);
    return (
        <Section title={t('settings.hotUpdate.section')}>
            <ActionRow
                label={t('hotUpdate.entry')}
                value={status.activeVersion ?? t('hotUpdate.currentBuiltin')}
                onPress={() => showHotUpdatePanel()}
            />
        </Section>
    );
}
