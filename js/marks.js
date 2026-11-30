/**
 * marks.js
 * Markings (dots, ticks, label anchors) that live *on* a curve.
 *
 * A mark never stores its own coordinates. It stores a curve parameter
 * u = segmentIndex + t (t in [0,1] along that Bézier segment), so whenever
 * the curve changes the mark is re-evaluated and stays on the curve.
 *
 * Mark object (stored in curve.marks):
 *   { type: 'dot' | 'tick' | 'label',
 *     u: number,              // position (start of the series)
 *     u2: number | null,      // end of the series (only used when count > 1)
 *     count: number,          // number of evenly spaced copies between u and u2
 *     size: number | null,    // per-mark override (dot diameter / tick length, pt)
 *     label: string,          // LaTeX label text ('' = no label); every unescaped # becomes the running number
 *     indexStart: number,     // number used for the first copy (default 1)
 *     labelAngle: number|null,// TikZ angle in degrees; null = auto (left normal of the curve)
 *     labelDist: number,      // extra label distance in pt
 *     labelSize: string|null, // LaTeX font size name ('small', 'Large', ...); null = picture default
 *     labelOpts: string,      // extra raw TikZ options for the label node ('red', 'fill=white', ...)
 *     node: null | { ci, u, x, y, lost, autoAngle } } // set for node markings: the other branch through the crossing
 */
import { SCALE, computeCurveSegments, computeTikzBBox, pxToTikzObj } from './geometry.js';
import { DEFAULTS } from './defaults.js';

export const PT_PER_CM = 28.452756;
export const PX_PER_PT = SCALE / PT_PER_CM;          // editor units per TeX point
export const LABEL_INNER_SEP_EM = 0.3333;           // TikZ default inner sep of a label node (in em)
// TikZ's default outer sep (0.5 * 0.4pt line width), on the marked node and on the label node
export const LABEL_OUTER_SEP_PT = 0.2;
export const LABEL_INNER_SEP_PT = 3.333;             // ... at 10pt
// Font sizes of the standard 10pt LaTeX classes
export const LABEL_SIZES = { tiny: 5, scriptsize: 7, footnotesize: 8, small: 9, normalsize: 10, large: 12, Large: 14.4, LARGE: 17.28, huge: 20.74, Huge: 24.88 };
// LaTeX's font sizes (pt) for the class options 10pt, 11pt and 12pt (size10.clo, size11.clo, size12.clo)
const SIZE_TABLES = {
    10: LABEL_SIZES,
    11: { tiny: 6, scriptsize: 8, footnotesize: 9, small: 10, normalsize: 10.95, large: 12, Large: 14.4, LARGE: 17.28, huge: 20.74, Huge: 24.88 },
    12: { tiny: 6, scriptsize: 8, footnotesize: 10, small: 10.95, normalsize: 12, large: 14.4, Large: 17.28, LARGE: 20.74, huge: 24.88, Huge: 24.88 }
};
let documentFontPt = 10; // main font size of the user's LaTeX document (\documentclass[11pt]{...})
export function setDocumentFontSize(pt) { documentFontPt = SIZE_TABLES[pt] ? pt : 10; }
export function getDocumentFontSize() { return documentFontPt; }

// The inner sep of a label. Its "em" is that of the surrounding text: font=\\scriptsize only changes the
// font of the label's text, so a small label keeps the padding of the document's normal size.
const EM_PT = { 10: 10, 11: 10.95, 12: 11.75 };
export function labelInnerSepPt() { return LABEL_INNER_SEP_EM * EM_PT[documentFontPt]; }

// Optional exact label measurement (set by the renderer once MathJax is available):
// text -> { w, h } in em (h = height + depth of the typeset box), or null
let labelMeasurer = null;
export function setLabelMeasurer(fn) { labelMeasurer = fn; }
export const DEFAULT_MARK_STYLE = { ...DEFAULTS.marks };

/*
 * Actual size of a dot / tick on its curve. The style sizes are meant for a curve of the default
 * line width (DEFAULTS.lineWidth); on a thicker curve the mark grows by the extra thickness, so it
 * still sticks out by the same amount. Ticks are as wide as the curve, but at most the default width,
 * so on thick curves they read as a thin cross line.
 */
const REF_LW = DEFAULTS.lineWidth;
const curveLineWidth = (curve) => (curve && curve.lineWidth !== null && curve.lineWidth !== undefined) ? curve.lineWidth : 0.4;
export function markExtent(mark, curve, style = DEFAULT_MARK_STYLE) {
    const lw = curveLineWidth(curve);
    const base = mark.size !== null && mark.size !== undefined ? mark.size : (mark.type === 'dot' ? style.dotSize : style.tickLength);
    return { size: base + Math.max(0, lw - REF_LW), tickWidth: Math.min(lw, REF_LW) };
}

export function labelFontPt(mark, style = DEFAULT_MARK_STYLE) {
    const table = SIZE_TABLES[documentFontPt];
    return table[mark.labelSize] || table[style.labelSize] || table.normalsize;
}
const SAMPLES = 48;                                   // samples per Bézier segment

export function newMark(type, u) {
    return { type, u, u2: null, count: 1, size: null, label: '', indexStart: 1, labelAngle: null, labelDist: 0, labelSize: null, labelOpts: '', node: null };
}

