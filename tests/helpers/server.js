/**
 * A minimal static file server for the browser tests and the screenshot script,
 * so that no extra dependency is needed to serve the editor.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const TYPES = {
    '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
    '.png': 'image/png', '.json': 'application/json', '.tex': 'text/plain', '.pdf': 'application/pdf'
};

// Starts a server on a free port; resolves to { url, close }
export function startServer(root = ROOT) {
    const server = http.createServer((req, res) => {
        const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
        let file = path.join(root, urlPath);
        if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
        if (urlPath.endsWith('/')) file = path.join(file, 'index.html');
        fs.readFile(file, (err, data) => {
            if (err) { res.writeHead(404).end('Not found'); return; }
            res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
            res.end(data);
        });
    });
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        resolve({ url: `http://127.0.0.1:${port}/`, close: () => new Promise(r => server.close(r)) });
    }));
}
