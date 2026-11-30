// The editor in a real browser (headless Chromium via Playwright): drawing, tools, import, links, autosave, phones
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../helpers/server.js';
import { launch, openEditor, waitForStart, getState, getLibrary, getCode, clickAt, tapAt, dragFromTo } from '../helpers/editor.js';
import { PUBLIC_LINKS } from '../helpers/files.js';
import { buildGallery, permalink, pictureTikz } from '../../tools/examples.js';
import { pxToTikz } from '../../js/geometry.js';

let server, browser;
before(async () => { server = await startServer(); browser = await launch(); });
after(async () => { await browser?.close(); await server?.close(); });

const tikzPts = (c) => c.pts.map(p => { const t = pxToTikz(p.x, p.y); return [t.x, t.y]; });
const localLink = (url) => `p=${url.split('#p=')[1]}`;

async function drawCurve(page, points) {
    for (const [x, y] of points) {
        await clickAt(page, x, y);
        await page.waitForTimeout(500); // not a double-click, which would end the curve
    }
    await page.keyboard.press('Enter');
}

async function importTikz(page, text) {
    const hasPictures = (await getLibrary(page)).tabs.length > 0;
    await page.click('#btn-open-code');
    // With a library, the code window first fills itself with the current picture and its link
    if (hasPictures) await page.waitForFunction(() => document.getElementById('latex-io').value.startsWith('% http'));
    await page.fill('#latex-io', text);
    await page.click('#btn-import');
}

// Every picture of the open library, exported by the editor itself
function exportAll(page) {
    return page.evaluate(async () => {
        const { getLibrary, saveCurrentTab } = await import('/js/library.js');
        const { generateTikzString } = await import('/js/tikz-parser.js');
        saveCurrentTab();
        return getLibrary().map(t => generateTikzString(t.curves, t.bbox, '', { s: t.scale, xs: t.xscale, ys: t.yscale },
            { dotSize: t.dotSize, tickLength: t.tickLength, labelSize: t.labelSize }, t.annotations || [], t.bboxMode === 'manual'));
    });
}

test('the editor starts without errors, with an empty library and the Curve tool', async () => {
    const page = await openEditor(browser, server.url);
    const s = await getState(page);
    assert.equal(s.mode, 'edit');
    assert.equal(s.curves.length, 0);
    assert.equal((await getLibrary(page)).tabs.length, 0);
    assert.deepEqual(page.errors, []);
    await page.context().close();
});

test('clicking points draws a curve, snapped to the grid, and the code window shows its TikZ', async () => {
    const page = await openEditor(browser, server.url);
    await drawCurve(page, [[0.1, 0.05], [1.05, 0.9], [2, -0.1]]);
    const s = await getState(page);
    assert.equal(s.curves.length, 1);
    assert.deepEqual(tikzPts(s.curves[0]), [[0, 0], [1, 1], [2, 0]]);
    assert.equal((await getLibrary(page)).tabs.length, 1, 'the first click creates the first picture');
    assert.ok((await getCode(page)).includes('\\draw[line width = 0.8] (0, 0) to[curve through={(1, 1)}] (2, 0);'));
    assert.deepEqual(page.errors, []);
    await page.context().close();
});

test('undo and redo', async () => {
    const page = await openEditor(browser, server.url);
    await drawCurve(page, [[0, 0], [1, 1], [2, 0]]);
    const full = await getState(page);
    await page.keyboard.press('Control+z');
    const undone = await getState(page);
    assert.notDeepEqual(undone.curves, full.curves);
    await page.keyboard.press('Control+y');
    assert.deepEqual((await getState(page)).curves, full.curves);
    await page.context().close();
});

test('the Tick tool puts a tick on the curve that is clicked', async () => {
    const page = await openEditor(browser, server.url);
    await drawCurve(page, [[0, 0], [2, 0]]);
    await page.keyboard.press('k');
    await clickAt(page, 1, 0);
    const [c] = (await getState(page)).curves;
    assert.equal(c.marks.length, 1);
    assert.equal(c.marks[0].type, 'tick');
    assert.match(await getCode(page), /\\node\[hobby tick, rotate=0\] at \(1, 0\) \{\};/);
    await page.context().close();
});

test('TikZ pasted into the code window is imported, and unreadable parts are reported first', async () => {
    const page = await openEditor(browser, server.url);
    await importTikz(page, '\\begin{tikzpicture}\n\\draw (0, 0) to (2, 2);\n\\draw (0, 2) to (2, 0);\n\\end{tikzpicture}');
    assert.equal((await getState(page)).curves.length, 2);

    await importTikz(page, '\\begin{tikzpicture}\n\\draw (0, 0) to (3, 1);\n\\draw (1, 1) circle (1);\n\\end{tikzpicture}');
    await page.waitForSelector('#parse-warning', { state: 'visible' });
    assert.match(await page.textContent('#parse-warning-text'), /circle/);
    assert.equal((await getState(page)).curves.length, 2, 'nothing changes before the warning is answered');
    await page.click('#btn-parse-anyway');
    const s = await getState(page);
    assert.deepEqual(s.curves.map(tikzPts), [[[0, 0], [3, 1]]]);
    assert.ok(!(await getCode(page)).includes('circle'));
    assert.deepEqual(page.errors, []);
    await page.context().close();
});

