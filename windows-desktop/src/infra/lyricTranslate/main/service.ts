/**
 * 歌词自动翻译服务（主进程）
 *
 * 策略：
 * 1. 优先使用插件自带译文（由调用方判断，带译文时根本不会发起翻译）
 * 2. 没有译文时：英文等拉丁语种先走有道匿名接口；日 / 韩 / 俄等非拉丁语种先走腾讯 Transmart
 * 3. 主服务失败时依次降级到用户配置了密钥的百度翻译 / DeepL
 * 4. 全部失败返回 null，调用方安静保留原歌词
 *
 * 按行对齐：整首歌的正文按行拼接后交给服务，要求返回行数与输入一致，不一致就整块放弃，宁可不显示也不错位。
 */
import {
    chunkLines,
    collectTranslatableLines,
    isPredominantlyLatin,
} from '../common/lyricTranslate';
import { TranslationCache, translationCacheKey } from './cache';
import {
    baiduProvider,
    deeplProvider,
    tencentProvider,
    youdaoProvider,
    type FetchLike,
    type IProviderContext,
    type IProviderCredentials,
    type ITranslationProvider,
    type ProviderId,
} from './providers';

/** 英文匿名接口在约 600 字符后会静默截断，留足余量按行分块；单块最多 40 行 */
export const MAX_CHARS_PER_CHUNK = 450;
export const MAX_LINES_PER_CHUNK = 40;

export interface ITranslateServiceDeps {
    cache: TranslationCache;
    credentials?: IProviderCredentials;
    fetchImpl?: FetchLike;
    timeoutMs?: number;
    /** 覆盖服务商列表（单测注入假实现） */
    providers?: Partial<Record<ProviderId, ITranslationProvider>>;
}

const DEFAULT_PROVIDERS: Record<ProviderId, ITranslationProvider> = {
    youdao: youdaoProvider,
    tencent: tencentProvider,
    baidu: baiduProvider,
    deepl: deeplProvider,
};

function hasCredentials(id: ProviderId, credentials: IProviderCredentials): boolean {
    if (id === 'baidu') return !!(credentials.baiduAppId?.trim() && credentials.baiduKey?.trim());
    if (id === 'deepl') return !!credentials.deeplKey?.trim();
    return true;
}

/** 按语种给出服务商尝试顺序 */
export function providerOrder(latin: boolean, credentials: IProviderCredentials): ProviderId[] {
    const order: ProviderId[] = latin
        ? ['youdao', 'tencent', 'baidu', 'deepl']
        : ['tencent', 'baidu', 'deepl'];
    return order.filter((id) => hasCredentials(id, credentials));
}

async function translateByProvider(
    provider: ITranslationProvider,
    items: ReturnType<typeof collectTranslatableLines>,
    lineCount: number,
    ctx: IProviderContext,
): Promise<string[] | null> {
    const output = new Array<string>(lineCount).fill('');
    let any = false;
    for (const chunk of chunkLines(items, MAX_CHARS_PER_CHUNK, MAX_LINES_PER_CHUNK)) {
        const translated = await provider.translateLines(
            chunk.map((item) => item.text),
            ctx,
        );
        if (!Array.isArray(translated) || translated.length !== chunk.length) {
            throw new Error(`${provider.id} line count mismatch`);
        }
        for (let i = 0; i < chunk.length; i += 1) {
            const value = translated[i];
            if (typeof value !== 'string') {
                throw new Error(`${provider.id} invalid translation`);
            }
            output[chunk[i].index] = value.trim();
            if (value.trim()) any = true;
        }
    }
    return any ? output : null;
}

/**
 * 把整首歌词按行翻成目标语言；返回与输入等长的译文数组（无需翻译的行为空串）。
 * 命中缓存直接返回；任何网络 / 协议失败都依次尝试下一个服务，全部失败返回 null。
 */
export async function translateLyricLines(
    lines: readonly string[],
    target: string,
    deps: ITranslateServiceDeps,
): Promise<string[] | null> {
    const items = collectTranslatableLines(lines);
    if (items.length === 0) {
        return null;
    }
    const source = lines.join('\n');
    const key = translationCacheKey(source, target);
    const cached = await deps.cache.read(key, lines.length);
    if (cached) {
        return cached;
    }

    const credentials = deps.credentials ?? {};
    const fetchImpl: FetchLike =
        deps.fetchImpl ?? ((url, init) => (globalThis.fetch as any)(url, init));
    const ctx: IProviderContext = {
        fetch: fetchImpl,
        timeoutMs: deps.timeoutMs ?? 8000,
        credentials,
    };
    const latin = isPredominantlyLatin(items.map((item) => item.text));
    const providers = { ...DEFAULT_PROVIDERS, ...(deps.providers ?? {}) };

    for (const id of providerOrder(latin, credentials)) {
        try {
            const result = await translateByProvider(providers[id], items, lines.length, ctx);
            if (result) {
                await deps.cache.write(key, result);
                return result;
            }
        } catch {
            // 该服务失败：安静降级到下一个
        }
    }
    return null;
}
