/**
 * annotations.js
 * Free objects that do not belong to a curve: text (e.g. "\cdots") and braces with a label.
 *
 * Coordinates are stored in editor px, like the points of a curve:
 *   { type: 'text',  x, y, text, labelSize }
 *   { type: 'brace', x0, y0, x1, y1, label, amplitude, labelSize }
 *   { type: 'atlas', x, y, rows: [{ lw, text }, ...], labelSize }   (x, y: left end of the first sample stroke)
 * A brace points to the left of the direction from (x0, y0) to (x1, y1); swapping the ends flips it.
 *
 * A brace is exported as an explicit curve with exactly the shape of TikZ's "brace" decoration, so that
 * no extra \usetikzlibrary is needed in the document and the preview agrees with LaTeX by construction.
 * It is written with \path[draw], since the importer reads every \draw as a curve; a comment line
 * carries its data for re-import.
 */
import { pxToTikzObj, tikzToPx } from './geometry.js';
import { PT_PER_CM, LABEL_SIZES, labelFontPt, estimateLabelBox, anchorLabelOffsetPt } from './marks.js';

export const ANNOT_MODES = ['text', 'brace', 'atlas'];
export const BRACE_LINE_WIDTH = 0.5;          // pt
export const DEFAULT_BRACE_AMPLITUDE = 4;     // pt

export function newText(x, y, text = '$\\cdots$') {
    return { type: 'text', x, y, text, labelSize: null };
}

export function newBrace(x0, y0, x1, y1) {
    return { type: 'brace', x0, y0, x1, y1, label: '$r$', amplitude: DEFAULT_BRACE_AMPLITUDE, labelSize: 'scriptsize' };
}

// An atlas is a small key: a sample stroke and its meaning on each row
export function newAtlas(x, y, rows = [{ lw: 1.6, text: '$g=$' }]) {
    return { type: 'atlas', x, y, rows, labelSize: 'scriptsize' };
}

// LaTeX's \vdots has 6pt of blank space above its dots, so they would sit 3pt below the centre of the node.
// Its dots are always 4pt apart, whatever the font size.
export const isVdots = (text) => (text || '').trim() === '$\\vdots$';
export const VDOTS_SHIFT_PT = 3, VDOTS_SPACING_PT = 4, VDOTS_DOT_EM = 0.105;

const ATLAS_STROKE_PT = 14, ATLAS_GAP_PT = 4, ATLAS_ROW_EM = 1.55;

/** Rows of an atlas in TikZ coordinates; offsets are in pt on paper, like the size of labels. */
export function atlasLayout(a, phys, style) {
    const sx = Math.abs(phys.sx) * PT_PER_CM, sy = Math.abs(phys.sy) * PT_PER_CM;
    const t = pxToTikzObj(a.x, a.y), fontPt = labelFontPt(a, style);
    const rows = (a.rows || []).map((r, i) => ({
        lw: r.lw, text: r.text, y: t.y - i * ATLAS_ROW_EM * fontPt / sy,
        x0: t.x, x1: t.x + ATLAS_STROKE_PT / sx, textX: t.x + (ATLAS_STROKE_PT + ATLAS_GAP_PT) / sx
    }));
    return { rows, fontPt };
}

const fmt = (v, d = 4) => String(Number(v.toFixed(d)));
const pt = (p) => `(${fmt(p.x)}, ${fmt(p.y)})`;

/**
 * The shape of TikZ's brace decoration (pgflibrarydecorations.pathreplacing, aspect 0.5), in TikZ coordinates.
 * Offsets are in pt on paper, like the size of dots and labels, so they are divided by the picture scale.
 * Returns { ops: [{ c: [c1, c2] | null, p }, ...], start, tip, normalDeg }, or null for a degenerate brace.
 */
