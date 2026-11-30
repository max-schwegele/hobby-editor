/**
 * screenshots.js
 * Makes the pictures of the README from the example gallery (tools/examples.js):
 *   img/gallery/<name>.png    the LaTeX output of every example (needs pdflatex and pdftoppm)
 *   img/screenshot.png        the editor with the gallery open
 *   img/features/*.png        single features (markings, nodes, select, phone) and a large library
 * and writes examples/gallery.tex and the gallery section of README.md.
 *
 *   npm run screenshots
 *
 * Needs a network connection for MathJax, which typesets the labels in the editor.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startServer, ROOT } from '../tests/helpers/server.js';
import { launch, openEditor, clickAt, dragFromTo, frameView } from '../tests/helpers/editor.js';
import { buildGallery, permalink, libraryTex, updateReadme } from './examples.js';
import { PUBLIC_LINKS } from '../tests/helpers/files.js';

const out = (...p) => path.join(ROOT, ...p);
fs.mkdirSync(out('img', 'gallery'), { recursive: true });
fs.mkdirSync(out('img', 'features'), { recursive: true });

const library = buildGallery();
const index = (name) => library.findIndex(t => t.name === name);
fs.writeFileSync(out('examples', 'gallery.tex'), libraryTex(library, permalink(library)));
updateReadme(library);

// --- LaTeX output ---
function renderLatex() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hobby-gallery-'));
    const doc = [
        '\\documentclass[tikz,border=6pt]{standalone}',
        '\\usetikzlibrary{hobby}',
        `\\input{${out('examples', 'gallery.tex')}}`,
        '\\begin{document}',
        ...library.map(t => `\\HobbyCurve{${t.name}}`),
        '\\end{document}'
    ].join('\n');
    fs.writeFileSync(path.join(dir, 'gallery.tex'), doc);
    execFileSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', 'gallery.tex'], { cwd: dir, stdio: 'ignore' });
    library.forEach((t, i) => {
        execFileSync('pdftoppm', ['-r', '250', '-png', '-singlefile', '-f', String(i + 1), '-l', String(i + 1),
            path.join(dir, 'gallery.pdf'), out('img', 'gallery', t.name)]);
    });
    fs.rmSync(dir, { recursive: true, force: true });
}

// --- The editor ---
const SIDEBAR = 290; // the library sidebar covers the left of the canvas when it is open

// Parks the mouse: over the library (which then slides in) or on an empty spot at the right edge
async function mouseAway(page, showLibrary = false) {
    await page.evaluate(() => document.activeElement && document.activeElement.blur());
    const { width, height } = page.viewportSize();
    await page.mouse.move(showLibrary ? 5 : width - 3, showLibrary ? height / 2 : height / 3);
}

async function shot(page, file, { showLibrary = false } = {}) {
    await mouseAway(page, showLibrary);
    await page.waitForTimeout(600);
    await page.screenshot({ path: out('img', ...file.split('/')) });
}

async function renderEditor() {
    const server = await startServer();
    const browser = await launch();
    const open = (name, opts = {}) => openEditor(browser, server.url, {
        hash: `p=${permalink(library, index(name), server.url).split('#p=')[1]}`,
        tabs: library.length, mathjax: true, deviceScaleFactor: 2, ...opts
    });
    try {
        // Overview: the comb in the Curve tool
        let page = await open('comb', { viewport: { width: 1280, height: 720 } });
        await frameView(page, { left: SIDEBAR + 40, top: 40, right: 1240, bottom: 600 });
        await shot(page, 'screenshot.png', { showLibrary: true });
        await page.context().close();

        // Markings: a numbered series of ticks, selected in the Tick tool
        page = await open('stable-curve', { viewport: { width: 1100, height: 640 } });
        await frameView(page, { left: 60, top: 150, right: 1040, bottom: 540 });
        await page.keyboard.press('k');
        await clickAt(page, 1.3, 1.1);
        await shot(page, 'features/markings.png');
        await page.context().close();

        // Nodes: the Node tool shows every crossing
        page = await open('banana', { viewport: { width: 1100, height: 640 } });
        await frameView(page, { left: 160, top: 150, right: 940, bottom: 540 });
        await page.keyboard.press('n');
        await shot(page, 'features/nodes.png');
        await page.context().close();

        // Select: two curves selected, with the toolbar for duplicate, mirror, rotate and move
        page = await open('degeneration', { viewport: { width: 1100, height: 640 } });
        await frameView(page, { left: 60, top: 150, right: 1040, bottom: 540 });
        await page.keyboard.press('s');
        await dragFromTo(page, [6.1, 1.6], [8.9, -0.9]);
        await shot(page, 'features/select.png');
        await page.context().close();

        // A large library: the stable curves of genus 3 (already public), with one curve selected
        const genus3 = PUBLIC_LINKS.find(l => l.name === 'Stable genus 3 curves');
        page = await openEditor(browser, server.url, { hash: `p=${genus3.url.split('#p=')[1]}`, tabs: 42, mathjax: true,
            deviceScaleFactor: 2, viewport: { width: 1600, height: 850 } }); // wide enough for the curve toolbar beside the library
        await page.click('#tabs-container >> text="0nne"');
        await page.waitForTimeout(300);
        await frameView(page, { left: SIDEBAR + 80, top: 110, right: 1520, bottom: 720 });
        const [x, y] = await page.evaluate(async () => {
            const { state } = await import('/js/state.js');
            const { pxToTikz } = await import('/js/geometry.js');
            const c = state.curves.reduce((a, b) => (b.pts.length > a.pts.length ? b : a)); // the curve with the loops
            const p = pxToTikz(c.pts[1].x, c.pts[1].y);
            return [p.x, p.y];
        });
        await clickAt(page, x, y);
        await shot(page, 'features/library.png', { showLibrary: true });
        await page.context().close();

        // Phone: a shared link opens for viewing
        page = await open('stable-curve', { viewport: { width: 390, height: 760 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
        await frameView(page, { left: 16, top: 200, right: 374, bottom: 560 });
        await shot(page, 'features/phone.png');
        await page.context().close();
    } finally {
        await browser.close();
        await server.close();
    }
}

renderLatex();
console.log('LaTeX pictures written to img/gallery/');
await renderEditor();
console.log('Screenshots written to img/screenshot.png and img/features/');
