import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { TranslationCache, translationCacheKey } from './cache';
import { translateLyricLines, providerOrder, MAX_LINES_PER_CHUNK } from './service';
import {
    baiduProvider,
    deeplProvider,
    fetchWithTimeout,
    tencentProvider,
    youdaoProvider,
    type FetchLike,
    type ITranslationProvider,
} from './providers';

let tmpRoot = '';
let caseIndex = 0;
async function freshCache(limits?: { maxEntries: number; maxBytes: number; targetRatio: number }) {
    caseIndex += 1;
    const dir = path.join(tmpRoot, `c${caseIndex}`);
    return { dir, cache: new TranslationCache(dir, limits) };
}

before(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'lyric-translate-test-'));
});

after(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
});

function fakeProvider(
    id: ITranslationProvider['id'],
    fn: (lines: string[]) => Promise<string[]>,
): ITranslationProvider & { calls: number } {
    const provider = {
        id,
        calls: 0,
        async translateLines(lines: string[]) {
            provider.calls += 1;
            return fn(lines);
        },
    };
    return provider;
}

describe('翻译服务编排', () => {
    it('英文歌词先走有道，命中后写入缓存；同一歌词第二次直接读缓存不再请求', async () => {
        const { cache } = await freshCache();
        const youdao = fakeProvider('youdao', async (lines) => lines.map((l) => `[译]${l}`));
        const tencent = fakeProvider('tencent', async (lines) => lines.map((l) => `[T]${l}`));
        const lines = ['Hello darkness', '', 'My old friend'];
        const first = await translateLyricLines(lines, 'zh-CN', {
            cache,
            providers: { youdao, tencent },
        });
        assert.deepEqual(first, ['[译]Hello darkness', '', '[译]My old friend']);
        assert.equal(youdao.calls, 1);
        assert.equal(tencent.calls, 0);

        const second = await translateLyricLines(lines, 'zh-CN', {
            cache,
            providers: { youdao, tencent },
        });
        assert.deepEqual(second, first);
        assert.equal(youdao.calls, 1, '第二次应命中缓存');
    });

    it('日文 / 韩文歌词先走腾讯 Transmart，不调用有道', async () => {
        const { cache } = await freshCache();
        const youdao = fakeProvider('youdao', async (lines) => lines);
        const tencent = fakeProvider('tencent', async (lines) => lines.map((l) => `译:${l}`));
        const result = await translateLyricLines(['こんにちは世界', 'さようなら'], 'zh-CN', {
            cache,
            providers: { youdao, tencent },
        });
        assert.deepEqual(result, ['译:こんにちは世界', '译:さようなら']);
        assert.equal(youdao.calls, 0);
        assert.equal(tencent.calls, 1);
    });

    it('主服务抛错时依次降级；配置了百度密钥才会尝试百度', async () => {
        const noCreds = providerOrder(false, {});
        assert.deepEqual(noCreds, ['tencent']);
        const withCreds = providerOrder(false, { baiduAppId: '1', baiduKey: 'k', deeplKey: 'x' });
        assert.deepEqual(withCreds, ['tencent', 'baidu', 'deepl']);

        const { cache } = await freshCache();
        const youdao = fakeProvider('youdao', async () => {
            throw new Error('youdao down');
        });
        const tencent = fakeProvider('tencent', async () => {
            throw new Error('tencent 503');
        });
        const baidu = fakeProvider('baidu', async (lines) => lines.map((l) => `B:${l}`));
        const result = await translateLyricLines(['Hello world', 'How are you'], 'zh-CN', {
            cache,
            credentials: { baiduAppId: 'app', baiduKey: 'key' },
            providers: { youdao, tencent, baidu },
        });
        assert.deepEqual(result, ['B:Hello world', 'B:How are you']);
        assert.equal(baidu.calls, 1);
    });

    it('所有服务失败返回 null 且不写缓存', async () => {
        const { dir, cache } = await freshCache();
        const failing = fakeProvider('youdao', async () => {
            throw new Error('down');
        });
        const lines = ['Hello world', 'How are you'];
        const result = await translateLyricLines(lines, 'zh-CN', {
            cache,
            providers: { youdao: failing },
        });
        assert.equal(result, null);
        const files = await fs.readdir(dir).catch((): string[] => []);
        assert.deepEqual(files, []);
    });

    it('返回行数与请求不一致时整块放弃并降级到下一个服务', async () => {
        const { cache } = await freshCache();
        const broken = fakeProvider('youdao', async () => ['只有一行']);
        const working = fakeProvider('tencent', async (lines) => lines.map((l) => `T:${l}`));
        const result = await translateLyricLines(['Hello world', 'How are you'], 'zh-CN', {
            cache,
            providers: { youdao: broken, tencent: working },
        });
        assert.deepEqual(result, ['T:Hello world', 'T:How are you']);
        assert.equal(broken.calls, 1);
        assert.equal(working.calls, 1);
    });

    it('长歌词按 40 行分块请求，块内行序与整体对齐不变', async () => {
        const { cache } = await freshCache();
        const lines = Array.from({ length: 85 }, (_, i) => `line ${i}`);
        const youdao = fakeProvider('youdao', async (chunk) => chunk.map((l) => `译文 ${l}`));
        const result = await translateLyricLines(lines, 'zh-CN', {
            cache,
            providers: { youdao },
        });
        assert.equal(youdao.calls, Math.ceil(85 / MAX_LINES_PER_CHUNK));
        assert.equal(result?.length, 85);
        assert.equal(result?.[0], '译文 line 0');
        assert.equal(result?.[40], '译文 line 40');
        assert.equal(result?.[84], '译文 line 84');
    });

    it('没有可翻译行（纯中文译文已由调用方跳过 / 纯音乐）直接返回 null', async () => {
        const { cache } = await freshCache();
        let called = false;
        const youdao = fakeProvider('youdao', async (lines) => {
            called = true;
            return lines;
        });
        const result = await translateLyricLines(['', '♪', '[Instrumental]'], 'zh-CN', {
            cache,
            providers: { youdao },
        });
        assert.equal(result, null);
        assert.equal(called, false);
    });
});

