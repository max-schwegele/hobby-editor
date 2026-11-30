/**
 * Reading the editor's own file formats in the tests: library files and permalinks.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { ROOT } from './server.js';

// The pictures of a library file, as the editor's "Import library" finds them
export function libraryPictures(content) {
    const regex = /\\expandafter\\newcommand\\csname curve:(.*?)\\endcsname\[1\]\[\]\{\s*([\s\S]*?\\end\{tikzpicture\})/g;
    return [...content.matchAll(regex)].map(m => ({ name: m[1], tikz: m[2].replace(/,\s*#1|#1\s*,|#1/g, '') }));
}

// The data behind a permalink of the editor
export function decodePermalink(url) {
    let b64 = url.split('#p=')[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    return JSON.parse(zlib.inflateRawSync(Buffer.from(b64, 'base64')).toString());
}

// The links of the public README before markings existed (tests/fixtures/public-permalinks.tsv)
export const PUBLIC_LINKS = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'public-permalinks.tsv'), 'utf8')
    .trim().split('\n').map(l => { const [name, url] = l.split('\t'); return { name, url }; });

export const EXAMPLE_FILES = fs.readdirSync(path.join(ROOT, 'examples')).filter(f => f.endsWith('.tex')).sort();