// --- Bézier helpers ---
function bezPt(s, t) {
    const mt = 1 - t;
    const a = mt * mt * mt, b = 3 * mt * mt * t, c = 3 * mt * t * t, d = t * t * t;
    return { x: a * s.p0.x + b * s.p1.x + c * s.p2.x + d * s.p3.x, y: a * s.p0.y + b * s.p1.y + c * s.p2.y + d * s.p3.y };
}
function bezD(s, t) {
    const mt = 1 - t;
    return {
        x: 3 * mt * mt * (s.p1.x - s.p0.x) + 6 * mt * t * (s.p2.x - s.p1.x) + 3 * t * t * (s.p3.x - s.p2.x),
        y: 3 * mt * mt * (s.p1.y - s.p0.y) + 6 * mt * t * (s.p2.y - s.p1.y) + 3 * t * t * (s.p3.y - s.p2.y)
    };
}

/**
 * Samples the curve once so positions, arc length and projections are cheap.
 * phys = {sx, sy}: TikZ scale factors, so arc length is measured as on paper.
 */
export function buildGeometry(curve, phys = { sx: 1, sy: 1 }) {
    if (!curve || !curve.pts || curve.pts.length < 2) return null;
    const segs = computeCurveSegments(curve);
    if (segs.length === 0) return null;
    const samples = [];
    let s = 0, prev = null;
    for (let k = 0; k < segs.length; k++) {
        for (let j = (k === 0 ? 0 : 1); j <= SAMPLES; j++) {
            const p = bezPt(segs[k], j / SAMPLES);
            if (prev) s += Math.hypot((p.x - prev.x) * phys.sx, (p.y - prev.y) * phys.sy);
            samples.push({ x: p.x, y: p.y, s });
            prev = p;
        }
    }
    return { segs, n: segs.length, samples, total: s, phys, closed: !!curve.isClosed };
}

export function normU(geo, u) {
    if (geo.closed) return ((u % geo.n) + geo.n) % geo.n;
    return Math.max(0, Math.min(geo.n, u));
}

// Position (unscaled editor px) and derivative at parameter u
export function pointAt(geo, u) {
    u = normU(geo, u);
    const k = Math.min(Math.floor(u), geo.n - 1);
    const t = u - k;
    const p = bezPt(geo.segs[k], t);
    let d = bezD(geo.segs[k], t);
    if (Math.hypot(d.x, d.y) < 1e-9) { // degenerate handle: use a finite difference
        const a = bezPt(geo.segs[k], Math.max(0, t - 1e-3)), b = bezPt(geo.segs[k], Math.min(1, t + 1e-3));
        d = { x: b.x - a.x, y: b.y - a.y };
    }
    return { x: p.x, y: p.y, dx: d.x, dy: d.y };
}

// Tangent direction in TikZ convention (degrees, y up, as on paper)
export function tangentAngleDeg(pt, phys) {
    return Math.atan2(-pt.dy * phys.sy, pt.dx * phys.sx) * 180 / Math.PI;
}

export function arcAt(geo, u) {
    const f = normU(geo, u) * SAMPLES;
    const i = Math.min(Math.floor(f), geo.samples.length - 2);
    const r = f - i;
    return geo.samples[i].s + r * (geo.samples[i + 1].s - geo.samples[i].s);
}

export function uAtArc(geo, s) {
    if (geo.closed) s = ((s % geo.total) + geo.total) % geo.total;
    else s = Math.max(0, Math.min(geo.total, s));
    const sm = geo.samples;
    let lo = 0, hi = sm.length - 1;
    while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (sm[mid].s < s) lo = mid; else hi = mid;
    }
    const ds = sm[hi].s - sm[lo].s;
    const r = ds > 1e-12 ? (s - sm[lo].s) / ds : 0;
    return (lo + r) / SAMPLES;
}

export function isSeries(mark) {
    return (mark.count || 1) > 1 && mark.u2 !== null && mark.u2 !== undefined;
}

// Parameters of all copies of a mark (a single mark yields one entry)
export function expandMark(geo, mark) {
    const n = Math.max(1, Math.round(mark.count || 1));
    if (!isSeries(mark)) return [normU(geo, mark.u)];
    const s0 = arcAt(geo, mark.u);
    let s1 = arcAt(geo, mark.u2);
    let intervals = n - 1;
    if (geo.closed && s1 <= s0 + 1e-9) {
        // Wrap around the closing point; identical ends = n points spread over the whole loop
        if (Math.abs(s1 - s0) < 1e-9) intervals = n;
        s1 += geo.total;
    }
    const out = [];
    for (let i = 0; i < n; i++) out.push(uAtArc(geo, s0 + (s1 - s0) * i / intervals));
    return out;
}

/*
 * Numbering placeholder: '#'.
 * A bare # can never occur in a working LaTeX label (TeX rejects it outside macro definitions),
 * so it cannot collide with anything a user would type; a literal # is written \# and left alone.
 * Numbers with more than one character are wrapped in braces, so Q_# gives Q_{10}, not Q_10.
 */
function scanPlaceholders(template, onPlaceholder, onText) {
    for (let i = 0; i < template.length; i++) {
        const c = template[i];
        if (c === '\\' && i + 1 < template.length) { onText(c + template[i + 1]); i++; }
        else if (c === '#') onPlaceholder();
        else onText(c);
    }
}