describe('译文磁盘缓存', () => {
    it('缓存键由目标语言 + 原文决定，不同目标语言 key 不同', () => {
        const a = translationCacheKey('hello\nworld', 'zh-CN');
        const b = translationCacheKey('hello\nworld', 'zh-CN');
        const c = translationCacheKey('hello\nworld', 'en');
        assert.equal(a, b);
        assert.notEqual(a, c);
        assert.match(a, /^[a-f0-9]{64}$/);
    });

    it('读写往返、损坏 JSON / 行数不符按未命中、非法 key 安全返回 null', async () => {
        const { cache } = await freshCache();
        const key = translationCacheKey('hello', 'zh-CN');
        await cache.write(key, ['你好', '']);
        assert.deepEqual(await cache.read(key, 2), ['你好', '']);
        assert.equal(await cache.read(key, 3), null);
        assert.equal(await cache.read('../../etc/passwd', 1), null);

        await fs.writeFile(path.join((cache as any).dir, `${key}.json`), '{broken', 'utf8');
        assert.equal(await cache.read(key, 2), null);
    });

    it('超过条数上限时按 mtime 淘汰最旧的条目到目标比例', async () => {
        const { dir, cache } = await freshCache({
            maxEntries: 4,
            maxBytes: 1_000_000,
            targetRatio: 0.5,
        });
        const base = Date.now() - 100_000;
        for (let i = 0; i < 5; i += 1) {
            const key = translationCacheKey(`line-${i}`, 'zh-CN');
            await cache.write(key, [`译文-${i}`]);
            const file = path.join(dir, `${key}.json`);
            const time = new Date(base + i * 1000);
            await fs.utimes(file, time, time);
        }
        await cache.prune();
        const remaining = (await fs.readdir(dir)).filter((f) => f.endsWith('.json'));
        assert.ok(remaining.length <= 2, `剩余 ${remaining.length} 条`);
        // 最新的两条应保留，最旧的两条应被删
        const newestKey = `${translationCacheKey('line-4', 'zh-CN')}.json`;
        assert.ok(remaining.includes(newestKey));
        const oldestKey = `${translationCacheKey('line-0', 'zh-CN')}.json`;
        assert.ok(!remaining.includes(oldestKey));
    });

    it('超过字节上限同样触发淘汰；clear 只删缓存文件', async () => {
        const { dir, cache } = await freshCache({
            maxEntries: 100,
            maxBytes: 120,
            targetRatio: 0.5,
        });
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(path.join(dir, 'keep.txt'), 'not cache');
        for (let i = 0; i < 4; i += 1) {
            await cache.write(translationCacheKey(`x${i}`, 'zh-CN'), [
                '这是一段足够长的译文'.repeat(3),
            ]);
        }
        const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.json'));
        const total = (
            await Promise.all(files.map(async (f) => (await fs.stat(path.join(dir, f))).size))
        ).reduce((a, b) => a + b, 0);
        assert.ok(total <= 120, `总大小 ${total}`);
        await cache.clear();
        assert.deepEqual(
            (await fs.readdir(dir)).filter((f) => f.endsWith('.json')),
            [],
        );
        assert.ok((await fs.readdir(dir)).includes('keep.txt'));
    });
});

