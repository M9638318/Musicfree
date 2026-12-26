import {
    exists,
    mkdir,
    readDir,
    readFile,
    stat,
    touch,
    unlink,
    writeFile,
} from '@dr.pogodin/react-native-fs';

import { readCachedTranslation, writeCachedTranslation } from './fileStore';

jest.mock('../../infra/paths', () => ({ lyricDir: '/base/lyric' }));
jest.mock('@dr.pogodin/react-native-fs', () => ({
    exists: jest.fn(),
    mkdir: jest.fn(),
    moveFile: jest.fn(),
    readDir: jest.fn(),
    readFile: jest.fn(),
    stat: jest.fn(),
    touch: jest.fn(),
    unlink: jest.fn(),
    writeFile: jest.fn(),
}));
jest.mock('./legacyCache', () => ({ removeLegacyLyricCache: async () => {} }));

const TRANSLATION_DIR = '/base/lyric/translation-v1';
const mockExists = jest.mocked(exists);
const mockMkdir = jest.mocked(mkdir);
const mockReadDir = jest.mocked(readDir);
const mockReadFile = jest.mocked(readFile);
const mockStat = jest.mocked(stat);
const mockTouch = jest.mocked(touch);
const mockUnlink = jest.mocked(unlink);
const mockWriteFile = jest.mocked(writeFile);

const KEY = 'a'.repeat(64);

beforeEach(() => {
    jest.resetAllMocks();
    mockExists.mockResolvedValue(true);
    mockMkdir.mockResolvedValue(undefined);
    mockReadDir.mockResolvedValue([]);
    mockTouch.mockResolvedValue(undefined);
    mockUnlink.mockResolvedValue(undefined);
    mockWriteFile.mockResolvedValue(undefined);
});

describe('译文缓存', () => {
    it('写入后可按摘要读取，行数不符视为未命中', async () => {
        await writeCachedTranslation(KEY, ['你好世界', '我想你']);
        expect(mockWriteFile).toHaveBeenCalledWith(
            `${TRANSLATION_DIR}/${KEY}.json`,
            '["你好世界","我想你"]',
            'utf8',
        );

        mockReadFile.mockResolvedValue('["你好世界","我想你"]');
        expect(await readCachedTranslation(KEY, 2)).toEqual([
            '你好世界',
            '我想你',
        ]);
        expect(await readCachedTranslation(KEY, 3)).toBeNull();
        expect(mockTouch).toHaveBeenCalled();
    });

    it('缓存内容损坏时返回 null', async () => {
        mockReadFile.mockResolvedValue('not json');
        expect(await readCachedTranslation(KEY, 2)).toBeNull();
    });

    it('无文件时返回 null', async () => {
        mockExists.mockResolvedValue(false);
        expect(await readCachedTranslation(KEY, 2)).toBeNull();
    });

    it('超量时按 mtime 最旧优先淘汰', async () => {
        const names = Array.from(
            { length: 2001 },
            (_, i) => `${String(i).padStart(64, '0')}.json`,
        );
        mockReadDir.mockResolvedValue(
            names.map(name => ({
                name,
                size: 100,
                mtime: new Date(
                    2026,
                    0,
                    1,
                    0,
                    Math.floor(Number(name.slice(0, 4)) / 60),
                ),
                isFile: () => true,
                isDirectory: () => false,
                isSymbolicLink: () => false,
            })) as never,
        );
        mockStat.mockResolvedValue({ size: 100 } as never);
        await writeCachedTranslation(KEY, ['译文']);
        expect(mockUnlink.mock.calls.length).toBeGreaterThan(0);
    });
});
