/** 局域网同步的时间与阈值常量（与移动端保持一致） */

/** 起播对齐给从设备留的解码余量（ms） */
export const START_LEAD_MS = 400;
/** 纠偏死区：偏差小于该值时视为已对齐，不再动作（目标稳态误差 < 50ms） */
export const DRIFT_DEADBAND_MS = 40;
/** 变速追平的迟滞下限：已在追平时，偏差降到该值以内才恢复 1.0x，避免在死区边界反复开关变速 */
export const DRIFT_TRIM_STOP_MS = 20;
/** 超过该偏差直接 seek（一次到位，如主设备拖进度条）；以内的中等偏差用变速追平 */
export const SEEK_THRESHOLD_MS = 300;
/** 变速追平的最大 / 最小相对速率偏移（±3% 以内，保音高，人耳基本无感） */
export const TRIM_MAX_DELTA = 0.03;
export const TRIM_MIN_DELTA = 0.005;
/** 期望追平时间（ms）：每帧按「剩余偏差 / 该时长」调速，最大不超过 TRIM_MAX_DELTA */
export const TRIM_CATCHUP_MS = 3000;
/** 一次 seek 纠偏后的冷却时间：流媒体 seek 需要重新缓冲，冷却期内不 seek，改用变速追平 */
export const SEEK_COOLDOWN_MS = 3000;
/** 暂停状态下位置同步阈值（暂停时 seek 无声，不受纠偏冷却限制） */
export const PAUSED_DRIFT_THRESHOLD_MS = 200;
/** 主设备广播周期：播放中 500ms、暂停时 1000ms */
export const BROADCAST_PLAYING_MS = 500;
export const BROADCAST_IDLE_MS = 1000;
/** 音量变化小于该阈值不重复写播放器音量 */
export const VOLUME_EPSILON = 0.015;
/** 超过该时长没有收到主设备状态帧，视为连接中断过，重新接受任意 seq */
export const FRAME_STALE_RESET_MS = 5000;
