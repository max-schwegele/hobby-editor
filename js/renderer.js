import { ORIGIN_X, ORIGIN_Y, SCALE, scalePt, computeCurveSegments, tikzToPxObj, screenUnit, IS_COARSE } from './geometry.js';
import { findArrow, dashPattern } from './curve-options.js';
import { braceShape, atlasLayout, isVdots, VDOTS_SPACING_PT, VDOTS_DOT_EM, ANNOT_MODES, BRACE_LINE_WIDTH } from './annotations.js';
import { buildGeometry, PX_PER_PT, pointAt, expandMark, isSeries, seriesLabel, labelCenterOffsetPt, anchorLabelOffsetPt, labelFontPt, markExtent, setLabelMeasurer } from './marks.js';

export const MARK_MODES = ['dot', 'tick', 'label', 'node']; // tools in which markings are interactive
const SVGNS = "http://www.w3.org/2000/svg";

let dom = {};
let callbacks = {};

// Initializes the renderer with the necessary DOM elements and event callbacks
export function initRenderer(domElements, eventCallbacks) {
    dom = domElements;
    callbacks = eventCallbacks;
}

export function drawGrid(vbX, vbY, vbWidth, vbHeight) {
    let sw = screenUnit(vbWidth); 
    const pattern = document.getElementById('diagonalHatch'); 
    const hatchLine = document.getElementById('hatchLine');
    if (pattern && hatchLine) { 
        pattern.setAttribute('width', 10 * sw); 
        pattern.setAttribute('height', 10 * sw); 
        hatchLine.setAttribute('y2', 10 * sw); 
        hatchLine.setAttribute('stroke-width', 1 * sw); 
    }
    
    let gridHTML = `<line x1="-100000" y1="${ORIGIN_Y}" x2="100000" y2="${ORIGIN_Y}" stroke="#ccc" stroke-width="${2 * sw}"/>`;
    gridHTML += `<line x1="${ORIGIN_X}" y1="-100000" x2="${ORIGIN_X}" y2="100000" stroke="#ccc" stroke-width="${2 * sw}"/>`;
    
    let startX = Math.floor(vbX / SCALE) * SCALE;
    for(let x = startX; x <= vbX + vbWidth; x += SCALE) { 
        if(x !== ORIGIN_X) gridHTML += `<line x1="${x}" y1="-100000" x2="${x}" y2="100000" stroke="#eee" stroke-width="${1 * sw}"/>`; 
    }
    
    let startY = Math.floor(vbY / SCALE) * SCALE;
    for(let y = startY; y <= vbY + vbHeight; y += SCALE) { 
        if(y !== ORIGIN_Y) gridHTML += `<line x1="-100000" y1="${y}" x2="100000" y2="${y}" stroke="#eee" stroke-width="${1 * sw}"/>`; 
    }
    dom.gridGroup.innerHTML = gridHTML;
}

export function renderBbox(bbox, scales, vbWidth, currentMode) {
    dom.bboxGroup.innerHTML = '';
    if (!bbox || (IS_COARSE && currentMode === 'pan')) return; // on a touch screen the Hand tool just shows the picture
    
    let sw = screenUnit(vbWidth);
    let sp1 = scalePt(bbox.p1, scales);
    let sp2 = scalePt(bbox.p2, scales);
    let left = Math.min(sp1.x, sp2.x), right = Math.max(sp1.x, sp2.x);
    let top = Math.min(sp1.y, sp2.y), bottom = Math.max(sp1.y, sp2.y);
    
    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute('x', left); rect.setAttribute('y', top);
    rect.setAttribute('width', right - left); rect.setAttribute('height', bottom - top);
    rect.setAttribute('fill', 'url(#diagonalHatch)'); rect.setAttribute('stroke', '#9c27b0'); 
    rect.setAttribute('stroke-dasharray', `${5*sw},${5*sw}`); rect.setAttribute('stroke-width', 2 * sw);
    dom.bboxGroup.appendChild(rect);

    [sp1, sp2].forEach((p, index) => {
        const handle = document.createElementNS("http://www.w3.org/2000/svg", "rect");
        let size = 10 * sw;
        handle.setAttribute('x', p.x - size/2); handle.setAttribute('y', p.y - size/2);
        handle.setAttribute('width', size); handle.setAttribute('height', size);
        handle.setAttribute('fill', '#9c27b0'); handle.setAttribute('stroke', '#fff');
        handle.setAttribute('stroke-width', 1.5 * sw); handle.style.cursor = 'grab';
        
        handle.addEventListener('pointerdown', (e) => {
            if (e.button !== 0 || currentMode === 'pan') return;
            callbacks.onBboxDragStart(index, e);
        });
        
        handle.addEventListener('dblclick', (e) => { 
            if(currentMode === 'pan') return; 
            callbacks.onBboxDblClick(e); 
        });
        dom.bboxGroup.appendChild(handle);
    });
}

