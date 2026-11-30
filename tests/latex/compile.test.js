// The exported TikZ compiles with pdflatex and the hobby library (skipped if they are not installed)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { ROOT } from '../helpers/server.js';
import { libraryTex } from '../../tools/examples.js';
import { libraryPictures, decodePermalink, PUBLIC_LINKS, EXAMPLE_FILES } from '../helpers/files.js';

function latexMissing() {
    try {
        execFileSync('kpsewhich', ['tikzlibraryhobby.code.tex'], { stdio: 'pipe' }).toString().trim() || (() => { throw 0; })();
        execFileSync('pdflatex', ['--version'], { stdio: 'ignore' });
        return false;
    } catch (e) {
        return 'needs pdflatex with TikZ and the hobby package';
    }
}
const skip = latexMissing();

// Compiles a document that loads the library and shows every picture of it once
function compileLibrary(libraryText) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hobby-latex-'));
    try {
        fs.writeFileSync(path.join(dir, 'library.tex'), libraryText);
        const names = libraryPictures(libraryText).map(p => p.name);
        fs.writeFileSync(path.join(dir, 'doc.tex'), [
            '\\documentclass{article}', '\\usepackage{tikz}', '\\usetikzlibrary{hobby}', '\\input{library.tex}',
            // Called by name, since libraries of older versions had another wrapper command than \\HobbyCurve
            '\\begin{document}', ...names.map(n => `\\csname curve:${n}\\endcsname\\par`), '\\end{document}'
        ].join('\n'));
        const run = spawnSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', 'doc.tex'], { cwd: dir, encoding: 'utf8' });
        const log = fs.existsSync(path.join(dir, 'doc.log')) ? fs.readFileSync(path.join(dir, 'doc.log'), 'utf8') : run.stdout;
        const errors = log.split('\n').filter(l => l.startsWith('! '));
        return { ok: run.status === 0 && errors.length === 0, errors, pictures: names.length, tail: log.slice(-1500) };
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

const libraries = [
    ...PUBLIC_LINKS.map(({ name, url }) => [`the public link "${name}"`, () => libraryTex(decodePermalink(url).l, url)]),
    ...EXAMPLE_FILES.map(f => [`examples/${f}`, () => fs.readFileSync(path.join(ROOT, 'examples', f), 'utf8')])
];

for (const [label, text] of libraries) {
    test(`${label} compiles`, { skip }, () => {
        const r = compileLibrary(text());
        assert.ok(r.pictures > 0, 'no pictures');
        assert.ok(r.ok, `${r.errors.join('\n')}\n${r.tail}`);
    });
}