describe('翻译服务商协议解析（注入假 fetch）', () => {
    const ctxWith = (fetchImpl: FetchLike, creds: Record<string, string> = {}) => ({
        fetch: fetchImpl,
        timeoutMs: 100,
        credentials: creds,
    });

    it('有道：签名请求 + tran 按行拆分', async () => {
        let url = '';
        const fetchImpl: FetchLike = async (u) => {
            url = u;
            return {
                ok: true,
                status: 200,
                json: async () => ({ fanyi: { type: 'en2zh-CHS', tran: '你好\n世界' } }),
                text: async () => '',
            };
        };
        const result = await youdaoProvider.translateLines(['hello', 'world'], ctxWith(fetchImpl));
        assert.deepEqual(result, ['你好', '世界']);
        assert.ok(url.includes('to=zh-CHS') && url.includes('sign=') && url.includes('q=hello'));
        // 校验签名：md5(client + q + t + secret + md5(q + keyfrom))
        const params = new URL(url).searchParams;
        const q = params.get('q')!;
        const t = params.get('t')!;
        const md5 = (v: string) => createHash('md5').update(v).digest('hex');
        const expected = md5(
            `webmain${q}${t}t2he2k4m2g6QKRigK0KAmSpXKgAezyWg${md5(`${q}webfanyi.webmain`)}`,
        );
        assert.equal(params.get('sign'), expected);
    });

    it('有道：方向反转 / 空译文 / 行数不符 / HTTP 错误都抛错', async () => {
        const mk =
            (payload: any, ok = true): FetchLike =>
            async () => ({
                ok,
                status: ok ? 200 : 500,
                json: async () => payload,
                text: async () => '',
            });
        await assert.rejects(() =>
            youdaoProvider.translateLines(
                ['hello'],
                ctxWith(mk({ fanyi: { type: 'zh-CHS2en', tran: 'x' } })),
            ),
        );
        await assert.rejects(() =>
            youdaoProvider.translateLines(['hello'], ctxWith(mk({ fanyi: { tran: '  ' } }))),
        );
        await assert.rejects(() =>
            youdaoProvider.translateLines(['a', 'b'], ctxWith(mk({ fanyi: { tran: '只有一行' } }))),
        );
        await assert.rejects(() =>
            youdaoProvider.translateLines(['hello'], ctxWith(mk({}, false))),
        );
    });

    it('腾讯 Transmart：text_list 传入、auto_translation 等长返回', async () => {
        let body: any = null;
        const fetchImpl: FetchLike = async (_u, init) => {
            body = JSON.parse(init?.body ?? '{}');
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    header: { ret_code: 'succ' },
                    auto_translation: ['你好', '世界'],
                }),
                text: async () => '',
            };
        };
        const result = await tencentProvider.translateLines(
            ['こんにちは', '世界'],
            ctxWith(fetchImpl),
        );
        assert.deepEqual(result, ['你好', '世界']);
        assert.deepEqual(body.source.text_list, ['こんにちは', '世界']);
        assert.equal(body.target.lang, 'zh');
        assert.equal(body.header.fn, 'auto_translation');
    });

    it('腾讯 Transmart：ret_code 非 succ / 数组长度不符抛错', async () => {
        const mk =
            (payload: any): FetchLike =>
            async () => ({
                ok: true,
                status: 200,
                json: async () => payload,
                text: async () => '',
            });
        await assert.rejects(() =>
            tencentProvider.translateLines(['a'], ctxWith(mk({ header: { ret_code: 'error' } }))),
        );
        await assert.rejects(() =>
            tencentProvider.translateLines(
                ['a', 'b'],
                ctxWith(mk({ header: { ret_code: 'succ' }, auto_translation: ['x'] })),
            ),
        );
    });

    it('百度：按 MD5(appid+q+salt+key) 签名，缺少密钥直接抛错', async () => {
        await assert.rejects(() =>
            baiduProvider.translateLines(
                ['hello'],
                ctxWith(async () => {
                    throw new Error('should not request');
                }),
            ),
        );
        let form: URLSearchParams | null = null;
        const fetchImpl: FetchLike = async (_u, init) => {
            form = new URLSearchParams(init?.body ?? '');
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    from: 'en',
                    to: 'zh',
                    trans_result: [{ src: 'hello', dst: '你好' }],
                }),
                text: async () => '',
            };
        };
        const result = await baiduProvider.translateLines(
            ['hello'],
            ctxWith(fetchImpl, { baiduAppId: '2024', baiduKey: 'secret' }),
        );
        assert.deepEqual(result, ['你好']);
        const md5 = (v: string) => createHash('md5').update(v).digest('hex');
        assert.equal(form!.get('sign'), md5(`2024hello${form!.get('salt')}secret`));
        assert.equal(form!.get('to'), 'zh');
    });

    it('DeepL：免费版 Key 走 api-free 域名，正文按 text 数组发送', async () => {
        let url = '';
        let body: any = null;
        const fetchImpl: FetchLike = async (u, init) => {
            url = u;
            body = JSON.parse(init?.body ?? '{}');
            return {
                ok: true,
                status: 200,
                json: async () => ({ translations: [{ text: '你好' }, { text: '世界' }] }),
                text: async () => '',
            };
        };
        const result = await deeplProvider.translateLines(
            ['Hello', 'World'],
            ctxWith(fetchImpl, { deeplKey: 'abc:fx' }),
        );
        assert.deepEqual(result, ['你好', '世界']);
        assert.ok(url.includes('api-free.deepl.com'));
        assert.deepEqual(body.text, ['Hello', 'World']);
        assert.equal(body.target_lang, 'ZH');
    });

    it('fetchWithTimeout：请求挂起时超时中止并抛错', async () => {
        const hanging: FetchLike = (_u, init) =>
            new Promise((_, reject) => {
                init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
            });
        await assert.rejects(
            () => fetchWithTimeout(hanging, 'https://x', {}, 30),
            /timeout|aborted/,
        );
    });
});