export function hasIndexPlaceholder(template) {
    let found = false;
    if (template) scanPlaceholders(template, () => { found = true; }, () => {});
    return found;
}

export function substituteIndex(template, n) {
    const num = String(n);
    const rep = num.length > 1 ? `{${num}}` : num;
    let out = '';
    scanPlaceholders(template, () => { out += rep; }, (t) => { out += t; });
    return out;
}

// Text of the label of copy i (0-based) of a mark
export function seriesLabel(mark, i) {
    if (!mark.label) return '';
    const start = Number.isFinite(mark.indexStart) ? mark.indexStart : 1;
    return substituteIndex(mark.label, start + i);
}

/**
 * Closest point on the curve to pt (unscaled editor px).
 * Distances are measured after applying the visual scales vis = {sx, sy}.
 */
export function projectToCurve(geo, pt, vis = { sx: 1, sy: 1 }) {
    const d2 = (p) => ((p.x - pt.x) * vis.sx) ** 2 + ((p.y - pt.y) * vis.sy) ** 2;
    let bestI = 0, best = Infinity;
    geo.samples.forEach((p, i) => { const d = d2(p); if (d < best) { best = d; bestI = i; } });
    let lo = (bestI - 1) / SAMPLES, hi = (bestI + 1) / SAMPLES;
    if (!geo.closed) { lo = Math.max(0, lo); hi = Math.min(geo.n, hi); }
    for (let it = 0; it < 40; it++) {
        const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
        if (d2(pointAt(geo, m1)) < d2(pointAt(geo, m2))) hi = m2; else lo = m1;
    }
    const u = normU(geo, (lo + hi) / 2);
    return { u, dist2: d2(pointAt(geo, u)) };
}

// --- Snap targets: control points and (self-)intersections ---
function segIntersect(a, b, c, d) {
    const r = { x: b.x - a.x, y: b.y - a.y }, s = { x: d.x - c.x, y: d.y - c.y };
    const den = r.x * s.y - r.y * s.x;
    if (Math.abs(den) < 1e-12) return null;
    const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den;
    const v = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / den;
    if (t < 0 || t > 1 || v < 0 || v > 1) return null;
    return { t, v };
}

function pieceBoxes(geo) {
    // Bounding boxes of each Bézier segment's sample run, for quick rejection
    const boxes = [];
    for (let k = 0; k < geo.n; k++) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (let j = k * SAMPLES; j <= (k + 1) * SAMPLES; j++) {
            const p = geo.samples[j];
            minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
        }
        boxes.push({ minX, minY, maxX, maxY });
    }
    return boxes;
}

// Rough crossings of two sampled curves (or of one curve with itself) as parameter pairs
function intersectionPairs(geoA, geoB, self) {
    const res = [];
    const bA = pieceBoxes(geoA), bB = self ? bA : pieceBoxes(geoB);
    const total = geoA.samples.length - 1;
    for (let k = 0; k < geoA.n; k++) {
        for (let m = self ? k : 0; m < geoB.n; m++) {
            const A = bA[k], B = bB[m];
            if (A.maxX < B.minX || B.maxX < A.minX || A.maxY < B.minY || B.maxY < A.minY) continue;
            for (let i = k * SAMPLES; i < (k + 1) * SAMPLES; i++) {
                for (let j = m * SAMPLES; j < (m + 1) * SAMPLES; j++) {
                    if (self) {
                        if (j <= i + 1) continue;
                        if (geoA.closed && i === 0 && j === total - 1) continue;
                    }
                    const hit = segIntersect(geoA.samples[i], geoA.samples[i + 1], geoB.samples[j], geoB.samples[j + 1]);
                    if (hit) res.push({ ua: (i + hit.t) / SAMPLES, ub: (j + hit.v) / SAMPLES });
                }
            }
        }
    }
    return res;
}

// Newton iteration on A(ua) = B(ub), starting from the sampled estimate: exact crossing on the Béziers
function refineCrossing(ga, ua, gb, ub) {
    for (let it = 0; it < 15; it++) {
        const A = pointAt(ga, ua), B = pointAt(gb, ub);
        const fx = A.x - B.x, fy = A.y - B.y;
        if (fx * fx + fy * fy < 1e-14) break;
        const det = A.dx * (-B.dy) + B.dx * A.dy;
        if (Math.abs(det) < 1e-12) break;
        let da = (-fx * (-B.dy) - B.dx * fy) / det;
        let db = (A.dx * (-fy) + fx * A.dy) / det;
        const step = Math.max(Math.abs(da), Math.abs(db));
        if (step > 0.05) { da *= 0.05 / step; db *= 0.05 / step; } // stay near the estimate
        ua = normU(ga, ua + da); ub = normU(gb, ub + db);
    }
    return { ua, ub };
}

// --- Nodes: transversal crossings of two curves, or of a curve with itself ---
export const NODE_MIN_ANGLE = 5;     // degrees between the branches; flatter touchings are not nodes
const NODE_TRACK_PX = 60;            // how far a tracked crossing may move between two updates

const isEndpoint = (geo, u) => !geo.closed && (u < 1e-3 || u > geo.n - 1e-3);

