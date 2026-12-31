// Builds the app into dist/, which any web server for static files can serve.
//
//   node build.mjs                  compiles the Blood code; needs blood, clang and wasm-ld
//   node build.mjs --wasm <file>    takes a module which is compiled already

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';

const { wasm } = parseArgs({ options: { wasm: { type: 'string' } } }).values;
const compiled = wasm && resolve(wasm);
process.chdir(import.meta.dirname);

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
cpSync('web', 'dist', { recursive: true });
for (const name of ['poster.jpg', 'timekeeper-blood.mp4']) {
    cpSync(`video/${name}`, `dist/video/${name}`);
}
if (compiled) {
    cpSync(compiled, 'dist/timekeeper.wasm');
} else {
    execFileSync('blood', [
        'build', 'timekeeper_wasm.root', '--target', 'wasm32-unknown-unknown', '--emit', 'cdylib', '--opt', 'z', '-o', 'dist/timekeeper.wasm',
    ], { stdio: 'inherit' });
}

// The about page shows this. Without Git, for example in a source archive, the commit stays unknown.
const git = (...args) => {
    try {
        return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
        return '';
    }
};
const build = {
    version: /version: "([^"]+)"/.exec(readFileSync('core/package.blood', 'utf8'))[1],
    commit: git('rev-parse', 'HEAD'),
    isChanged: git('status', '--porcelain') !== '',
    time: Date.now(),
};
writeFileSync('dist/js/build.js', `export const build = ${JSON.stringify(build)};\n`);

// The service worker stores all of these when the app is installed. The video would be most of the download.
const files = readdirSync('dist', { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name !== 'service-worker.js' && !entry.name.endsWith('.mp4'))
    .map(entry => relative('dist', join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort()
    .map(path => [path, `sha256-${createHash('sha256').update(readFileSync(join('dist', path))).digest('base64')}`]);

const template = readFileSync('web/service-worker.js', 'utf8');
const version = createHash('sha256').update(template).update(JSON.stringify(files)).digest('hex').slice(0, 16);
writeFileSync('dist/service-worker.js', template
    .replace('__VERSION__', () => version)
    .replace('__FILES__', () => JSON.stringify(files, null, 4)));

console.log(`dist/: ${files.length + 1} files, version ${build.version}, commit ${build.commit.slice(0, 7) || 'unknown'}${build.isChanged ? ' with changes' : ''}`);