export function renderCurves(curves, activeCurveIndex, scales, vbWidth, currentMode) {
    dom.curvesGroup.innerHTML = '';
    const colors = ['#007acc', '#d25200', '#4CAF50', '#e91e63', '#ffc107', '#009688'];
    let sw = screenUnit(vbWidth); 

    curves.forEach((curve, index) => {
        if (curve.pts.length < 2) return;
        
        let segments = computeCurveSegments(curve);
        let pathStr = "";

        segments.forEach((seg, i) => {
            if (i === 0 || seg.isSplit) {
                let start = scalePt(seg.p0, scales);
                pathStr += `M ${start.x} ${start.y} `;
            }
            let c1 = scalePt(seg.p1, scales), c2 = scalePt(seg.p2, scales), end = scalePt(seg.p3, scales);
            pathStr += `C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${end.x} ${end.y} `;
        });

        let curveGroup = document.createElementNS("http://www.w3.org/2000/svg", "g");
        const segPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
        segPath.setAttribute('d', pathStr);
        segPath.setAttribute('fill', 'none');
        
        let curveColor = previewColor(curve.options) || colors[index % colors.length];
        segPath.setAttribute('stroke', curveColor);
        
        let baseLw = curve.lineWidth !== null ? curve.lineWidth : 0.4; 
        let paperLw = baseLw * 1.76; 
        let highlightLw = (index === activeCurveIndex) ? 4 * sw : 0; 
        
        segPath.setAttribute('stroke-width', paperLw + highlightLw);
        segPath.setAttribute('stroke-linecap', 'butt'); 
        segPath.setAttribute('stroke-linejoin', 'miter'); 
        const dash = dashPattern(curve.options, baseLw);
        if (dash) segPath.setAttribute('stroke-dasharray', dash.map(v => v * 1.76).join(' '));
        curveGroup.appendChild(segPath);
        drawArrowTips(curveGroup, curve, scales, baseLw, curveColor);

        curve.pts.forEach(p => {
            if (p.connected) {
                let s_p = scalePt(p, scales);
                const cornerCircle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
                cornerCircle.setAttribute('cx', s_p.x);
                cornerCircle.setAttribute('cy', s_p.y);
                cornerCircle.setAttribute('r', (paperLw + highlightLw) / 2);
                cornerCircle.setAttribute('fill', curveColor);
                curveGroup.appendChild(cornerCircle);
            }
        });

        const hitPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
        hitPath.setAttribute('d', pathStr);
        hitPath.setAttribute('fill', 'none');
        hitPath.setAttribute('stroke', 'transparent');
        hitPath.setAttribute('stroke-width', Math.max(15 * sw, paperLw + 10 * sw)); 
        hitPath.style.cursor = currentMode === 'pan' ? 'grab' : 'copy';
        hitPath.setAttribute('class', 'curve-hit');
        
        hitPath.addEventListener('pointerdown', (e) => {
            if (e.button !== 0 || currentMode === 'pan') return;
            callbacks.onCurveMousedown(index, curve, e);
        });

        curveGroup.appendChild(hitPath);
        dom.curvesGroup.appendChild(curveGroup);
    });
}

