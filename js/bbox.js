/**
 * bbox.js
 * Automatic bounding boxes (Auto-Box and Max-Box), shared by the live editor and the library export.
 *
 * A "tab" is anything with { curves, scale, xscale, yscale } and optionally the marking style
 * ({ dotSize, tickLength, labelSize }). Boxes are returned in TikZ coordinates.
 * The padding is given in cm on paper, so it looks the same for every scale and on every side.
 */
import { computeFullBBox } from './marks.js';
import { DEFAULTS } from './defaults.js';
import { annotationsBBox } from './annotations.js';

const scaleOf = (v) => { const x = parseFloat(v); return isNaN(x) ? 1 : (x === 0 ? 0.001 : x); };

function tabStyle(tab) {
    return {
        dotSize: tab.dotSize || DEFAULTS.marks.dotSize,
        tickLength: tab.tickLength || DEFAULTS.marks.tickLength,
        labelSize: tab.labelSize || DEFAULTS.marks.labelSize
    };
}

// Box around the content of a tab (without padding), and the factors from TikZ units to cm on paper
function contentBox(tab) {
    const s = scaleOf(tab.scale), xs = scaleOf(tab.xscale), ys = scaleOf(tab.yscale);
    let b = computeFullBBox(tab.curves, s, xs, ys, 0, tabStyle(tab));
    const n = annotationsBBox(tab.annotations, { sx: s * xs, sy: s * ys }, tabStyle(tab));
    if (n) b = b ? { minX: Math.min(b.minX, n.minX), maxX: Math.max(b.maxX, n.maxX), minY: Math.min(b.minY, n.minY), maxY: Math.max(b.maxY, n.maxY) } : n;
    if (!b) return null;
    const ax = Math.abs(s * xs), ay = Math.abs(s * ys);
    return { b, ax, ay, w: (b.maxX - b.minX) * ax, h: (b.maxY - b.minY) * ay };
}

// Content plus padding (cm on paper) on every side
export function autoBox(tab, padCm = 0) {
    const c = contentBox(tab);
    if (!c) return null;
    const px = padCm / c.ax, py = padCm / c.ay;
    return { minX: c.b.minX - px, maxX: c.b.maxX + px, minY: c.b.minY - py, maxY: c.b.maxY + py };
}

// Every tab gets the paper size of the largest content among `tabs`, plus padding,
// centred on its own content. `tab` should be one of `tabs` (or its live version).
export function maxBox(tab, tabs, padCm = 0) {
    const c = contentBox(tab);
    if (!c) return null;
    let w = c.w, h = c.h;
    tabs.forEach(t => {
        const o = contentBox(t);
        if (o) { w = Math.max(w, o.w); h = Math.max(h, o.h); }
    });
    const ex = ((w - c.w) / 2 + padCm) / c.ax, ey = ((h - c.h) / 2 + padCm) / c.ay;
    return { minX: c.b.minX - ex, maxX: c.b.maxX + ex, minY: c.b.minY - ey, maxY: c.b.maxY + ey };
}

// The box a tab should have for its mode, or undefined for modes without an automatic box
export function boxForMode(tab, mode, tabs, padCm) {
    if (mode === 'auto') return autoBox(tab, padCm);
    if (mode === 'max') return maxBox(tab, tabs, padCm);
    return undefined;
}
