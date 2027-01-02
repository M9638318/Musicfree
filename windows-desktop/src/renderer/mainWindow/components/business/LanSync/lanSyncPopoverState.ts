// ============================================================================
// LanSyncPopover — 打开状态
// ============================================================================
//
// 底部播放栏和播放详情页各有一个「局域网同步」按钮，同一时刻最多开一个面板。
// 状态放 atom 里，详情页的 Esc 处理才能先看到「面板开着」、先关面板而不是收起详情页。

import { atom, getDefaultStore } from 'jotai';

/** 哪个位置的同步面板开着：底部播放栏 / 详情页；null 表示都关着 */
export type LanSyncPopoverOwner = 'player-bar' | 'fullscreen';

export const lanSyncPopoverOwnerAtom = atom(null as LanSyncPopoverOwner | null);

const store = getDefaultStore();

/** 关闭同步面板（不管在哪个位置） */
export function closeLanSyncPopover(): void {
    store.set(lanSyncPopoverOwnerAtom, null);
}

/** 打开 / 关闭某个位置的同步面板；关闭只关自己那个位置的 */
export function setLanSyncPopoverOpen(owner: LanSyncPopoverOwner, open: boolean): void {
    if (open) store.set(lanSyncPopoverOwnerAtom, owner);
    else if (store.get(lanSyncPopoverOwnerAtom) === owner) closeLanSyncPopover();
}
