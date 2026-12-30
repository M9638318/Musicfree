/**
 * 音频总字节数探测（主进程）
 *
 * 发一个 `Range: bytes=0-0` 的 GET 请求，只看响应头里的总长度：
 * - 206：Content-Range 里的总字节数
 * - 416：Content-Range `bytes *\/total`
 * - 200：服务器不支持 Range，返回完整体，取 Content-Length（拿到头后立即销毁流）
 * - HLS（m3u8）/ 超时 / 网络中断 / 非 http(s)：返回 null 或 isHls 标记，由调用方保守放行
 *
 * 不下载音频正文：responseType 为 stream，读完响应头就 destroy。
 */
import axios from 'axios';
import { interpretSizeProbe, isHlsUrl, type IAudioSizeProbe } from '@common/trialDetect';

export interface IAudioSizeProbeRequest {
    url: string;
    headers?: Record<string, string>;
    userAgent?: string;
    timeoutMs: number;
}

type HttpGet = (
    url: string,
    config: Record<string, unknown>,
) => Promise<{
    status: number;
    headers: Record<string, unknown> | { get?: (name: string) => unknown };
    data?: { destroy?: () => void } | unknown;
}>;

const defaultHttpGet: HttpGet = async (url, config) =>
    axios.request({ url, method: 'GET', ...config }) as any;

function readHeader(
    headers: Record<string, unknown> | { get?: (name: string) => unknown } | undefined,
    name: string,
): string | null {
    if (!headers) return null;
    const getter = (headers as { get?: (n: string) => unknown }).get;
    if (typeof getter === 'function') {
        const value = getter.call(headers, name);
        return value == null ? null : String(value);
    }
    const lower = name.toLowerCase();
    for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === lower) {
            const value = (headers as Record<string, unknown>)[key];
            return value == null ? null : String(value);
        }
    }
    return null;
}

/** 探测音频总字节数；拿不到返回 null（调用方按「无法判断」保守放行） */
export async function probeAudioSize(
    request: IAudioSizeProbeRequest,
    httpGet: HttpGet = defaultHttpGet,
): Promise<IAudioSizeProbe | null> {
    const url = request.url?.trim();
    if (!url || !/^https?:\/\//i.test(url)) {
        return null;
    }
    if (isHlsUrl(url)) {
        return interpretSizeProbe({ url, status: null });
    }
    const headers: Record<string, string> = {
        ...(request.headers ?? {}),
        Range: 'bytes=0-0',
    };
    if (request.userAgent) {
        headers['User-Agent'] = request.userAgent;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), Math.max(1, request.timeoutMs));
    });

    try {
        const response = await Promise.race([
            httpGet(url, {
                headers,
                timeout: request.timeoutMs,
                responseType: 'stream',
                maxRedirects: 5,
                validateStatus: () => true,
            }),
            timeoutPromise,
        ]);
        if (!response) {
            return null;
        }
        try {
            const data = response.data as { destroy?: () => void } | undefined;
            data?.destroy?.();
        } catch {
            // 释放连接失败不影响结果
        }
        const status = typeof response.status === 'number' ? response.status : 0;
        if (status !== 206 && status !== 416 && status !== 200) {
            return interpretSizeProbe({ url, status });
        }
        const contentRange = readHeader(response.headers, 'content-range');
        const contentLength = readHeader(response.headers, 'content-length');
        return interpretSizeProbe({ url, status, contentRange, contentLength });
    } catch {
        // 网络中断 / 超时：无法判断
        return null;
    } finally {
        clearTimeout(timer);
    }
}
