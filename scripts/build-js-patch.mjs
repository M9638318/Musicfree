/**
 * 生成增量更新补丁包（.mfpatch）：
 *   node scripts/build-js-patch.mjs --version js-1.0.8.1 --notes "修复入口"
 *
 * 步骤：Metro bundle → hermesc 编译成 Hermes bytecode → 写 manifest.json →
 * 打包 zip → 输出 hot-update.json。补丁只替换 JS bundle，不新增图片 / 原生资源。
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ktFile = path.join(
    root,
    'android/app/src/main/java/fun/upup/musicfree/hotUpdate/HotUpdateStorage.kt',
);

function arg(name, fallback) {
    const i = process.argv.indexOf(`--${name}`);
    if (i < 0) return fallback;
    const value = process.argv[i + 1];
    if (!value || value.startsWith('--')) {
        throw new Error(`--${name} 缺少值`);
    }
    return value;
}

function sha256(file) {
    return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function detectHermesc() {
    const dir =
        process.platform === 'darwin'
            ? 'osx-bin'
            :         process.platform === 'win32'
              ? 'win64-bin'
              : 'linux64-bin';
    const exe = path.join(
        root,
        'node_modules/hermes-compiler/hermesc',
        dir,
        process.platform === 'win32' ? 'hermesc.exe' : 'hermesc',
    );
    if (!fs.existsSync(exe)) {
        throw new Error(`找不到 hermesc：${exe}，请先 npm install`);
    }
    return exe;
}

const version = arg('version');
if (!/^[A-Za-z0-9._-]{1,64}$/.test(version)) {
    throw new Error('--version 只能含字母、数字、点、下划线、连字符（最长 64）');
}
const notes = arg('notes', '');
const outDir = path.resolve(root, arg('out', 'dist/patch'));
const kt = fs.readFileSync(ktFile, 'utf8');
const hostMatch = /const val HOST_VERSION = "(host-\d+)"/.exec(kt);
if (!hostMatch) {
    throw new Error('无法从 HotUpdateStorage.kt 读取 HOST_VERSION');
}
const minHostVersion = hostMatch[1];
const tagVersion = version.replace(/^js-/, '');
const releaseUrl =
    arg('release-url', '') ||
    `https://github.com/M9638318/Musicfree/releases/download/js-patch-${tagVersion}/MusicFree-${version}.mfpatch`;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-patch-'));
const plain = path.join(tmp, 'plain.jsbundle');
const bundle = path.join(tmp, 'bundle.jsbundle');
const manifestPath = path.join(tmp, 'manifest.json');

console.log(`[1/4] Metro bundle (host=${minHostVersion}, version=${version})`);
spawnSync(
    'npx',
    [
        'react-native',
        'bundle',
        '--platform',
        'android',
        '--dev',
        'false',
        '--entry-file',
        'index.js',
        '--bundle-output',
        plain,
        '--assets-dest',
        path.join(tmp, 'assets'),
    ],
    { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' },
);
if (!fs.existsSync(plain)) {
    throw new Error('Metro 未产出 bundle');
}

console.log('[2/4] Hermes bytecode 编译');
// hermesc 会对第三方库输出大量无害告警，捕获后只在失败时展示末尾
const hermes = spawnSync(
    detectHermesc(),
    ['-emit-binary', '-out', bundle, plain],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
);
if (hermes.status !== 0) {
    console.error((hermes.stderr || '').split('\n').slice(-30).join('\n'));
    throw new Error('hermesc 编译失败');
}
const bundleSha = sha256(bundle);
fs.writeFileSync(
    manifestPath,
    JSON.stringify(
        { version, minHostVersion, sha256: bundleSha, notes },
        null,
        2,
    ) + '\n',
);

fs.mkdirSync(outDir, { recursive: true });
const patchName = `MusicFree-${version}.mfpatch`;
const patchPath = path.join(outDir, patchName);
console.log('[3/4] 打包 .mfpatch');
execFileSync('zip', ['-j', '-X', '-q', patchPath, bundle, manifestPath], {
    stdio: 'inherit',
});
const patchSha = sha256(patchPath);

console.log('[4/4] 生成 hot-update.json');
const online = {
    version,
    minHostVersion,
    sha256: patchSha,
    url: releaseUrl,
    notes,
};
const onlinePath = path.join(outDir, 'hot-update.json');
fs.writeFileSync(onlinePath, JSON.stringify(online, null, 2) + '\n');
fs.rmSync(tmp, { recursive: true, force: true });

console.log('\n补丁已生成：');
console.log(`  ${patchPath} (${fs.statSync(patchPath).size} bytes)`);
console.log(`  补丁 SHA256: ${patchSha}`);
console.log(`  bundle SHA256: ${bundleSha}`);
console.log(`  ${onlinePath}`);
console.log(
    `\n发布步骤：将 ${patchName} 上传到 Release 的 js-patch-${tagVersion} 标签，再把 hot-update.json 覆盖到仓库根目录。`,
);