function pairCrossings(ga, gb, self, phys) {
    const out = [];
    intersectionPairs(ga, gb, self).forEach(est => {
        const { ua, ub } = refineCrossing(ga, est.ua, gb, est.ub);
        const A = pointAt(ga, ua), B = pointAt(gb, ub);
        if (Math.hypot(A.x - B.x, A.y - B.y) > 0.05) return;           // did not converge
        if (isEndpoint(ga, ua) || isEndpoint(gb, ub)) return;           // endpoints touching: not a node
        if (self && Math.abs(ua - ub) < 1e-3) return;                   // collapsed onto itself
        const ta = tangentAngleDeg(A, phys), tb = tangentAngleDeg(B, phys);
        let diff = (((ta - tb) % 180) + 180) % 180;
        diff = Math.min(diff, 180 - diff);
        if (diff < NODE_MIN_ANGLE) return;                              // tangential: not transversal
        if (out.some(c => Math.hypot(c.x - A.x, c.y - A.y) < 0.5)) return; // same crossing found twice
        out.push({ ua, ub, x: A.x, y: A.y, ta, tb });
    });
    return out;
}

// All nodes of a picture: [{ a: {ci, u}, b: {ci, u}, x, y, ta, tb }]
export function findNodes(curves, geos, phys = { sx: 1, sy: 1 }) {
    const nodes = [];
    for (let a = 0; a < geos.length; a++) {
        if (!geos[a]) continue;
        for (let b = a; b < geos.length; b++) {
            if (!geos[b]) continue;
            pairCrossings(geos[a], geos[b], a === b, phys).forEach(c => {
                nodes.push({ a: { ci: a, u: c.ua }, b: { ci: b, u: c.ub }, x: c.x, y: c.y, ta: c.ta, tb: c.tb });
            });
        }
    }
    return nodes;
}

// Label direction in the widest gap between the four branches leaving a node
export function nodeAutoAngle(ta, tb) {
    const dirs = [ta, ta + 180, tb, tb + 180].map(d => ((d % 360) + 360) % 360).sort((x, y) => x - y);
    let best = -1, mid = 0;
    for (let i = 0; i < 4; i++) {
        const a = dirs[i], b = i === 3 ? dirs[0] + 360 : dirs[i + 1];
        if (b - a > best) { best = b - a; mid = (a + b) / 2; }
    }
    return Math.round(((mid % 360) + 360) % 360 * 10) / 10;
}

export function nodeLink(otherCi, otherU, crossing) {
    return { ci: otherCi, u: otherU, x: crossing.x, y: crossing.y, lost: false, autoAngle: nodeAutoAngle(crossing.ta, crossing.tb) };
}

/*
 * Keeps node markings on their crossing. A node marking stores its own curve position (m.u) plus
 * m.node = { ci, u, x, y, lost, autoAngle } for the other branch and the last known crossing point.
 * After every change we take the crossing of the same two curves closest to the last known point.
 * If the curves no longer cross there, the marking is flagged as lost and stays where it was.
 */
export function trackNodeMarks(curves, phys, skipMark = null) {
    if (!curves.some(c => c.marks && c.marks.some(m => m.node))) return;
    const geos = curves.map(c => buildGeometry(c, phys));
    const cache = new Map();
    curves.forEach((curve, ci) => (curve.marks || []).forEach(m => {
        if (!m.node || m === skipMark) return;
        const oc = m.node.ci, ga = geos[ci], gb = geos[oc];
        if (!ga || !gb) { m.node.lost = true; return; }
        const key = ci < oc ? `${ci}:${oc}` : `${oc}:${ci}`;
        if (!cache.has(key)) {
            const lo = Math.min(ci, oc), hi = Math.max(ci, oc);
            cache.set(key, { lo, list: pairCrossings(geos[lo], geos[hi], lo === hi, phys) });
        }
        const { lo, list } = cache.get(key);
        let best = null, bd = Infinity;
        list.forEach(c => {
            const d = Math.hypot(c.x - m.node.x, c.y - m.node.y);
            if (d < bd) { bd = d; best = c; }
        });
        if (!best || bd > NODE_TRACK_PX) { m.node.lost = true; return; }
        // Parameters of "my" curve and of the partner curve
        let mine = ci === lo ? best.ua : best.ub, other = ci === lo ? best.ub : best.ua;
        if (ci === oc && Math.abs(best.ub - m.u) < Math.abs(best.ua - m.u)) { mine = best.ub; other = best.ua; }
        m.u = mine;
        Object.assign(m.node, { u: other, x: best.x, y: best.y, lost: false, autoAngle: nodeAutoAngle(best.ta, best.tb) });
    }));
}

// Parameters u where the curve crosses the vertical line x = value (axis 'x') or the horizontal
// line y = value (axis 'y'), in editor px. Stretches that run along the line itself are skipped.
export function levelCrossings(geo, axis, value) {
    const S = geo.samples, out = [], eps = 1e-6;
    const f = (i) => S[i][axis] - value;
    for (let i = 0; i + 1 < S.length; i++) {
        const a = f(i), b = f(i + 1);
        if (Math.abs(a) < eps) {
            const prevOn = i > 0 && Math.abs(f(i - 1)) < eps, nextOn = Math.abs(b) < eps;
            if (!prevOn && !nextOn) out.push(i / SAMPLES);
            continue;
        }
        if (Math.abs(b) < eps || (a < 0) === (b < 0)) continue;
        let lo = i / SAMPLES, hi = (i + 1) / SAMPLES, flo = a;
        for (let it = 0; it < 40; it++) {
            const mid = (lo + hi) / 2, fm = pointAt(geo, mid)[axis] - value;
            if ((fm < 0) === (flo < 0)) { lo = mid; flo = fm; } else hi = mid;
        }
        out.push((lo + hi) / 2);
    }
    const last = S.length - 1;
    if (last > 0 && Math.abs(f(last)) < eps && Math.abs(f(last - 1)) >= eps) out.push(last / SAMPLES);
    return out;
}

