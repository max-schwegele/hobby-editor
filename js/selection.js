/**
 * selection.js
 * Operations on a set of whole curves (with their markings): copy, delete, move and mirror.
 * Curves are given by their index in the curves array. Coordinates are editor px (see geometry.js);
 * offsets and mirror axes are given in TikZ units.
 *
 * Node markings store the index of their partner curve (m.node.ci) and its curve parameter
 * (m.node.u), so all operations keep those links consistent.
 */
import { SCALE, ORIGIN_X, ORIGIN_Y } from './geometry.js';
import { reverseArrow } from './curve-options.js';

const deepCopy = (o) => JSON.parse(JSON.stringify(o));

// Number of Bézier segments of a curve (the range of the curve parameter u)
function segmentCount(curve) {
    return curve.isClosed && curve.pts.length > 2 ? curve.pts.length : curve.pts.length - 1;
}

// Copies of the given curves. Node links between copied curves point to the copies, assuming the
// copies are appended to an array that currently has `baseIndex` curves; links to curves that are
// not copied are dropped (the marking stays as a plain marking at the same place).
export function cloneCurves(curves, indices, baseIndex) {
    const order = [...indices].sort((a, b) => a - b);
    const newIndex = new Map(order.map((ci, k) => [ci, baseIndex + k]));
    return order.map(ci => {
        const c = deepCopy(curves[ci]);
        (c.marks || []).forEach(m => {
            if (!m.node) return;
            if (newIndex.has(m.node.ci)) m.node.ci = newIndex.get(m.node.ci);
            else m.node = null;
        });
        return c;
    });
}

// Removes the given curves in place; node links to removed curves are dropped, the others re-indexed
export function deleteCurves(curves, indices) {
    const gone = new Set(indices);
    const newIndex = new Map();
    let k = 0;
    curves.forEach((_, i) => { if (!gone.has(i)) newIndex.set(i, k++); });
    const kept = curves.filter((_, i) => !gone.has(i));
    kept.forEach(c => (c.marks || []).forEach(m => {
        if (!m.node) return;
        if (newIndex.has(m.node.ci)) m.node.ci = newIndex.get(m.node.ci);
        else m.node = null;
    }));
    curves.length = 0;
    kept.forEach(c => curves.push(c));
}

const norm180 = (a) => { let v = ((a % 360) + 360) % 360; if (v > 180) v -= 360; return Number(v.toFixed(4)) || 0; };
const norm360 = (a) => Number((((a % 360) + 360) % 360).toFixed(4)) || 0;

// Applies a point map (and the matching map of directions in degrees) to the given curves in place.
// `reverse` reverses the drawing direction afterwards, which a mirror needs so that markings and
// labels placed "left of the curve" end up mirrored as well.
function transform(curves, indices, mapPt, mapAngle, reverse) {
    const sel = new Set(indices);
    sel.forEach(ci => {
        const c = curves[ci];
        c.pts.forEach(p => {
            const q = mapPt(p); p.x = q.x; p.y = q.y;
            if (p.inAngle !== null && p.inAngle !== undefined) p.inAngle = norm180(mapAngle(p.inAngle));
            if (p.outAngle !== null && p.outAngle !== undefined) p.outAngle = norm180(mapAngle(p.outAngle));
        });
        (c.marks || []).forEach(m => {
            if (m.labelAngle !== null && m.labelAngle !== undefined) m.labelAngle = norm360(mapAngle(m.labelAngle));
            // Node markings: the last known crossing moves along if the partner curve moves too
            if (m.node && sel.has(m.node.ci)) { const q = mapPt({ x: m.node.x, y: m.node.y }); m.node.x = q.x; m.node.y = q.y; }
        });
    });
    if (!reverse) return;
    const nSeg = new Map([...sel].map(ci => [ci, segmentCount(curves[ci])]));
    sel.forEach(ci => {
        const c = curves[ci], n = nSeg.get(ci);
        // Reverse the point order (a closed curve keeps its first point first) and swap in/out angles:
        // the direction a curve leaves a point in becomes the direction it comes from, and vice versa
        c.pts = c.isClosed && c.pts.length > 2 ? [c.pts[0], ...c.pts.slice(1).reverse()] : c.pts.slice().reverse();
        c.pts.forEach(p => { const a = p.inAngle; p.inAngle = p.outAngle; p.outAngle = a; });
        c.options = reverseArrow(c.options);
        (c.marks || []).forEach(m => {
            m.u = n - m.u;
            if (m.u2 !== null && m.u2 !== undefined) m.u2 = n - m.u2;
        });
    });
    // Parameters on partner curves that were reversed
    curves.forEach(c => (c.marks || []).forEach(m => {
        if (m.node && nSeg.has(m.node.ci)) m.node.u = nSeg.get(m.node.ci) - m.node.u;
    }));
}

