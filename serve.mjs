// Serves dist/ on this computer: node serve.mjs [port]

import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';

const root = join(import.meta.dirname, 'dist');
const port = Number(process.argv[2] ?? 8080);
const types = {
    '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.jpg': 'image/jpeg', '.js': 'text/javascript', '.mp4': 'video/mp4', '.png': 'image/png',
    '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json',
};

createServer((request, response) => {
    let path;
    try {
        path = normalize(decodeURIComponent(new URL(request.url, 'http://localhost').pathname));
        path = join(root, /[\\/]$/.test(path) ? join(path, 'index.html') : path);
        if (!path.startsWith(root) || !statSync(path).isFile()) {
            throw new Error('Not a file');
        }
    } catch {
        response.writeHead(404).end();
        return;
    }
    response.writeHead(200, { 'Content-Type': types[extname(path)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
    createReadStream(path).pipe(response);
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}/`));