// Snap targets on curve ci: control points, plus nodes (with the partner branch)
export function snapTargets(curves, geos, ci, phys = { sx: 1, sy: 1 }) {
    const geo = geos[ci];
    if (!geo) return [];
    const targets = [];
    const nPts = geo.closed ? geo.n : geo.n + 1;
    for (let k = 0; k < nPts; k++) targets.push({ u: k, node: null });
    geos.forEach((other, j) => {
        if (!other) return;
        pairCrossings(geo, other, j === ci, phys).forEach(c => {
            targets.push({ u: c.ua, node: nodeLink(j, c.ub, c) });
            if (j === ci) targets.push({ u: c.ub, node: nodeLink(j, c.ua, c) });
        });
    });
    return targets;
}

// --- Keeping marks on the curve when its points change ---
export function captureMarks(curve) {
    const geo = buildGeometry(curve);
    if (!geo || !curve.marks || curve.marks.length === 0) return null;
    return curve.marks.map(m => ({
        p: pointAt(geo, m.u),
        p2: (m.u2 !== null && m.u2 !== undefined) ? pointAt(geo, m.u2) : null
    }));
}

export function reanchorMarks(curve, captured) {
    if (!captured) return;
    const geo = buildGeometry(curve);
    if (!geo) return;
    curve.marks.forEach((m, i) => {
        const c = captured[i];
        if (!c) return;
        m.u = projectToCurve(geo, c.p).u;
        if (c.p2) m.u2 = projectToCurve(geo, c.p2).u;
    });
}

export function withMarksKept(curve, mutate) {
    const cap = captureMarks(curve);
    mutate();
    reanchorMarks(curve, cap);
}

// Size of a typeset label in pt: used for the bounding box. Exact (TeX metrics via
// MathJax) when available, otherwise a rough, generous estimate.
// Number of symbols inside sub- and superscripts
function countScriptChars(text) {
    const src = text.replace(/\\[A-Za-z]+/g, 'x');
    let n = 0;
    for (let i = 0; i < src.length; i++) {
        if (src[i] !== '_' && src[i] !== '^') continue;
        if (src[i + 1] !== '{') { n++; continue; }
        let depth = 0, j = i + 1;
        for (; j < src.length; j++) {
            if (src[j] === '{') depth++;
            else if (src[j] === '}' && --depth === 0) break;
            else if (src[j] !== ' ') n++;
        }
        i = j;
    }
    return n;
}

export function estimateLabelBox(text, fontPt = 10) {
    const m = labelMeasurer ? labelMeasurer(text) : null;
    // MathJax scales one font, while LaTeX uses wider optical sizes for small text (7pt, 5pt) and scripts. The
    // factors below are fitted to widths measured in LaTeX, and err on the side of a slightly larger box,
    // so that the box contains every glyph
    if (m) {
        const a = Math.max(1.05, 1 + 0.07 * (10 - fontPt)), perScript = 1 + 0.14 * Math.max(0, 10 - fontPt);
        return { w: m.w * fontPt * a + countScriptChars(text) * perScript + 2.5, h: m.h * fontPt + 1 };
    }
    let src = text.replace(/\$/g, '').replace(/\\(mathrm|mathit|mathbf|mathcal|text|operatorname)\s*/g, '').replace(/\\[A-Za-z]+/g, 'xx');
    let w = 0, sub = false, sup = false;
    for (let i = 0; i < src.length; i++) {
        const c = src[i];
        if (c === '_' || c === '^') {
            if (c === '_') sub = true; else sup = true;
            let g = src[i + 1] === '{' ? src.slice(i + 2, src.indexOf('}', i + 2) >>> 0) : (src[i + 1] || '');
            w += 0.75 * 6.5 * g.replace(/[{}]/g, '').length;
            i += src[i + 1] === '{' ? g.length + 2 : 1;
        } else if (c !== '{' && c !== '}') w += 6.5;
    }
    const h = 7 + (sup ? 3 : 0) + (sub ? 3 : 0) + 3;
    const f = fontPt / 10;
    return { w: (Math.max(w, 3) + 2) * f, h: (h + 1) * f }; // a little extra so the box contains every glyph
}

// Which corner or side of a label TikZ attaches to the marked node: { ax, ay } says on which side of
// that point the label lies (+1 right/above, -1 left/below, 0 centred). Measured against pdfTeX.
function labelAnchor(angDeg, absolute) {
    const a = ((angDeg % 360) + 360) % 360;
    if (absolute) { // "absolute" labels use whole-degree sectors (\\tikz@compute@direction)
        const d = Math.trunc(a);
        if (d < 4 || d >= 357) return { ax: 1, ay: 0 };
        if (d < 87) return { ax: 1, ay: 1 };
        if (d < 94) return { ax: 0, ay: 1 };
        if (d < 177) return { ax: -1, ay: 1 };
        if (d < 184) return { ax: -1, ay: 0 };
        if (d < 267) return { ax: -1, ay: -1 };
        if (d < 274) return { ax: 0, ay: -1 };
        return { ax: 1, ay: -1 };
    }
    // All others: the direction with a tolerance of 0.05 (\\tikz@auto@anchor)
    const r = a * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
    return { ax: c > 0.05 ? 1 : c < -0.05 ? -1 : 0, ay: s > 0.05 ? 1 : s < -0.05 ? -1 : 0 };
}

