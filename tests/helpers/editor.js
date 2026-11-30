/**
 * Helpers to drive the editor in a real browser (Playwright), shared by the browser tests and
 * tools/screenshots.js. They reach the editor's state through its own ES modules, which the page
 * has already loaded, so `import('/js/state.js')` in the page returns the live state.
 */
import { chromium } from 'playwright';

export async function launch() {
    return chromium.launch();
}

/**
 * Opens the editor and waits until it has started (and loaded the library of `hash`, if given).
 * options: viewport, deviceScaleFactor, isMobile, hasTouch, mathjax (default false: the CDN is blocked,
 * so the tests run offline and do not wait for it), hints (default false), tabs (expected number of tabs).
 */
export async function openEditor(browser, baseUrl, { hash = '', tabs = 0, viewport = { width: 1280, height: 800 },
    deviceScaleFactor = 1, isMobile = false, hasTouch = false, mathjax = false, hints = false, context = null } = {}) {
    const ctx = context || await browser.newContext({ viewport, deviceScaleFactor, isMobile, hasTouch });
    const page = await ctx.newPage();
    page.errors = [];
    page.on('pageerror', e => page.errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') page.errors.push(m.text()); });
    // Without MathJax the editor uses its own simple label preview; an empty script keeps the console clean
    if (!mathjax) await page.route('https://cdn.jsdelivr.net/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
    if (!hints) await page.addInitScript(() => { try { localStorage.setItem('hobby-editor.showHints', '0'); } catch (e) {} });
    await page.goto(baseUrl + (hash ? `#${hash.replace(/^#/, '')}` : ''));
    await waitForStart(page, tabs);
    if (mathjax) {
        await page.waitForFunction(() => window.MathJax && window.MathJax.startup && window.MathJax.startup.promise, null, { timeout: 30000 });
        await page.evaluate(() => window.MathJax.startup.promise);
        await page.waitForTimeout(300);
    }
    return page;
}

export async function waitForStart(page, tabs = 0) {
    await page.waitForFunction(async (tabs) => {
        const { state } = await import('/js/state.js');
        const { getLibrary } = await import('/js/library.js');
        return state.historyIndex >= 0 && getLibrary().length >= tabs && location.hash === '';
    }, tabs);
}

// The editor's state (curves, annotations, ...), as plain data
export function getState(page) {
    return page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        return JSON.parse(JSON.stringify({ curves: state.curves, annotations: state.annotations, mode: state.currentMode,
            activeMark: state.activeMark, selection: state.selection, bbox: state.bbox }));
    });
}

export function getLibrary(page) {
    return page.evaluate(async () => {
        const { getLibrary, getActiveTabIndex, saveCurrentTab } = await import('/js/library.js');
        saveCurrentTab();
        return JSON.parse(JSON.stringify({ tabs: getLibrary(), active: getActiveTabIndex() }));
    });
}

// The TikZ code the editor currently shows in its code window
export function getCode(page) {
    return page.locator('#latex-io').inputValue();
}

// Position on the screen (CSS px) of a point in TikZ coordinates
export function toScreen(page, x, y) {
    return page.evaluate(async ([x, y]) => {
        const { tikzToPx, scalePt } = await import('/js/geometry.js');
        const { getVisualScales } = await import('/js/ui.js');
        // The canvas shows the picture with its scale applied (unless "apply scale" is off)
        const svg = document.getElementById('workspace'), p = svg.createSVGPoint(), q = scalePt(tikzToPx(x, y), getVisualScales());
        p.x = q.x; p.y = q.y;
        const s = p.matrixTransform(svg.getScreenCTM());
        return { x: s.x, y: s.y };
    }, [x, y]);
}

export async function clickAt(page, x, y, options = {}) {
    const s = await toScreen(page, x, y);
    await page.mouse.click(s.x, s.y, options);
}

export async function tapAt(page, x, y) {
    const s = await toScreen(page, x, y);
    await page.touchscreen.tap(s.x, s.y);
}

export async function dragFromTo(page, [x0, y0], [x1, y1], steps = 8) {
    const a = await toScreen(page, x0, y0), b = await toScreen(page, x1, y1);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps });
    await page.mouse.up();
}

/**
 * Shows the picture's box inside the screen rectangle { left, top, right, bottom } (CSS px),
 * e.g. to keep it clear of the library sidebar and the toolbar in a screenshot.
 */
export async function frameView(page, rect) {
    await page.evaluate(async (rect) => {
        const { state } = await import('/js/state.js');
        const { scalePt } = await import('/js/geometry.js');
        const { getVisualScales } = await import('/js/ui.js');
        const svg = document.getElementById('workspace');
        const p1 = scalePt(state.bbox.p1, getVisualScales()), p2 = scalePt(state.bbox.p2, getVisualScales());
        const minX = Math.min(p1.x, p2.x), maxX = Math.max(p1.x, p2.x);
        const minY = Math.min(p1.y, p2.y), maxY = Math.max(p1.y, p2.y);
        const W = svg.clientWidth, H = svg.clientHeight;
        const k = Math.min((rect.right - rect.left) / (maxX - minX), (rect.bottom - rect.top) / (maxY - minY));
        state.vbWidth = W / k; state.vbHeight = H / k;
        state.vbX = (minX + maxX) / 2 - ((rect.left + rect.right) / 2) / k;
        state.vbY = (minY + maxY) / 2 - ((rect.top + rect.bottom) / 2) / k;
    }, rect);
    // The zoom buttons redraw the view; zooming out and in again keeps the view just set
    // (triggered from script, since phones hide these buttons)
    await page.evaluate(() => { document.getElementById('btn-zoom-out').click(); document.getElementById('btn-zoom-in').click(); });
}
