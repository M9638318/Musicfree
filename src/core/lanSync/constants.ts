/** 局域网同步的时间与阈值常量 */

/** 起播对齐给从设备留的解码余量（ms） */
export const START_LEAD_MS = 400;
/** 超过该漂移才 seek，避免频繁微调造成卡顿 */
export const DRIFT_THRESHOLD_MS = 300;
/** 一次纠偏后的冷却时间：流媒体 seek 需要重新缓冲，期间不再连续 seek，避免反复卡顿 */
export const SEEK_COOLDOWN_MS = 2500;
/** 主设备广播周期：播放中 500ms、暂停时 1000ms */
export const BROADCAST_PLAYING_MS = 500;
export const BROADCAST_IDLE_MS = 1000;
/** 音量变化小于该阈值不重复写系统媒体音量 */
export const VOLUME_EPSILON = 0.015;
/** 超过该时长没有收到主设备状态帧，视为连接中断过，重新接受任意 seq */
export const FRAME_STALE_RESET_MS = 5000;