// Centre of a label (pt, y up, relative to the marked node's centre). borderPt is the distance from that
// centre to the node's outer border in the label's direction, hw and hh the half size of text plus inner sep.
function labelCenterAt(angDeg, borderPt, distPt, hw, hh, absolute) {
    const r = angDeg * Math.PI / 180, k = borderPt + distPt;
    const { ax, ay } = labelAnchor(angDeg, absolute);
    return {
        x: Math.cos(r) * k + ax * (hw + LABEL_OUTER_SEP_PT),
        y: Math.sin(r) * k + ay * (hh + LABEL_OUTER_SEP_PT)
    };
}

// The angle TikZ really uses: exported with one decimal, and, except for "absolute" labels, cut down to a
// whole degree (\\pgfpointanchor takes the direction from a numeric anchor, which is a whole number)
function effectiveAngle(angDeg, absolute) {
    const a = Number((((angDeg % 360) + 360) % 360).toFixed(1)) % 360;
    return absolute ? a : Math.trunc(a);
}

// The border of a node without any size (a label-only marking, the tip of a brace)
const emptyNodeBorderPt = (angDeg) => {
    const r = angDeg * Math.PI / 180;
    return LABEL_OUTER_SEP_PT / Math.max(Math.abs(Math.cos(r)), Math.abs(Math.sin(r)));
};

// Centre of the label of a brace (pt, y up, relative to the tip), and the half size of its box
export function anchorLabelOffsetPt(angle, boxPt) {
    const angDeg = effectiveAngle(angle, false);
    const inner = labelInnerSepPt(), hw = boxPt.w / 2 + inner, hh = boxPt.h / 2 + inner;
    return { ...labelCenterAt(angDeg, emptyNodeBorderPt(angDeg), 0, hw, hh, false), hw, hh };
}

// Where the centre of a label ends up (in pt, relative to the mark), as TikZ places it
export function labelCenterOffsetPt(mark, pt, phys, style, boxPt, curve = null) {
    const angDeg = effectiveAngle(labelAngleFor(mark, pt, phys), mark.type === 'tick'), ang = angDeg * Math.PI / 180;
    const dx = Math.cos(ang), dy = Math.sin(ang);
    const { size: sizePt, tickWidth } = markExtent(mark, curve, style);
    let border = emptyNodeBorderPt(angDeg);
    if (mark.type === 'dot') border = sizePt / 2 + LABEL_OUTER_SEP_PT;
    else if (mark.type === 'tick') {
        const ta = tangentAngleDeg(pt, phys) * Math.PI / 180;
        const along = Math.abs(dx * Math.cos(ta) + dy * Math.sin(ta)), across = Math.abs(-dx * Math.sin(ta) + dy * Math.cos(ta));
        border = Math.min(along > 1e-9 ? (tickWidth / 2 + LABEL_OUTER_SEP_PT) / along : Infinity, across > 1e-9 ? (sizePt / 2 + LABEL_OUTER_SEP_PT) / across : Infinity);
    }
    const inner = labelInnerSepPt(), hw = boxPt.w / 2 + inner, hh = boxPt.h / 2 + inner;
    return { ...labelCenterAt(angDeg, border, mark.labelDist || 0, hw, hh, mark.type === 'tick'), hw, hh };
}

// --- Bounding box including dots, ticks and (estimated) labels ---
export function computeFullBBox(curves, s, xs, ys, pad, style = DEFAULT_MARK_STYLE) {
    let b = computeTikzBBox(curves, s, xs, ys, 0);
    if (isNaN(s) || s === 0) s = 0.001;
    if (isNaN(xs) || xs === 0) xs = 0.001;
    if (isNaN(ys) || ys === 0) ys = 0.001;
    const phys = { sx: s * xs, sy: s * ys };
    (curves || []).forEach(curve => {
        if (!curve.marks || curve.marks.length === 0) return;
        const geo = buildGeometry(curve, phys);
        if (!geo) return;
        const ax = Math.abs(phys.sx), ay = Math.abs(phys.sy);
        const grow = (cx, cy, hwPt, hhPt) => { // box given in pt around a TikZ coordinate
            const rx = hwPt / PT_PER_CM / ax, ry = hhPt / PT_PER_CM / ay;
            if (!b) b = { minX: cx, maxX: cx, minY: cy, maxY: cy };
            b.minX = Math.min(b.minX, cx - rx); b.maxX = Math.max(b.maxX, cx + rx);
            b.minY = Math.min(b.minY, cy - ry); b.maxY = Math.max(b.maxY, cy + ry);
        };
        curve.marks.forEach(m => {
            const sizePt = markExtent(m, curve, style).size;
            expandMark(geo, m).forEach((u, i) => {
                const p = pointAt(geo, u), t = pxToTikzObj(p.x, p.y);
                if (m.type !== 'label') grow(t.x, t.y, sizePt / 2, sizePt / 2);
                const text = seriesLabel(m, i);
                if (text) {
                    const off = labelCenterOffsetPt(m, p, phys, style, estimateLabelBox(text, labelFontPt(m, style)), curve);
                    // offsets are on paper; convert back to picture coordinates (signs follow the scales)
                    grow(t.x + off.x / PT_PER_CM / phys.sx, t.y + off.y / PT_PER_CM / phys.sy, off.hw, off.hh);
                }
            });
        });
    });
    if (!b) return null;
    return { minX: b.minX - pad, maxX: b.maxX + pad, minY: b.minY - pad, maxY: b.maxY + pad };
}