export function braceShape(b, phys) {
    const a = pxToTikzObj(b.x0, b.y0), z = pxToTikzObj(b.x1, b.y1);
    const sx = phys.sx * PT_PER_CM, sy = phys.sy * PT_PER_CM;
    const dx = (z.x - a.x) * sx, dy = (z.y - a.y) * sy;
    const L = Math.hypot(dx, dy);
    if (L < 1e-6) return null;
    const ex = dx / L, ey = dy / L, nx = -ey, ny = ex;     // along the brace; its left normal
    const A = b.amplitude || DEFAULT_BRACE_AMPLITUDE;
    const m = L / 2, c = 2 * A > m ? m / 2 : A;
    const map = (u, v) => ({ x: a.x + (ex * u + nx * v) / sx, y: a.y + (ey * u + ny * v) / sy });
    const C = (u1, v1, u2, v2, u, v) => ({ c: [map(u1, v1), map(u2, v2)], p: map(u, v) });
    const Ln = (u, v) => ({ c: null, p: map(u, v) });
    const ops = [
        C(0.15 * c, 0.3 * A, 0.5 * c, 0.5 * A, c, 0.5 * A),
        Ln(m - c, 0.5 * A),
        C(m - 0.5 * c, 0.5 * A, m - 0.15 * c, 0.7 * A, m, A),
        C(m + 0.15 * c, 0.7 * A, m + 0.5 * c, 0.5 * A, m + c, 0.5 * A),
        Ln(L - c, 0.5 * A),
        C(L - 0.5 * c, 0.5 * A, L - 0.15 * c, 0.3 * A, L, 0)
    ];
    return { ops, start: map(0, 0), tip: map(m, A), normalDeg: Math.atan2(ny, nx) * 180 / Math.PI };
}

// Extent of all annotations in TikZ coordinates, or null; labels are estimated like those of markings
export function annotationsBBox(annotations, phys, style) {
    if (!annotations || annotations.length === 0) return null;
    let b = null;
    const add = (x, y) => {
        if (!b) b = { minX: x, maxX: x, minY: y, maxY: y };
        b.minX = Math.min(b.minX, x); b.maxX = Math.max(b.maxX, x);
        b.minY = Math.min(b.minY, y); b.maxY = Math.max(b.maxY, y);
    };
    const ax = Math.abs(phys.sx) * PT_PER_CM, ay = Math.abs(phys.sy) * PT_PER_CM;
    const addBox = (cx, cy, hwPt, hhPt) => { add(cx - hwPt / ax, cy - hhPt / ay); add(cx + hwPt / ax, cy + hhPt / ay); };
    annotations.forEach(n => {
        if (n.type === 'text') {
            if (!n.text) return;
            const t = pxToTikzObj(n.x, n.y), box = estimateLabelBox(n.text, labelFontPt(n, style));
            addBox(t.x, t.y, box.w / 2, box.h / 2);
            return;
        }
        if (n.type === 'atlas') {
            const { rows, fontPt } = atlasLayout(n, phys, style);
            rows.forEach(r => {
                addBox(r.x0, r.y, 0, r.lw / 2); addBox(r.x1, r.y, 0, r.lw / 2);
                if (r.text) { const box = estimateLabelBox(r.text, fontPt); addBox(r.textX + box.w / (2 * ax), r.y, box.w / 2, box.h / 2); }
            });
            return;
        }
        const s = braceShape(n, phys);
        if (!s) return;
        add(s.start.x, s.start.y);
        s.ops.forEach(o => { add(o.p.x, o.p.y); if (o.c) o.c.forEach(p => add(p.x, p.y)); });
        if (n.label) {
            const off = anchorLabelOffsetPt(s.normalDeg, estimateLabelBox(n.label, labelFontPt(n, style)));
            addBox(s.tip.x + off.x / (phys.sx * PT_PER_CM), s.tip.y + off.y / (phys.sy * PT_PER_CM), off.hw, off.hh);
        }
    });
    return b;
}