export function renderPoints(curves, activeCurveIndex, activePointIndex, scales, vbWidth, currentMode) {
    dom.pointsGroup.innerHTML = '';
    if (IS_COARSE && currentMode === 'pan') return; // the handles would cover the picture, and Hand cannot edit anyway
    let sw = screenUnit(vbWidth);

    curves.forEach((curve, cIndex) => {
        curve.pts.forEach((p_orig, pIndex) => {
            let p = scalePt(p_orig, scales);
            const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
            circle.setAttribute('cx', p.x); circle.setAttribute('cy', p.y);
            
            let isActivePoint = (cIndex === activeCurveIndex && pIndex === activePointIndex);
            circle.setAttribute('r', (isActivePoint ? 6 : 4) * sw);
            
            let fill = '#ff9800';
            if (pIndex === 0) fill = '#4CAF50';
            if (pIndex === curve.pts.length - 1 && curve.pts.length > 1) fill = '#f44336';
            
            circle.setAttribute('fill', fill); 
            circle.setAttribute('stroke', isActivePoint ? '#ffeb3b' : '#fff');
            circle.setAttribute('stroke-width', (isActivePoint ? 3 : 1) * sw);
            circle.style.cursor = currentMode === 'pan' ? 'grab' : 'pointer';
            if (MARK_MODES.includes(currentMode) || ANNOT_MODES.includes(currentMode) || currentMode === 'select') circle.style.pointerEvents = 'none';
            
            const pressPoint = (e) => {
                if (e.button !== 0 || currentMode === 'pan') return;
                callbacks.onPointMousedown(cIndex, pIndex, e);
            };
            circle.addEventListener('pointerdown', pressPoint);
            if (IS_COARSE) { // a much larger invisible area, since a finger covers the point
                const touchArea = circle.cloneNode();
                touchArea.setAttribute('r', 16 * sw); touchArea.setAttribute('fill', 'transparent'); touchArea.setAttribute('stroke', 'none');
                touchArea.addEventListener('pointerdown', pressPoint);
                dom.pointsGroup.appendChild(touchArea);
            }
            dom.pointsGroup.appendChild(circle);

            // Warning: two points on top of each other (LaTeX's hobby package cannot draw this)
            const prevIndex = pIndex > 0 ? pIndex - 1 : (curve.isClosed && curve.pts.length > 2 ? curve.pts.length - 1 : -1);
            const prev = prevIndex >= 0 ? curve.pts[prevIndex] : null;
            if (prev && Math.hypot(prev.x - p_orig.x, prev.y - p_orig.y) < 0.5) {
                const ring = document.createElementNS(SVGNS, 'circle');
                ring.setAttribute('cx', p.x); ring.setAttribute('cy', p.y); ring.setAttribute('r', 11 * sw);
                ring.setAttribute('fill', 'none'); ring.setAttribute('stroke', '#e53935');
                ring.setAttribute('stroke-width', 2 * sw); ring.setAttribute('stroke-dasharray', `${3 * sw} ${2 * sw}`);
                ring.setAttribute('class', 'duplicate-point-warning');
                ring.style.pointerEvents = 'stroke'; // only the ring itself shows the tooltip
                ring.addEventListener('pointerdown', (e) => e.stopPropagation());
                const title = document.createElementNS(SVGNS, 'title');
                title.textContent = 'Two points on top of each other: LaTeX cannot draw this curve correctly. Delete one of them (Alt+click).';
                ring.appendChild(title);
                dom.pointsGroup.insertBefore(ring, dom.pointsGroup.firstChild);
            }
        });
    });
}