test('an unreadable command leaves no stray point behind', async () => {
    const page = await openEditor(browser, server.url);
    await importTikz(page, '\\begin{tikzpicture}\n\\draw (0, 0) to (3, 1);\n\\draw (1, 1) circle (1);\n\\end{tikzpicture}');
    await page.click('#btn-parse-anyway');
    const s = await getState(page);
    await page.context().close();
    assert.deepEqual(s.curves.map(tikzPts), [[[0, 0], [3, 1]]]);
});

test('the Node tool marks every crossing at once', async () => {
    const page = await openEditor(browser, server.url);
    await importTikz(page, '\\begin{tikzpicture}\n\\draw (0, 0) to (2, 2);\n\\draw (0, 2) to (2, 0);\n\\draw (3, 0) to[curve through={(4, 1)}] (5, 0);\n\\end{tikzpicture}');
    await page.keyboard.press('n');
    await page.fill('#ui-node-label', '$q_#$');
    await page.click('#btn-mark-all-nodes');
    const marks = (await getState(page)).curves.flatMap(c => c.marks || []);
    assert.equal(marks.length, 1);
    assert.ok(marks[0].node);
    assert.match(await getCode(page), /\\node\[hobby dot, label=\{\[hobby label\][\d.]+:\{\$q_1\$\}\}\] at \(1, 1\) \{\};/);
    await page.context().close();
});

test('the Select tool selects with a box and mirrors the selection', async () => {
    const page = await openEditor(browser, server.url);
    await importTikz(page, '\\begin{tikzpicture}\n\\draw (0, 0) to[curve through={(1, 1)}] (2, 0);\n\\draw (4, 0) to (5, 1);\n\\end{tikzpicture}');
    await page.keyboard.press('s');
    await dragFromTo(page, [-0.5, 1.5], [2.5, -0.5]);
    assert.deepEqual((await getState(page)).selection, [0], 'only the curve completely inside the box');
    await page.fill('#ui-sel-mirror-x', '3');
    await page.click('#btn-sel-mirror-x');
    const s = await getState(page);
    assert.deepEqual(tikzPts(s.curves[0]), [[4, 0], [5, 1], [6, 0]]);
    assert.deepEqual(tikzPts(s.curves[1]), [[4, 0], [5, 1]], 'the other curve stays');
    await page.context().close();
});

test('a permalink opens the library exactly as it was', async () => {
    const library = buildGallery();
    const page = await openEditor(browser, server.url, { hash: localLink(permalink(library, 2)), tabs: library.length });
    const { tabs, active } = await getLibrary(page);
    assert.deepEqual(tabs.map(t => t.name), library.map(t => t.name));
    assert.equal(active, 2);
    assert.deepEqual(await exportAll(page), library.map(t => pictureTikz(t)));
    assert.deepEqual(page.errors, []);
    await page.context().close();
});

test('the link button gives a link that reopens the same picture', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: server.url.replace(/\/$/, '') });
    const page = await openEditor(browser, server.url, { context });
    await drawCurve(page, [[0, 0], [1, 1.5], [3, 0.5]]);
    await page.keyboard.press('d');
    await clickAt(page, 1, 1.5);
    await page.click('#btn-copy-link');
    await page.waitForFunction(async () => (await navigator.clipboard.readText()).includes('#p='));
    const link = await page.evaluate(() => navigator.clipboard.readText());
    const before = await exportAll(page);

    const other = await openEditor(browser, server.url, { hash: localLink(link), tabs: 1 });
    assert.deepEqual(await exportAll(other), before);
    await context.close();
    await other.context().close();
});

test('links shared from the public editor before markings existed still open', async () => {
    for (const { name, url } of PUBLIC_LINKS) {
        const page = await openEditor(browser, server.url, { hash: localLink(url) });
        const { tabs } = await getLibrary(page);
        assert.ok(tabs.length > 0, name);
        const drawn = await page.locator('#curves-group path').count();
        assert.ok(drawn > 0, `${name}: nothing is drawn`);
        const all = await exportAll(page);
        all.forEach((t, i) => assert.ok(t.includes('\\draw') || tabs[i].curves.every(c => c.pts.length < 2), `${name}: ${tabs[i].name}`));
        assert.deepEqual(page.errors, [], name);
        await page.context().close();
    }
});

test('autosave brings the picture back after a reload', async () => {
    const page = await openEditor(browser, server.url);
    await drawCurve(page, [[0, 0], [1, 1], [2, 0]]);
    const drawn = (await getState(page)).curves;
    await page.waitForTimeout(2000); // autosave runs every 1.5 s
    await page.reload();
    await waitForStart(page, 1);
    assert.deepEqual((await getState(page)).curves, drawn);
    await page.context().close();
});

test('on a phone, a shared link opens for viewing, so a tap does not change the picture', async () => {
    const library = buildGallery();
    const page = await openEditor(browser, server.url, { hash: localLink(permalink(library, 0)), tabs: library.length,
        viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true });
    const s = await getState(page);
    assert.equal(s.mode, 'pan');
    await tapAt(page, 3, 1);
    await page.waitForTimeout(300);
    assert.deepEqual((await getState(page)).curves, s.curves);
    assert.deepEqual(page.errors, []);
    await page.context().close();
});
