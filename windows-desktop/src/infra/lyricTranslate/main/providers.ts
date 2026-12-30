/**
 * 歌词翻译服务商实现（主进程）
 *
 * - youdao：有道匿名网页接口（英 → 简中效果最好，国内稳定，无需用户密钥）
 * - tencent：腾讯交互翻译 Transmart（text_list 天然按行对齐，适合日 / 韩 / 俄等非拉丁语种，无需用户密钥）
 * - baidu：百度翻译开放平台（可选，需要用户在设置里填写自己的 AppID 与密钥，作为非英文歌词的后备）
 * - deepl：DeepL API（可选，需要用户填写自己的 API Key）
 *
 * 有道 / 腾讯的客户端标识来自公开网页端，不是用户密钥；需要 API Key 的服务一律读取用户在设置页填写的值。
 * 任何服务失败都抛错，由上层依次降级，不影响原歌词显示。
 */
import { createHash, randomBytes } from 'crypto';

type FetchInit = {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
};
type FetchResponse = {
    ok: boolean;
    status: number;
    json(): Promise<any>;
    text(): Promise<string>;
};
export type FetchLike = (url: string, init?: FetchInit) => Promise<FetchResponse>;

export interface IProviderCredentials {
    baiduAppId?: string;
    baiduKey?: string;
    deeplKey?: string;
}

export interface IProviderContext {
    fetch: FetchLike;
    timeoutMs: number;
    credentials: IProviderCredentials;
}

export type ProviderId = 'youdao' | 'tencent' | 'baidu' | 'deepl';

export interface ITranslationProvider {
    id: ProviderId;
    /** 翻译一组文本行，返回等长译文数组；任何异常都抛出 */
    translateLines(lines: string[], ctx: IProviderContext): Promise<string[]>;
}

/** 有道匿名接口（网页端）公开客户端标识 */
const YOUDAO_URL = 'https://dict.youdao.com/jsonapi_s?doctype=json&jsonversion=4';
const YOUDAO_KEYFROM = 'webfanyi.webmain';
const YOUDAO_CLIENT = 'webmain';
const YOUDAO_SECRET = 't2he2k4m2g6QKRigK0KAmSpXKgAezyWg';

const TENCENT_URL = 'https://transmart.qq.com/api/imt';
const BAIDU_URL = 'https://fanyi-api.baidu.com/api/trans/vip/translate';
const DEEPL_FREE_URL = 'https://api-free.deepl.com/v2/translate';
const DEEPL_PRO_URL = 'https://api.deepl.com/v2/translate';

const md5 = (value: string) => createHash('md5').update(value).digest('hex');

/** 带超时的 fetch：超时 / 网络错误都抛错 */
export async function fetchWithTimeout(
    fetchImpl: FetchLike,
    url: string,
    init: FetchInit,
    timeoutMs: number,
): Promise<FetchResponse> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            controller.abort();
            reject(new Error('translate request timeout'));
        }, timeoutMs);
    });
    try {
        return await Promise.race([
            fetchImpl(url, { ...init, signal: controller.signal }),
            timeout,
        ]);
    } finally {
        clearTimeout(timer);
    }
}

function youdaoTimestamp(query: string): string {
    return String(Date.now() + ((query + YOUDAO_KEYFROM).length % 10));
}

function youdaoSign(query: string, timestamp: string): string {
    const queryDigest = md5(query + YOUDAO_KEYFROM);
    return md5(`${YOUDAO_CLIENT}${query}${timestamp}${YOUDAO_SECRET}${queryDigest}`);
}

export const youdaoProvider: ITranslationProvider = {
    id: 'youdao',
    async translateLines(lines, ctx) {
        const query = lines.join('\n');
        const timestamp = youdaoTimestamp(query);
        const sign = youdaoSign(query, timestamp);
        const params = new URLSearchParams({
            q: query,
            from: 'auto',
            to: 'zh-CHS',
            t: timestamp,
            client: YOUDAO_CLIENT,
            sign,
            keyfrom: YOUDAO_KEYFROM,
        });
        const response = await fetchWithTimeout(
            ctx.fetch,
            `${YOUDAO_URL}&${params.toString()}`,
            { method: 'GET', headers: { 'User-Agent': 'Mozilla/5.0' } },
            ctx.timeoutMs,
        );
        if (!response.ok) {
            throw new Error(`youdao http ${response.status}`);
        }
        const data = await response.json();
        const direction = data?.fanyi?.type;
        if (typeof direction === 'string' && direction.toLowerCase() === 'zh-chs2en') {
            throw new Error('youdao reversed direction');
        }
        const tran = data?.fanyi?.tran;
        if (typeof tran !== 'string' || !tran.trim()) {
            throw new Error('youdao empty translation');
        }
        const translated = tran.replace(/\r\n?/g, '\n').split('\n');
        if (translated.length !== lines.length) {
            throw new Error('youdao line count mismatch');
        }
        return translated.map((line) => line.trim());
    },
};