export function generateAnnotationsTikz(annotations, phys, style) {
    let out = '';
    (annotations || []).forEach(n => {
        const font = n.labelSize && LABEL_SIZES[n.labelSize] ? `font=\\${n.labelSize}` : '';
        if (n.type === 'text') {
            const t = pxToTikzObj(n.x, n.y);
            out += `    \\node[hobby text${font ? ', ' + font : ''}${isVdots(n.text) ? `, yshift=${VDOTS_SHIFT_PT}pt` : ''}] at (${t.x}, ${t.y}) {${n.text}};\n`;
            return;
        }
        if (n.type === 'atlas') {
            const t = pxToTikzObj(n.x, n.y);
            out += `    % hobby atlas ${JSON.stringify({ x: t.x, y: t.y, rows: n.rows, labelSize: n.labelSize }).replace(/#/g, '\\u0023')}\n`;
            atlasLayout(n, phys, style).rows.forEach(r => {
                out += `    \\path[draw, line width=${fmt(r.lw, 2)}pt] (${fmt(r.x0)}, ${fmt(r.y)}) -- (${fmt(r.x1)}, ${fmt(r.y)});\n`;
                if (r.text) out += `    \\node[hobby anchor, hobby label${font ? ', ' + font : ''}, anchor=west] at (${fmt(r.textX)}, ${fmt(r.y)}) {${r.text}};\n`;
            });
            return;
        }
        const s = braceShape(n, phys);
        if (!s) return;
        const a = pxToTikzObj(n.x0, n.y0), z = pxToTikzObj(n.x1, n.y1);
        const meta = { x0: a.x, y0: a.y, x1: z.x, y1: z.y, label: n.label, amplitude: n.amplitude, labelSize: n.labelSize };
        out += `    % hobby brace ${JSON.stringify(meta).replace(/#/g, '\\u0023')}\n`;
        let path = pt(s.start);
        s.ops.forEach(o => { path += o.c ? ` .. controls ${pt(o.c[0])} and ${pt(o.c[1])} .. ${pt(o.p)}` : ` -- ${pt(o.p)}`; });
        out += `    \\path[draw, line width=${BRACE_LINE_WIDTH}pt] ${path};\n`;
        if (n.label) {
            const ang = ((s.normalDeg % 360) + 360) % 360;
            out += `    \\node[hobby anchor, label={[hobby label${font ? ', ' + font : ''}]${fmt(ang, 1)}:{${n.label}}}] at ${pt(s.tip)} {};\n`;
        }
    });
    return out;
}

export function parseAnnotations(text) {
    const out = [];
    text.split('\n').forEach(line => {
        const bm = line.match(/^\s*%\s*hobby brace\s+(\{.*\})\s*$/);
        if (bm) {
            let d;
            try { d = JSON.parse(bm[1]); } catch (e) { return; }
            const a = tikzToPx(d.x0, d.y0), z = tikzToPx(d.x1, d.y1);
            out.push({ type: 'brace', x0: a.x, y0: a.y, x1: z.x, y1: z.y, label: d.label || '', amplitude: d.amplitude || DEFAULT_BRACE_AMPLITUDE, labelSize: d.labelSize || null });
            return;
        }
        const am = line.match(/^\s*%\s*hobby atlas\s+(\{.*\})\s*$/);
        if (am) {
            let d;
            try { d = JSON.parse(am[1]); } catch (e) { return; }
            const p = tikzToPx(d.x, d.y);
            out.push({ type: 'atlas', x: p.x, y: p.y, rows: d.rows || [], labelSize: d.labelSize || null });
            return;
        }
        const tm = line.match(/^\s*\\node\[hobby text([^\]]*)\]\s*at\s*\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)\s*\{(.*)\}\s*;\s*$/);
        if (tm) {
            const f = tm[1].match(/font=\\([A-Za-z]+)/), p = tikzToPx(tm[2], tm[3]);
            out.push({ type: 'text', x: p.x, y: p.y, text: tm[4], labelSize: f && LABEL_SIZES[f[1]] ? f[1] : null });
        }
    });
    return out;
}