// Free text and braces. They react to the mouse only in their own tools and in the Select tool.
export function renderAnnotations(opts) {
    const { annotations, activeIndex, selected, vis, phys, vbWidth, currentMode, style } = opts;
    const g = dom.annotGroup;
    if (!g) return;
    g.innerHTML = '';
    const sw = screenUnit(vbWidth), interactive = ANNOT_MODES.includes(currentMode) || currentMode === 'select';
    const scr = (t) => scalePt(tikzToPxObj(t.x, t.y), vis);
    const color = '#111';
    annotations.forEach((a, i) => {
        const group = document.createElementNS(SVGNS, 'g');
        g.appendChild(group);
        const highlighted = i === activeIndex || (selected || []).includes(i);
        const bind = (el, part) => {
            if (!interactive) { el.style.pointerEvents = 'none'; return; }
            el.style.cursor = 'move';
            el.addEventListener('pointerdown', (e) => { if (e.button === 0) callbacks.onAnnotMousedown(i, part, e); });
        };
        const box = (cx, cy, hw, hh) => {
            const r = document.createElementNS(SVGNS, 'rect');
            r.setAttribute('x', cx - hw); r.setAttribute('y', cy - hh); r.setAttribute('width', 2 * hw); r.setAttribute('height', 2 * hh);
            r.setAttribute('rx', 2 * sw); r.setAttribute('class', 'annot-box');
            r.setAttribute('fill', highlighted ? 'rgba(14, 99, 156, 0.15)' : 'transparent');
            return r;
        };
        if (a.type === 'text') {
            const c = scalePt({ x: a.x, y: a.y }, vis), fontPx = labelFontPt(a, style) * PX_PER_PT;
            if (isVdots(a.text)) { // drawn directly, since MathJax's dots are spaced differently from LaTeX's
                const gap = VDOTS_SPACING_PT * PX_PER_PT;
                [-gap, 0, gap].forEach(dy => {
                    const dotEl = document.createElementNS(SVGNS, 'circle');
                    dotEl.setAttribute('cx', c.x); dotEl.setAttribute('cy', c.y + dy); dotEl.setAttribute('r', VDOTS_DOT_EM * fontPx / 2);
                    dotEl.setAttribute('fill', color); dotEl.style.pointerEvents = 'none';
                    group.appendChild(dotEl);
                });
                const area = box(c.x, c.y, Math.max(fontPx / 4, 8 * sw), gap + 2 * sw);
                group.insertBefore(area, group.firstChild);
                bind(area, 'body');
                return;
            }
            const L = drawLatexLabel(group, a.text || ' ', fontPx, color);
            L.place(c.x, c.y);
            L.el.style.pointerEvents = 'none';
            const area = box(c.x, c.y, Math.max(L.bw / 2 + 2 * sw, 8 * sw), Math.max(L.bh / 2 + 2 * sw, 6 * sw));
            group.insertBefore(area, L.el);
            bind(area, 'body');
            return;
        }
        if (a.type === 'atlas') {
            const { rows, fontPt } = atlasLayout(a, phys, style), fontPx = fontPt * PX_PER_PT;
            let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
            const grow = (x, y) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
            rows.forEach(r => {
                const p = scr({ x: r.x0, y: r.y }), q = scr({ x: r.x1, y: r.y }), t = scr({ x: r.textX, y: r.y });
                const ln = document.createElementNS(SVGNS, 'line');
                ln.setAttribute('x1', p.x); ln.setAttribute('y1', p.y); ln.setAttribute('x2', q.x); ln.setAttribute('y2', q.y);
                ln.setAttribute('stroke', color); ln.setAttribute('stroke-width', r.lw * PX_PER_PT);
                ln.style.pointerEvents = 'none';
                group.appendChild(ln);
                const L = drawLatexLabel(group, r.text || ' ', fontPx, color);
                L.place(t.x + L.bw / 2, t.y);
                L.el.style.pointerEvents = 'none';
                grow(p.x, p.y - fontPx / 2); grow(p.x, p.y + fontPx / 2); grow(t.x + L.bw, t.y);
            });
            if (rows.length) {
                const pad = 3 * sw, area = box((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2 + pad, (y1 - y0) / 2 + pad);
                group.insertBefore(area, group.firstChild);
                bind(area, 'body');
            }
            return;
        }
        const s = braceShape(a, phys);
        if (s) {
            const P = (p) => { const q = scr(p); return `${q.x} ${q.y}`; };
            let d = `M ${P(s.start)} `;
            s.ops.forEach(o => { d += o.c ? `C ${P(o.c[0])}, ${P(o.c[1])}, ${P(o.p)} ` : `L ${P(o.p)} `; });
            const path = document.createElementNS(SVGNS, 'path');
            path.setAttribute('d', d); path.setAttribute('fill', 'none'); path.setAttribute('stroke', color);
            path.setAttribute('stroke-width', BRACE_LINE_WIDTH * PX_PER_PT); path.setAttribute('class', 'annot-brace');
            path.style.pointerEvents = 'none';
            group.appendChild(path);
            if (highlighted) {
                const halo = path.cloneNode(); halo.setAttribute('stroke', '#2196f3'); halo.setAttribute('stroke-opacity', '0.35');
                halo.setAttribute('stroke-width', 8 * sw); halo.removeAttribute('class');
                group.insertBefore(halo, path);
            }
            const hit = path.cloneNode(); hit.setAttribute('stroke', 'transparent'); hit.setAttribute('stroke-width', Math.max(12 * sw, 3)); hit.removeAttribute('class');
            hit.style.pointerEvents = 'stroke';
            group.appendChild(hit);
            bind(hit, 'body');
            if (a.label) {
                const fontPt = labelFontPt(a, style), fontPx = fontPt * PX_PER_PT, tip = scr(s.tip);
                const L = drawLatexLabel(group, a.label, fontPx, color);
                const off = anchorLabelOffsetPt(s.normalDeg, { w: L.bw / PX_PER_PT, h: L.bh / PX_PER_PT });
                L.place(tip.x + off.x * PX_PER_PT, tip.y - off.y * PX_PER_PT);
                L.el.style.pointerEvents = 'none';
            }
        }
        if (i === activeIndex) {
            [['p0', a.x0, a.y0], ['p1', a.x1, a.y1]].forEach(([part, x, y]) => {
                const p = scalePt({ x, y }, vis), h = document.createElementNS(SVGNS, 'circle');
                h.setAttribute('cx', p.x); h.setAttribute('cy', p.y); h.setAttribute('r', (IS_COARSE ? 9 : 5) * sw);
                h.setAttribute('fill', '#fff'); h.setAttribute('stroke', '#0e639c'); h.setAttribute('stroke-width', 1.5 * sw);
                h.setAttribute('class', 'annot-handle');
                group.appendChild(h);
                bind(h, part);
            });
        }
    });
}

// Select tool: highlight under the selected curves, and the selection box while it is being dragged
export function renderSelection(curves, selection, rect, scales, vbWidth) {
    const g = dom.selectGroup;
    if (!g) return;
    g.innerHTML = '';
    const sw = screenUnit(vbWidth);
    (selection || []).forEach(ci => {
        const curve = curves[ci];
        if (!curve || curve.pts.length < 2) return;
        let d = '';
        computeCurveSegments(curve).forEach((seg, i) => {
            if (i === 0 || seg.isSplit) { const s = scalePt(seg.p0, scales); d += `M ${s.x} ${s.y} `; }
            const c1 = scalePt(seg.p1, scales), c2 = scalePt(seg.p2, scales), e = scalePt(seg.p3, scales);
            d += `C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${e.x} ${e.y} `;
        });
        const path = document.createElementNS(SVGNS, 'path');
        path.setAttribute('d', d); path.setAttribute('fill', 'none');
        path.setAttribute('stroke', '#2196f3'); path.setAttribute('stroke-opacity', '0.35');
        path.setAttribute('stroke-width', 10 * sw); path.setAttribute('stroke-linecap', 'round');
        path.setAttribute('class', 'selected-curve');
        path.style.pointerEvents = 'none';
        g.appendChild(path);
    });
    if (rect) {
        const a = scalePt({ x: rect.x0, y: rect.y0 }, scales), b = scalePt({ x: rect.x1, y: rect.y1 }, scales);
        const box = document.createElementNS(SVGNS, 'rect');
        box.setAttribute('x', Math.min(a.x, b.x)); box.setAttribute('y', Math.min(a.y, b.y));
        box.setAttribute('width', Math.abs(b.x - a.x)); box.setAttribute('height', Math.abs(b.y - a.y));
        box.setAttribute('fill', '#2196f3'); box.setAttribute('fill-opacity', '0.08');
        box.setAttribute('stroke', '#2196f3'); box.setAttribute('stroke-width', 1 * sw);
        box.setAttribute('stroke-dasharray', `${4 * sw} ${3 * sw}`);
        box.setAttribute('class', 'selection-box');
        box.style.pointerEvents = 'none';
        g.appendChild(box);
    }
}

// Dashed guide from another marking to the snapped position (drawn on top of the markings)
export function renderSnapGuide(guide, scales, vbWidth) {
    if (!guide) return;
    const sw = screenUnit(vbWidth), a = scalePt(guide.from, scales), b = scalePt(guide.to, scales);
    const line = document.createElementNS(SVGNS, 'line');
    line.setAttribute('x1', a.x); line.setAttribute('y1', a.y);
    line.setAttribute('x2', b.x); line.setAttribute('y2', b.y);
    line.setAttribute('stroke', '#e91e63'); line.setAttribute('stroke-width', 1.2 * sw);
    line.setAttribute('stroke-dasharray', `${4 * sw} ${3 * sw}`);
    line.setAttribute('class', 'snap-guide');
    line.style.pointerEvents = 'none';
    dom.marksGroup.appendChild(line);
}

// --- Markings (dots, ticks, labels) ---

// Very small LaTeX-to-SVG preview: strips $...$, handles _x, _{..}, ^x, ^{..} and greek letters.
const GREEK = { alpha:'α', beta:'β', gamma:'γ', delta:'δ', epsilon:'ε', varepsilon:'ε', zeta:'ζ', eta:'η', theta:'θ', iota:'ι', kappa:'κ',
    lambda:'λ', mu:'μ', nu:'ν', xi:'ξ', pi:'π', rho:'ρ', sigma:'σ', tau:'τ', phi:'φ', varphi:'φ', chi:'χ', psi:'ψ', omega:'ω',
    Gamma:'Γ', Delta:'Δ', Theta:'Θ', Lambda:'Λ', Xi:'Ξ', Pi:'Π', Sigma:'Σ', Phi:'Φ', Psi:'Ψ', Omega:'Ω', infty:'∞', prime:'′', ell:'ℓ', cdot:'·' };

function fillLatexPreview(textEl, latex, fontPx) {
    let src = latex.replace(/\$/g, '').replace(/\\(mathrm|mathit|mathbf|mathcal|text|operatorname)\s*/g, '')
        .replace(/\\([A-Za-z]+)/g, (m, name) => GREEK[name] !== undefined ? GREEK[name] : name)
        .replace(/\\,|\;|\\!|~/g, ' ');
    let i = 0, shift = 0;
    const push = (str, kind) => {
        if (!str) return;
        const t = document.createElementNS(SVGNS, 'tspan');
        const newShift = kind === 'sub' ? 0.3 * fontPx : kind === 'sup' ? -0.4 * fontPx : 0;
        t.setAttribute('dy', newShift - shift);
        shift = newShift;
        if (kind) t.setAttribute('font-size', fontPx * 0.7);
        t.textContent = str;
        textEl.appendChild(t);
    };
    let plain = '';
    const readGroup = () => {
        if (src[i] === '{') {
            let depth = 1, j = i + 1;
            while (j < src.length && depth > 0) { if (src[j] === '{') depth++; else if (src[j] === '}') depth--; j++; }
            const g = src.slice(i + 1, j - 1); i = j; return g.replace(/[{}]/g, '');
        }
        const c = src[i] || ''; i++; return c;
    };
    while (i < src.length) {
        const c = src[i];
        if (c === '_' || c === '^') {
            push(plain, null); plain = ''; i++;
            push(readGroup(), c === '_' ? 'sub' : 'sup');
        } else if (c === '{' || c === '}') { i++; }
        else { plain += c; i++; }
    }
    push(plain, null);
}

// --- Labels typeset like LaTeX: MathJax (TeX layout, Computer Modern fonts, TeX box metrics) ---
// A TikZ label is text mode: $...$ parts are math, everything else is upright text.
function labelTeX(text) {
    return text.split(/(?<!\\)\$/).map((s, i) => i % 2 ? s : (s === '' ? '' : `\\text{${s}}`)).join('');
}
const mjCache = new Map();
// { svg, w, h, d } with the box width, height and depth in em, or null if MathJax is not available
function typesetLabel(text) {
    const MJ = window.MathJax;
    if (!MJ || typeof MJ.tex2svg !== 'function') return null;
    if (mjCache.has(text)) return mjCache.get(text);
    let res = null;
    try {
        const svg = MJ.tex2svg(labelTeX(text), { display: false }).querySelector('svg');
        const vb = svg.getAttribute('viewBox').split(/[\s,]+/).map(Number); // units of 1/1000 em, y up to -height
        svg.removeAttribute('style'); svg.removeAttribute('width'); svg.removeAttribute('height');
        svg.setAttribute('overflow', 'visible');
        res = { svg, w: vb[2] / 1000, h: -vb[1] / 1000, d: (vb[3] + vb[1]) / 1000 };
    } catch (e) { res = null; }
    mjCache.set(text, res);
    return res;
}
setLabelMeasurer(text => { const t = typesetLabel(text); return t ? { w: t.w, h: t.h + t.d } : null; });

// Draws a label into `group`. Returns the element, its text box (width, height + depth) and a function
// that centres the text box at (cx, cy).
function drawLatexLabel(group, text, fontPx, color) {
    const tex = typesetLabel(text);
    if (tex) {
        const el = tex.svg.cloneNode(true);
        const bw = tex.w * fontPx, bh = (tex.h + tex.d) * fontPx;
        el.setAttribute('width', bw); el.setAttribute('height', bh);
        el.setAttribute('color', color); el.style.color = color;
        group.appendChild(el);
        return { el, bw, bh, place: (cx, cy) => { el.setAttribute('x', cx - bw / 2); el.setAttribute('y', cy - bh / 2); } };
    }
    // Fallback without MathJax: a rough imitation with SVG text
    const el = document.createElementNS(SVGNS, 'text');
    el.setAttribute('font-size', fontPx); el.setAttribute('fill', color);
    el.setAttribute('x', 0); el.setAttribute('y', 0);
    fillLatexPreview(el, text, fontPx);
    group.appendChild(el);
    let bb = { x: 0, y: -fontPx * 0.7, width: fontPx * 0.6 * text.length, height: fontPx };
    try { const b = el.getBBox(); if (b.width > 0) bb = b; } catch (e) {}
    return { el, bw: bb.width, bh: bb.height, place: (cx, cy) => { el.setAttribute('x', cx - (bb.x + bb.width / 2)); el.setAttribute('y', cy - (bb.y + bb.height / 2)); } };
}

// Text colour for the preview, read from the label's extra TikZ options (e.g. "red", "text=blue!60")
const XCOLORS = { red: '#ff0000', green: '#00ff00', blue: '#0000ff', cyan: '#00ffff', magenta: '#ff00ff', yellow: '#ffff00',
    black: '#000000', gray: '#808080', darkgray: '#404040', lightgray: '#bfbfbf', white: '#ffffff', brown: '#bf8040',
    lime: '#bfff00', olive: '#808000', orange: '#ff8000', pink: '#ffbfbf', purple: '#bf0040', teal: '#008080', violet: '#800080' };
// Approximate arrow tips for the preview: a bar, an open head for > and <, or a filled head for named tips
function drawArrowTips(group, curve, scales, lineWidth, color) {
    const arrow = curve.isClosed ? null : findArrow(curve.options);
    if (!arrow || (!arrow.start && !arrow.end)) return;
    const geo = buildGeometry(curve);
    if (!geo || geo.samples.length < 2) return;
    const s = geo.samples.map(p => scalePt(p, scales)), size = (1.6 + 1.75 * lineWidth) * PX_PER_PT;
    const tip = (spec, at, inner) => {
        if (!spec) return;
        let len = Math.hypot(at.x - inner.x, at.y - inner.y) || 1;
        const ux = (at.x - inner.x) / len, uy = (at.y - inner.y) / len, nx = -uy, ny = ux;
        const P = (a, b) => `${at.x + ux * a + nx * b} ${at.y + uy * a + ny * b}`;
        const path = document.createElementNS(SVGNS, 'path');
        path.style.pointerEvents = 'none';
        if (spec.includes('|')) {
            path.setAttribute('d', `M ${P(0, size * 0.7)} L ${P(0, -size * 0.7)}`);
            path.setAttribute('fill', 'none'); path.setAttribute('stroke', color); path.setAttribute('stroke-width', lineWidth * PX_PER_PT);
        } else if (/[<>]/.test(spec)) {
            path.setAttribute('d', `M ${P(-size, size * 0.65)} L ${P(0, 0)} L ${P(-size, -size * 0.65)}`);
            path.setAttribute('fill', 'none'); path.setAttribute('stroke', color); path.setAttribute('stroke-width', lineWidth * PX_PER_PT);
        } else {
            path.setAttribute('d', `M ${P(-size * 1.3, size * 0.6)} L ${P(0, 0)} L ${P(-size * 1.3, -size * 0.6)} Z`);
            path.setAttribute('fill', color);
        }
        group.appendChild(path);
    };
    tip(arrow.start, s[0], s[1]);
    tip(arrow.end, s[s.length - 1], s[s.length - 2]);
}

function previewColor(opts) {
    let col = null;
    (opts || '').split(',').map(o => o.trim()).forEach(o => {
        const m = o.match(/^(?:text|color|draw)\s*=\s*([A-Za-z]+)/) || o.match(/^([A-Za-z]+)(?:!|$)/);
        if (m && XCOLORS[m[1]]) col = XCOLORS[m[1]];
    });
    return col;
}

export function renderMarks(opts) {
    const { curves, geos, activeMark, vis, phys, vbWidth, currentMode, style, nodeCandidates } = opts;
    const group = dom.marksGroup;
    group.innerHTML = '';
    const sw = screenUnit(vbWidth);
    const interactive = MARK_MODES.includes(currentMode);

    curves.forEach((curve, ci) => {
        const geo = geos[ci];
        if (!geo || !curve.marks) return;

        curve.marks.forEach((m, mi) => {
            const selected = activeMark && activeMark.ci === ci && activeMark.mi === mi;
            const lost = m.node && m.node.lost;
            const color = lost ? '#e53935' : (selected ? '#0e639c' : '#222');
            const us = expandMark(geo, m);
            const { size: sizePt, tickWidth } = markExtent(m, curve, style);

            us.forEach((u, inst) => {
                const p = pointAt(geo, u);
                const sp = scalePt(p, vis);
                let tx = p.dx * vis.sx, ty = p.dy * vis.sy;
                const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
                const nx = -ty, ny = tx; // screen normal

                if (selected) {
                    const halo = document.createElementNS(SVGNS, 'circle');
                    halo.setAttribute('cx', sp.x); halo.setAttribute('cy', sp.y);
                    halo.setAttribute('r', Math.max(7 * sw, sizePt * PX_PER_PT / 2 + 3 * sw));
                    halo.setAttribute('fill', lost ? 'rgba(229, 57, 53, 0.18)' : 'rgba(14, 99, 156, 0.18)');
                    halo.setAttribute('stroke', 'none');
                    group.appendChild(halo);
                }

                if (m.type === 'dot') {
                    const c = document.createElementNS(SVGNS, 'circle');
                    c.setAttribute('cx', sp.x); c.setAttribute('cy', sp.y);
                    c.setAttribute('r', sizePt * PX_PER_PT / 2);
                    c.setAttribute('fill', color);
                    group.appendChild(c);
                } else if (m.type === 'tick') {
                    const h = sizePt * PX_PER_PT / 2;
                    const l = document.createElementNS(SVGNS, 'line');
                    l.setAttribute('x1', sp.x - nx * h); l.setAttribute('y1', sp.y - ny * h);
                    l.setAttribute('x2', sp.x + nx * h); l.setAttribute('y2', sp.y + ny * h);
                    l.setAttribute('stroke', color);
                    l.setAttribute('stroke-width', Math.max(tickWidth * PX_PER_PT, selected ? 1.5 * sw : 0));
                    group.appendChild(l);
                } else if (interactive || selected) {
                    const d = document.createElementNS(SVGNS, 'rect');
                    const r = 3.5 * sw;
                    d.setAttribute('x', sp.x - r); d.setAttribute('y', sp.y - r);
                    d.setAttribute('width', 2 * r); d.setAttribute('height', 2 * r);
                    d.setAttribute('transform', `rotate(45 ${sp.x} ${sp.y})`);
                    d.setAttribute('fill', 'none'); d.setAttribute('stroke', color);
                    d.setAttribute('stroke-width', 1.2 * sw);
                    group.appendChild(d);
                }

                // Series end handles
                if (selected && isSeries(m) && (inst === 0 || inst === us.length - 1)) {
                    const hdl = document.createElementNS(SVGNS, 'rect');
                    const r = 5 * sw;
                    hdl.setAttribute('x', sp.x - r); hdl.setAttribute('y', sp.y - r);
                    hdl.setAttribute('width', 2 * r); hdl.setAttribute('height', 2 * r);
                    hdl.setAttribute('fill', 'none'); hdl.setAttribute('stroke', '#0e639c');
                    hdl.setAttribute('stroke-width', 1.5 * sw);
                    group.appendChild(hdl);
                }

                // Label (placed like TikZ: label=angle:text with the default inner sep)
                const text = seriesLabel(m, inst);
                if (text) {
                    const fontPt = labelFontPt(m, style), fontPx = fontPt * PX_PER_PT;
                    const labelColor = lost ? '#e53935' : (previewColor(m.labelOpts) || '#111');
                    const { el, bw, bh, place } = drawLatexLabel(group, text, fontPx, labelColor);
                    // Placed by the same rules as the bounding box, which follow TikZ
                    const off = labelCenterOffsetPt(m, p, phys, style, { w: bw / PX_PER_PT, h: bh / PX_PER_PT }, curve);
                    const halfW = off.hw * PX_PER_PT, halfH = off.hh * PX_PER_PT;
                    const cx = sp.x + off.x * PX_PER_PT, cy = sp.y - off.y * PX_PER_PT;
                    place(cx, cy);
                    el.style.pointerEvents = 'none';
                    // Selection highlight and drag area: the label node's box
                    const area = document.createElementNS(SVGNS, 'rect');
                    area.setAttribute('x', cx - halfW); area.setAttribute('y', cy - halfH);
                    area.setAttribute('width', 2 * halfW); area.setAttribute('height', 2 * halfH);
                    area.setAttribute('rx', 2 * sw);
                    area.setAttribute('class', 'label-box');
                    area.setAttribute('fill', selected ? 'rgba(14, 99, 156, 0.12)' : 'transparent');
                    group.insertBefore(area, el);
                    if (interactive) {
                        area.style.cursor = 'move';
                        area.addEventListener('pointerdown', (e) => {
                            if (e.button !== 0) return;
                            callbacks.onLabelMousedown(ci, mi, inst, e);
                        });
                    } else {
                        area.style.pointerEvents = 'none';
                    }
                }

                if (interactive) {
                    if (lost) {
                        const tip = document.createElementNS(SVGNS, 'title');
                        tip.textContent = 'Lost node: the two branches no longer cross here';
                        group.appendChild(tip);
                    }
                    const hit = document.createElementNS(SVGNS, 'circle');
                    hit.setAttribute('cx', sp.x); hit.setAttribute('cy', sp.y);
                    hit.setAttribute('r', Math.max((IS_COARSE ? 14 : 7) * sw, sizePt * PX_PER_PT / 2));
                    hit.setAttribute('fill', 'transparent');
                    hit.style.cursor = 'move';
                    hit.addEventListener('pointerdown', (e) => {
                        if (e.button !== 0) return;
                        callbacks.onMarkMousedown(ci, mi, inst, us.length, e);
                    });
                    group.appendChild(hit);
                }
            });
        });
    });

    // Node tool: hollow circles on every crossing that has no marking yet
    (nodeCandidates || []).forEach((n, idx) => {
        const sp = scalePt(n, vis);
        const c = document.createElementNS(SVGNS, 'circle');
        c.setAttribute('cx', sp.x); c.setAttribute('cy', sp.y);
        c.setAttribute('r', 6 * sw);
        c.setAttribute('class', 'node-candidate');
        c.setAttribute('stroke-width', 1.8 * sw);
        c.style.cursor = 'pointer';
        const tip = document.createElementNS(SVGNS, 'title');
        tip.textContent = n.a.ci === n.b.ci ? 'Self-crossing: click to mark' : 'Crossing: click to mark';
        c.appendChild(tip);
        c.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            callbacks.onNodeCandidateMousedown(idx, e);
        });
        group.appendChild(c);
    });
}