export const tencentProvider: ITranslationProvider = {
    id: 'tencent',
    async translateLines(lines, ctx) {
        const clientKey = `browser-chrome-110.0.0-Windows 10-${randomBytes(6).toString('hex')}-${Date.now()}`;
        const response = await fetchWithTimeout(
            ctx.fetch,
            TENCENT_URL,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'User-Agent': 'Mozilla/5.0',
                },
                body: JSON.stringify({
                    header: { fn: 'auto_translation', client_key: clientKey },
                    type: 'plain',
                    model_category: 'normal',
                    source: { text_list: lines, lang: 'auto' },
                    target: { lang: 'zh' },
                }),
            },
            ctx.timeoutMs,
        );
        if (!response.ok) {
            throw new Error(`tencent http ${response.status}`);
        }
        const data = await response.json();
        if (data?.header?.ret_code !== 'succ') {
            throw new Error('tencent failed');
        }
        const translated = data.auto_translation;
        if (
            !Array.isArray(translated) ||
            translated.length !== lines.length ||
            translated.some((item: unknown) => typeof item !== 'string')
        ) {
            throw new Error('tencent invalid translation');
        }
        return (translated as string[]).map((line) => line.trim());
    },
};

/** 百度翻译开放平台（用户自有 AppID + 密钥）；须在百度控制台把本机出口 IP 加入白名单 */
export const baiduProvider: ITranslationProvider = {
    id: 'baidu',
    async translateLines(lines, ctx) {
        const appid = ctx.credentials.baiduAppId?.trim();
        const key = ctx.credentials.baiduKey?.trim();
        if (!appid || !key) {
            throw new Error('baidu credentials missing');
        }
        const query = lines.join('\n');
        const salt = String(Date.now());
        const sign = md5(`${appid}${query}${salt}${key}`);
        const body = new URLSearchParams({
            q: query,
            from: 'auto',
            to: 'zh',
            appid,
            salt,
            sign,
        }).toString();
        const response = await fetchWithTimeout(
            ctx.fetch,
            BAIDU_URL,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body,
            },
            ctx.timeoutMs,
        );
        if (!response.ok) {
            throw new Error(`baidu http ${response.status}`);
        }
        const data = await response.json();
        if (data?.error_code != null && String(data.error_code) !== '52000') {
            throw new Error(`baidu error ${data.error_code}`);
        }
        const result = data?.trans_result;
        if (!Array.isArray(result) || result.length !== lines.length) {
            throw new Error('baidu line count mismatch');
        }
        return result.map((item: { dst?: unknown }) =>
            typeof item?.dst === 'string' ? item.dst.trim() : '',
        );
    },
};

/** DeepL API（用户自有 Key，免费版 Key 以 :fx 结尾走 api-free 域名） */
export const deeplProvider: ITranslationProvider = {
    id: 'deepl',
    async translateLines(lines, ctx) {
        const key = ctx.credentials.deeplKey?.trim();
        if (!key) {
            throw new Error('deepl key missing');
        }
        const url = key.endsWith(':fx') ? DEEPL_FREE_URL : DEEPL_PRO_URL;
        const response = await fetchWithTimeout(
            ctx.fetch,
            url,
            {
                method: 'POST',
                headers: {
                    Authorization: `DeepL-Auth-Key ${key}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ text: lines, target_lang: 'ZH' }),
            },
            ctx.timeoutMs,
        );
        if (!response.ok) {
            throw new Error(`deepl http ${response.status}`);
        }
        const data = await response.json();
        const translations = data?.translations;
        if (!Array.isArray(translations) || translations.length !== lines.length) {
            throw new Error('deepl invalid translation');
        }
        const result: string[] = [];
        for (const item of translations) {
            if (typeof item?.text !== 'string') {
                throw new Error('deepl invalid translation');
            }
            result.push(item.text.trim());
        }
        return result;
    },
};