// --- TikZ output ---
const fmt = (v, d = 2) => String(Number(v.toFixed(d)));

export function markStyleTikz(style, withAnnotations = false) {
    const extra = withAnnotations ? `, hobby text/.style={hobby label, inner sep=0pt}, hobby anchor/.style={inner sep=0pt, minimum size=0pt}` : '';
    return `\\tikzset{hobby dot/.style={circle, fill, inner sep=0pt, minimum size=${style.dotSize}pt}, ` +
        `hobby tick/.style={rectangle, fill, inner sep=0pt, minimum width=${REF_LW}pt, minimum height=${style.tickLength}pt}, ` +
        `hobby point/.style={inner sep=0pt, minimum size=0pt}, ` +
        `hobby label/.style={${style.labelSize && style.labelSize !== 'normalsize' ? `font=\\${style.labelSize}` : ''}}${extra}}`;
}

export function labelAngleFor(mark, pt, phys) {
    if (mark.labelAngle !== null && mark.labelAngle !== undefined) return mark.labelAngle;
    if (mark.node && !mark.node.lost && Number.isFinite(mark.node.autoAngle)) return mark.node.autoAngle;
    return tangentAngleDeg(pt, phys) + 90; // left of the drawing direction
}

export function generateMarksTikz(curve, phys, style = DEFAULT_MARK_STYLE) {
    if (!curve.marks || curve.marks.length === 0) return '';
    const geo = buildGeometry(curve, phys);
    if (!geo) return '';
    const num = (v) => Number(v.toFixed(3));
    let out = '';
    curve.marks.forEach(m => {
        const us = expandMark(geo, m);
        const numbered = hasIndexPlaceholder(m.label);
        const needsMeta = us.length > 1 || numbered || (m.label && (m.labelAngle === null || m.labelAngle === undefined));
        if (needsMeta) {
            const meta = { count: us.length, label: m.label, labelAngle: m.labelAngle ?? null };
            if (numbered) meta.indexStart = Number.isFinite(m.indexStart) ? m.indexStart : 1;
            // Escape # so the line survives the library export, which wraps pictures in \newcommand (#1 = argument)
            out += `    % hobby mark ${JSON.stringify(meta).replace(/#/g, '\\u0023')}\n`;
        }
        us.forEach((u, i) => {
            const p = pointAt(geo, u), t = pxToTikzObj(p.x, p.y);
            const opts = [];
            const ext = markExtent(m, curve, style);
            if (m.type === 'dot') {
                opts.push('hobby dot');
                if (Math.abs(ext.size - style.dotSize) > 1e-9) opts.push(`minimum size=${num(ext.size)}pt`);
            } else if (m.type === 'tick') {
                opts.push('hobby tick', `rotate=${fmt(tangentAngleDeg(p, phys))}`);
                if (Math.abs(ext.tickWidth - REF_LW) > 1e-9) opts.push(`minimum width=${num(ext.tickWidth)}pt`);
                if (Math.abs(ext.size - style.tickLength) > 1e-9) opts.push(`minimum height=${num(ext.size)}pt`);
            } else {
                opts.push('hobby point');
            }
            const text = seriesLabel(m, i);
            if (text) {
                const lo = ['hobby label'];
                if (m.type === 'tick') lo.push('absolute');
                if (m.labelDist) lo.push(`label distance=${m.labelDist}pt`);
                if (m.labelSize && LABEL_SIZES[m.labelSize]) lo.push(`font=\\${m.labelSize}`);
                if (m.labelOpts && m.labelOpts.trim()) lo.push(m.labelOpts.trim());
                let ang = labelAngleFor(m, p, phys);
                ang = ((ang % 360) + 360) % 360;
                opts.push(`label={[${lo.join(', ')}]${fmt(ang, 1)}:{${text}}}`);
            }
            out += `    \\node[${opts.join(', ')}] at (${t.x}, ${t.y}) {};\n`;
        });
    });
    return out;
}