export function moveCurves(curves, indices, dx, dy) {
    transform(curves, indices, p => ({ x: p.x + dx * SCALE, y: p.y - dy * SCALE }), a => a, false);
}

// Mirror at the horizontal line y = a (top and bottom swap)
export function mirrorAtY(curves, indices, a = 0) {
    const A = ORIGIN_Y - a * SCALE;
    transform(curves, indices, p => ({ x: p.x, y: 2 * A - p.y }), ang => -ang, true);
}

// Mirror at the vertical line x = a (left and right swap)
export function mirrorAtX(curves, indices, a = 0) {
    const A = ORIGIN_X + a * SCALE;
    transform(curves, indices, p => ({ x: 2 * A - p.x, y: p.y }), ang => 180 - ang, true);
}

// Rotate counterclockwise by `deg` degrees around the point (cx, cy) (TikZ units). Hobby curves keep
// their exact shape under rotation, since the algorithm only uses angles relative to the points.
export function rotateCurves(curves, indices, deg, cx = 0, cy = 0) {
    const t = deg * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
    const clean = (v) => Math.round(v * 1e9) / 1e9; // keep e.g. 90° rotations exact
    const mapPt = (p) => {
        const x = (p.x - ORIGIN_X) / SCALE - cx, y = (ORIGIN_Y - p.y) / SCALE - cy;
        const rx = clean(cx + c * x - s * y), ry = clean(cy + s * x + c * y);
        return { x: ORIGIN_X + rx * SCALE, y: ORIGIN_Y - ry * SCALE };
    };
    transform(curves, indices, mapPt, a => a + deg, false);
}

// --- Annotations (free text and braces) ---
const mapAnnotation = (a, mapPt, flip) => {
    if (a.type !== 'brace') { const q = mapPt({ x: a.x, y: a.y }); a.x = q.x; a.y = q.y; return; }
    const p = mapPt({ x: a.x0, y: a.y0 }), q = mapPt({ x: a.x1, y: a.y1 });
    // A mirror turns "left of the direction" into "right of it"; swapping the ends keeps the brace mirrored
    if (flip) { a.x0 = q.x; a.y0 = q.y; a.x1 = p.x; a.y1 = p.y; } else { a.x0 = p.x; a.y0 = p.y; a.x1 = q.x; a.y1 = q.y; }
};

export function cloneAnnotations(annotations, indices) {
    return [...indices].sort((a, b) => a - b).map(i => deepCopy(annotations[i]));
}

export function moveAnnotations(annotations, indices, dx, dy) {
    indices.forEach(i => mapAnnotation(annotations[i], p => ({ x: p.x + dx * SCALE, y: p.y - dy * SCALE }), false));
}

export function mirrorAnnotationsAtY(annotations, indices, a = 0) {
    const A = ORIGIN_Y - a * SCALE;
    indices.forEach(i => mapAnnotation(annotations[i], p => ({ x: p.x, y: 2 * A - p.y }), true));
}

export function mirrorAnnotationsAtX(annotations, indices, a = 0) {
    const A = ORIGIN_X + a * SCALE;
    indices.forEach(i => mapAnnotation(annotations[i], p => ({ x: 2 * A - p.x, y: p.y }), true));
}

export function rotateAnnotations(annotations, indices, deg, cx = 0, cy = 0) {
    const t = deg * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
    const clean = (v) => Math.round(v * 1e9) / 1e9;
    indices.forEach(i => mapAnnotation(annotations[i], p => {
        const x = (p.x - ORIGIN_X) / SCALE - cx, y = (ORIGIN_Y - p.y) / SCALE - cy;
        return { x: ORIGIN_X + clean(cx + c * x - s * y) * SCALE, y: ORIGIN_Y - clean(cy + s * x + c * y) * SCALE };
    }, false));
}
