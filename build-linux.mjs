// Packs the app as a program for Linux into dist-linux/: a web server for this computer and the files of dist/.
//
//   node build-linux.mjs    after "node build.mjs"; needs Linux, blood and clang

import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';

process.chdir(import.meta.dirname);

const name = `timekeeper-blood-linux-${process.arch === 'x64' ? 'x86_64' : process.arch}`;
const folder = `dist-linux/${name}`;

rmSync('dist-linux', { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
cpSync('dist', `${folder}/app`, { recursive: true });
cpSync('LICENSE', `${folder}/LICENSE`);

// Without "generic" the program could need instructions which only the processor of this computer has.
execFileSync('blood', ['build', 'timekeeper_server.main', '--release', '-o', `${folder}/timekeeper-blood`], {
    stdio: 'inherit', env: { ...process.env, BLOOD_CPU: 'generic' },
});
// A tar archive keeps the permission to run the program, which the ZIP archives of GitHub Actions lose.
execFileSync('tar', ['-czf', `dist-linux/${name}.tar.gz`, '-C', 'dist-linux', name], { stdio: 'inherit' });

console.log(`dist-linux/${name}.tar.gz`);
