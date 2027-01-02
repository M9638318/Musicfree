/** 播放器适配：把 trackPlayer 的 atoms / 方法包装成协调器依赖的 LanSyncPlayer */
import { getDefaultStore } from 'jotai';

import playlistManager from '@infra/playlist/renderer';
import { PlayerState } from '@common/constant';
import trackPlayer from '../trackPlayer';
import {
    currentMusicAtom,
    playerStateAtom,
    progressAtom,
    speedAtom,
    volumeAtom,
} from '../trackPlayer/store';

import type { LanSyncPlayer, PlaybackState } from './types';

const store = getDefaultStore();

function toPlaybackState(state: PlayerState): PlaybackState {
    switch (state) {
        case PlayerState.Playing:
            return 'playing';
        case PlayerState.Paused:
            return 'paused';
        case PlayerState.Buffering:
            return 'buffering';
        default:
            return 'stopped';
    }
}

function readProgress(): { position: number; duration: number; buffered: number } {
    const p = store.get(progressAtom);
    return {
        position: p.currentTime,
        duration: Number.isFinite(p.duration) ? p.duration : 0,
        buffered: 0,
    };
}

export const lanSyncPlayer: LanSyncPlayer = {
    getCurrentMusic() {
        return store.get(currentMusicAtom);
    },

    async getRawMusic() {
        const cur = store.get(currentMusicAtom);
        if (!cur) {
            return null;
        }
        try {
            // 数据库里保存的完整数据（含插件透传字段与内嵌音源）
            const raw = await playlistManager.getRawMusicItem(cur.platform, cur.id);
            return raw ?? cur;
        } catch {
            return cur;
        }
    },

    getPlaybackState() {
        return toPlaybackState(store.get(playerStateAtom));
    },

    getProgress() {
        return readProgress();
    },

    async getProgressNow() {
        // 直接问解码器：界面进度镜像的更新周期会带入最多一个周期的误差
        const position = trackPlayer.getCurrentPosition();
        return { ...readProgress(), position };
    },

    getPlaybackRate() {
        return store.get(speedAtom);
    },

    getVolume() {
        return store.get(volumeAtom);
    },

    async play(item) {
        await trackPlayer.playMusic(item);
    },

    async resume() {
        trackPlayer.resume();
    },

    async pause() {
        trackPlayer.pause();
    },

    async seekTo(seconds) {
        trackPlayer.seekTo(seconds);
    },

    async setVolume(volume) {
        trackPlayer.setVolume(volume);
    },

    async setPlaybackRate(rate) {
        trackPlayer.setSpeed(rate);
    },

    async setSyncRate(rate) {
        trackPlayer.setSyncRate(rate);
    },
};
