/**
 * appConfig — 默认配置值
 *
 * 提供应用配置的默认值，作为配置加载失败或重置时的回退。
 */
import type { IAppConfig } from '@appTypes/infra/appConfig';

const defaultAppConfig: IAppConfig = {
    '$schema-version': 1,
    'playMusic.whenQualityMissing': 'lower',
    'playMusic.defaultQuality': 'standard',
    'playMusic.clickMusicList': 'replace',
    'playMusic.caseSensitiveInSearch': false,
    'playMusic.playError': 'skip',
    'playMusic.tryChangeSourceWhenPlayFail': false,
    // 试听片段自动换源：实测时长远短于标称时长时自动尝试其它插件
    'playMusic.trialAutoSwitch': true,
    'playMusic.whenDeviceRemoved': 'play',
    'normal.taskbarThumb': 'window',
    'normal.closeBehavior': 'minimize',
    'normal.checkUpdate': true,
    'normal.maxHistoryLength': 30,
    'download.defaultQuality': 'standard',
    'download.whenQualityMissing': 'lower',
    'download.fileNameTemplate': '{artist} - {title}',
    'lyric.enableDesktopLyric': false,
    'lyric.enableTaskbarLyric': false,
    'lyric.taskbarLyricSide': 'tray',
    'lyric.taskbarLyricSecondLine': 'auto',
    'lyric.taskbarLyricPinButtons': false,
    'lyric.alwaysOnTop': true,
    'lyric.lockLyric': false,
    'lyric.fontData': null,
    'lyric.fontColor': '#ffffff',
    // 白色 40% 不透明度：与加入该设置前、字体颜色为默认白色时的未唱颜色相同
    'lyric.unplayedColor': '#ffffff66',
    'lyric.enableStroke': true,
    'lyric.strokeColor': '#f5c542',
    'lyric.fontSize': 48,
    'lyric.showTranslation': true,
    'lyric.showRomanization': false,
    // 外文歌词自动翻译（会请求第三方翻译服务）；缺失歌词时自动跨插件搜索默认关闭
    'lyric.autoTranslate': true,
    'lyric.autoSearchLyric': false,
    'lyric.translateBaiduAppId': '',
    'lyric.translateBaiduKey': '',
    'lyric.translateDeepLKey': '',
    'lyric.doubleLine': false,
    'shortCut.enableLocal': true,
    'shortCut.enableGlobal': false,
    // 按键格式与设置页录制的格式一致（空格存为 ' '）
    'shortCut.shortcuts': {
        'play/pause': { local: [' '] },
        'skip-previous': { local: ['CmdOrCtrl', 'ArrowLeft'] },
        'skip-next': { local: ['CmdOrCtrl', 'ArrowRight'] },
        'toggle-desktop-lyric': {},
        'volume-up': {},
        'volume-down': {},
        'like/dislike': {},
        'toggle-minimode': {},
    },
    'download.concurrency': 5,
    'download.interval': 0,
    'download.intervalJitter': 0,
    'normal.musicListHideColumns': ['duration'],
    'backup.resumeBehavior': 'append',
    'normal.language': 'zh-CN',
    'normal.launchAtLogin': false,
    'normal.reduceEffects': false,
    'normal.useCustomTrayMenu': true,
};

export default defaultAppConfig;
