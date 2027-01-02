/** 读取播放进度的公共入口：优先原生实时值，避免 500ms 镜像滞后造成漂移误判 */
import type { LanSyncPlayer } from './types';

export async function readLiveProgress(
    player: LanSyncPlayer,
): Promise<{ position: number; duration: number; buffered: number }> {
    const live = player.getProgressNow;
    if (live) {
        try {
            const progress = await live();
            if (Number.isFinite(progress?.position)) {
                return progress;
            }
        } catch {
            // 原生实时查询失败时退回镜像值
        }
    }
    return player.getProgress();
}
