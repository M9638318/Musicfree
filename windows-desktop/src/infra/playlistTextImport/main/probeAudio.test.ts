import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { probeAudioSize } from './probeAudio';

let server: http.Server;
let baseUrl = '';

before(async () => {
    server = http.createServer((req, res) => {
        const url = req.url ?? '/';
        if (url === '/range-trial') {
            res.writeHead(206, {
                'Content-Range': 'bytes 0-0/360000',
                'Content-Length': '1',
                'Content-Type': 'audio/mpeg',
            });
            res.end('x');
        } else if (url === '/range-full') {
            res.writeHead(206, {
                'Content-Range': 'bytes 0-0/2880000',
                'Content-Length': '1',
            });
            res.end('x');
        } else if (url === '/no-range') {
            res.writeHead(200, { 'Content-Length': '360000' });
            res.flushHeaders();
            setTimeout(() => res.destroy(), 300);
        } else if (url === '/416') {
            res.writeHead(416, { 'Content-Range': 'bytes */360000' });
            res.end();
        } else if (url === '/notfound') {
            res.writeHead(404);
            res.end();
        } else if (url === '/reset') {
            req.socket.destroy();
        } else if (url === '/hang') {
            // 永不响应，用于验证超时
        } else if (url === '/hls/index.m3u8') {
            res.writeHead(200);
            res.end('#EXTM3U');
        } else {
            res.writeHead(500);
            res.end();
        }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('音频大小 Range 探测（真实 HTTP）', () => {
    it('206 + Content-Range：拿到总长度并判为试听', async () => {
        const probe = await probeAudioSize({ url: `${baseUrl}/range-trial`, timeoutMs: 2000 });
        assert.deepEqual(probe, { totalBytes: 360000, rangeSupported: true, isHls: false });
    });

    it('206 + Content-Range 完整曲目', async () => {
        const probe = await probeAudioSize({ url: `${baseUrl}/range-full`, timeoutMs: 2000 });
        assert.deepEqual(probe, { totalBytes: 2880000, rangeSupported: true, isHls: false });
    });

    it('200 不支持 Range：用 Content-Length 估算并立即断开，不下载正文', async () => {
        const start = Date.now();
        const probe = await probeAudioSize({ url: `${baseUrl}/no-range`, timeoutMs: 2000 });
        assert.deepEqual(probe, { totalBytes: 360000, rangeSupported: false, isHls: false });
        // 服务器延迟 300ms 才销毁，只要在响应头返回时就 abort，耗时应远小于 300ms 很多
        assert.ok(Date.now() - start < 250);
    });

    it('416：`bytes */total` 同样拿到总长度', async () => {
        const probe = await probeAudioSize({ url: `${baseUrl}/416`, timeoutMs: 2000 });
        assert.deepEqual(probe, { totalBytes: 360000, rangeSupported: true, isHls: false });
    });

    it('HLS m3u8：不发起请求，返回 isHls 标记', async () => {
        const probe = await probeAudioSize({ url: `${baseUrl}/hls/index.m3u8`, timeoutMs: 2000 });
        assert.deepEqual(probe, { totalBytes: null, rangeSupported: false, isHls: true });
    });

    it('404：拿不到总长度，不误判', async () => {
        const probe = await probeAudioSize({ url: `${baseUrl}/notfound`, timeoutMs: 2000 });
        assert.equal(probe?.totalBytes, null);
    });

    it('连接被重置（网络中断）：返回 null，保守放行', async () => {
        const probe = await probeAudioSize({ url: `${baseUrl}/reset`, timeoutMs: 2000 });
        assert.equal(probe, null);
    });

    it('服务器挂起超时：返回 null', async () => {
        const start = Date.now();
        const probe = await probeAudioSize({ url: `${baseUrl}/hang`, timeoutMs: 150 });
        assert.equal(probe, null);
        assert.ok(Date.now() - start < 1500);
    });

    it('非 http(s) 地址直接返回 null', async () => {
        assert.equal(await probeAudioSize({ url: 'file:///C:/a.mp3', timeoutMs: 100 }), null);
    });
});

describe('音频大小探测：响应头变体（注入假 httpGet）', () => {
    it('支持 AxiosHeaders.get 形式的响应头，并在拿到头后销毁流', async () => {
        let destroyed = false;
        const probe = await probeAudioSize(
            { url: 'https://cdn.example.com/a.mp3', timeoutMs: 500 },
            async () => ({
                status: 206,
                headers: {
                    get: (name: string) =>
                        name.toLowerCase() === 'content-range' ? 'bytes 0-0/360000' : null,
                },
                data: {
                    destroy: () => {
                        destroyed = true;
                    },
                },
            }),
        );
        assert.equal(probe?.totalBytes, 360000);
        assert.equal(destroyed, true);
    });

    it('请求头带上 Range: bytes=0-0 与插件 UA', async () => {
        let capturedHeaders: Record<string, string> = {};
        await probeAudioSize(
            {
                url: 'https://cdn.example.com/a.mp3',
                timeoutMs: 500,
                userAgent: 'MyUA',
                headers: { Referer: 'https://x' },
            },
            async (_url, config) => {
                capturedHeaders = (config.headers ?? {}) as Record<string, string>;
                return { status: 200, headers: { 'content-length': '100' }, data: null };
            },
        );
        assert.equal(capturedHeaders.Range, 'bytes=0-0');
        assert.equal(capturedHeaders['User-Agent'], 'MyUA');
        assert.equal(capturedHeaders.Referer, 'https://x');
    });

    it('请求抛错：返回 null', async () => {
        const probe = await probeAudioSize(
            { url: 'https://cdn.example.com/a.mp3', timeoutMs: 500 },
            async () => {
                throw new Error('ECONNRESET');
            },
        );
        assert.equal(probe, null);
    });
});