// --- TikZ input: turn hobby nodes back into marks on the nearest curve ---
export function parseMarks(text, curves, tikzToPx) {
    const style = { ...DEFAULT_MARK_STYLE };
    const dm = text.match(/hobby dot\/\.style=\{[^}]*minimum size=([\d.]+)pt/);
    if (dm) style.dotSize = parseFloat(dm[1]);
    const tm = text.match(/hobby tick\/\.style=\{[^}]*minimum height=([\d.]+)pt/);
    if (tm) style.tickLength = parseFloat(tm[1]);
    const lsm = text.match(/hobby label\/\.style=\{\s*font=\\([A-Za-z]+)/);
    if (lsm && LABEL_SIZES[lsm[1]]) style.labelSize = lsm[1];

    const geos = curves.map(c => buildGeometry(c));
    if (!geos.some(g => g)) return style;

    const nodeRe = /^\s*\\node\[(hobby (dot|tick|point)[^\n]*?)\]\s*at\s*\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)\s*\{\s*\}\s*;/;
    const metaRe = /^\s*%\s*hobby mark\s+(\{.*\})\s*$/;
    let pending = null; // { meta, nodes: [] }

    const finish = (group) => {
        if (!group || group.nodes.length === 0) return;
        const first = group.nodes[0], last = group.nodes[group.nodes.length - 1];
        let ci = -1, best = Infinity, u = 0;
        geos.forEach((g, i) => {
            if (!g) return;
            const pr = projectToCurve(g, first.px);
            if (pr.dist2 < best) { best = pr.dist2; ci = i; u = pr.u; }
        });
        if (ci === -1) return;
        const m = newMark(first.type, u);
        if (group.nodes.length > 1) {
            m.count = group.nodes.length;
            m.u2 = projectToCurve(geos[ci], last.px).u;
        }
        if (first.size !== null && first.type !== 'label') {
            const extra = Math.max(0, curveLineWidth(curves[ci]) - REF_LW);
            const base = Number((first.size - extra).toFixed(3));
            const def = first.type === 'dot' ? style.dotSize : style.tickLength;
            m.size = Math.abs(base - def) < 1e-6 ? null : base;
        }
        m.label = first.label;
        m.labelAngle = first.labelAngle;
        m.labelDist = first.labelDist;
        m.labelSize = first.labelSize;
        m.labelOpts = first.labelOpts;
        if (group.meta) {
            if (typeof group.meta.label === 'string') m.label = group.meta.label;
            if ('labelAngle' in group.meta) m.labelAngle = group.meta.labelAngle;
            if (Number.isFinite(group.meta.indexStart)) m.indexStart = group.meta.indexStart;
        }
        if (!curves[ci].marks) curves[ci].marks = [];
        curves[ci].marks.push(m);
    };

    const lines = text.split('\n');
    lines.forEach(line => {
        const meta = line.match(metaRe);
        if (meta) {
            finish(pending);
            let parsed = {};
            try { parsed = JSON.parse(meta[1]); } catch (e) { parsed = {}; }
            pending = { meta: parsed, expected: parsed.count || 1, nodes: [] };
            return;
        }
        const nm = line.match(nodeRe);
        if (!nm) return;
        const opts = nm[1];
        const type = nm[2] === 'point' ? 'label' : nm[2];
        const node = { type, px: tikzToPx(parseFloat(nm[3]), parseFloat(nm[4])), size: null, label: '', labelAngle: null, labelDist: 0, labelSize: null, labelOpts: '' };
        const sizeRe = type === 'dot' ? /minimum size=([\d.]+)pt/ : /minimum height=([\d.]+)pt/;
        const sm = opts.split(', label={')[0].match(sizeRe);
        if (sm && type !== 'label') node.size = parseFloat(sm[1]);
        const lm = opts.match(/label=\{(?:\[([^\]]*)\])?(-?[\d.]+):\{([\s\S]*)\}\}$/);
        if (lm) {
            node.label = lm[3];
            node.labelAngle = parseFloat(lm[2]);
            const extra = [];
            splitOptions(lm[1] || '').forEach(o => {
                let mm;
                if (o === 'hobby label' || o === 'absolute') return;
                if ((mm = o.match(/^label distance=([\d.]+)pt$/))) { node.labelDist = parseFloat(mm[1]); return; }
                if ((mm = o.match(/^font=\\([A-Za-z]+)$/)) && LABEL_SIZES[mm[1]]) { node.labelSize = mm[1]; return; }
                extra.push(o);
            });
            node.labelOpts = extra.join(', ');
        }
        if (pending) {
            pending.nodes.push(node);
            if (pending.nodes.length >= pending.expected) { finish(pending); pending = null; }
        } else {
            finish({ meta: null, nodes: [node] });
        }
    });
    finish(pending);
    linkNodeMarks(curves, geos);
    return style;
}

// Single markings that sit exactly on a crossing become node markings again (also for hand-written TikZ)
export function linkNodeMarks(curves, geos = curves.map(c => buildGeometry(c)), phys = { sx: 1, sy: 1 }) {
    const nodes = findNodes(curves, geos, phys);
    curves.forEach((curve, ci) => (curve.marks || []).forEach(m => {
        if (m.node || isSeries(m) || !geos[ci]) return;
        const p = pointAt(geos[ci], m.u);
        nodes.forEach(n => {
            if (m.node || Math.hypot(n.x - p.x, n.y - p.y) > 0.5) return;
            if (n.a.ci === ci && (n.b.ci !== ci || Math.abs(n.a.u - m.u) <= Math.abs(n.b.u - m.u))) {
                m.u = n.a.u; m.node = nodeLink(n.b.ci, n.b.u, n);
            } else if (n.b.ci === ci) {
                m.u = n.b.u; m.node = nodeLink(n.a.ci, n.a.u, n);
            }
        });
    }));
}

// Splits "a, b={x, y}, c" at top-level commas
function splitOptions(str) {
    const out = [];
    let depth = 0, cur = '';
    for (const c of str) {
        if (c === '{') depth++;
        if (c === '}') depth--;
        if (c === ',' && depth === 0) { if (cur.trim()) out.push(cur.trim()); cur = ''; }
        else cur += c;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
}
