// Tests of the program for Linux, after "node build-linux.mjs". Elsewhere they are skipped, but never in the CI.

import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const output = join(import.meta.dirname, '../dist-linux');
const archive = existsSync(output) && readdirSync(output).find(name => name.endsWith('.tar.gz'));
const skip = !process.env.CI && (process.platform !== 'linux' || !archive) && 'the program for Linux is not built';
const PORT = 18080;

// "fetch" would resolve the dots itself.
const raw = path => new Promise((resolve, reject) => {
    const socket = connect(PORT, '127.0.0.1', () => socket.write(`GET ${path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`));
    let answer = '';
    socket.on('data', data => answer += data.toString('latin1')).on('end', () => resolve(answer)).on('error', reject);
});

test('the archive for Linux runs from any folder and serves the app', { skip }, async () => {
    const folder = mkdtempSync(join(tmpdir(), 'timekeeper-'));
    let server;
    try {
        execFileSync('tar', ['-xzf', join(output, archive), '-C', folder]);
        const root = join(folder, readdirSync(folder)[0]);
        server = spawn(join(root, 'timekeeper-blood'), [String(PORT)], { cwd: '/', stdio: ['ignore', 'pipe', 'inherit'] });
        const ended = new Promise(resolve => server.on('exit', resolve));
        const line = await Promise.race([new Promise(resolve => server.stdout.once('data', resolve)), ended]);
        assert.match(String(line), /http:\/\/localhost:18080\//);

        const base = `http://127.0.0.1:${PORT}/`;
        for (const [path, type] of [['', 'text/html'], ['js/app.js', 'text/javascript'], ['css/timekeeper.css', 'text/css'],
            ['timekeeper.wasm', 'application/wasm'], ['manifest.webmanifest', 'application/manifest+json'], ['video/timekeeper-blood.mp4', 'video/mp4']]) {
            const response = await fetch(base + path);
            assert.equal(response.status, 200, path);
            assert.ok(response.headers.get('content-type').startsWith(type), `${path}: ${response.headers.get('content-type')}`);
            assert.equal(response.headers.get('cache-control'), 'no-cache');
            assert.deepEqual(Buffer.from(await response.arrayBuffer()), readFileSync(join(root, 'app', path || 'index.html')), path);
        }
        assert.equal((await fetch(`${base}nowhere`)).status, 404);
        for (const path of ['/../LICENSE', '/%2e%2e/LICENSE', '/..%2fLICENSE', '/js/../../LICENSE', '/%ff']) {
            assert.doesNotMatch(await raw(path), /^HTTP\/1\.1 200|MIT License/, path);
        }

        server.kill('SIGTERM');
        assert.equal(await ended, 0);
    } finally {
        server?.kill('SIGKILL');
        rmSync(folder, { recursive: true, force: true });
    }
});
