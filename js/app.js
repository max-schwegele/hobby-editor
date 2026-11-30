import { 
    SCALE, tikzToPx, pxToTikz, tikzToPxObj, pxToTikzObj, 
    scalePt, unscalePt, snapPt, distToSegmentSquared
, screenUnit, IS_COARSE } from './geometry.js';
import { parseTikzToData, findUnsupported } from './tikz-parser.js';
import { showMessage, initDialogs } from './dialog.js';
import { initTouch } from './touch.js';
import { serializeLibrary, writeAutosave, startupAutosave, listAutosaves, startNewSlot } from './autosave.js';
import { initRenderer, renderBbox, renderCurves, renderPoints, renderMarks, renderSnapGuide, renderSelection, renderAnnotations, MARK_MODES } from './renderer.js';
import {
    newMark, buildGeometry, pointAt, projectToCurve, snapTargets, arcAt, uAtArc,
    isSeries, expandMark, withMarksKept, PX_PER_PT, LABEL_INNER_SEP_PT,
    findNodes, nodeLink, trackNodeMarks, hasIndexPlaceholder, levelCrossings, setDocumentFontSize
} from './marks.js';
import { 
    initLibrary, getLibrary, getActiveTabIndex, 
    addNewTab, clearLibrary, exportLibrary, 
    importLibrary, saveCurrentTab, switchTab, renderTabs, replaceLibrary
} from './library.js';
import { state, saveState, undo, redo, clearState, setHistorySettings } from './state.js';
import { 
    initUI, updateUI, updateLatexTextarea, getVisualScales, getPhysScales, getMarkStyle, setMarkStyle, getNodeToolSettings,
    ioField, uiScale, uiXScale, uiYScale, uiSnapEnabled, uiSnapStep 
} from './ui.js';
import { generatePermalink, loadFromPermalink } from './permalink.js';
import { DEFAULTS } from './defaults.js';
import { autoBox, boxForMode } from './bbox.js';
import { cloneCurves, deleteCurves, moveCurves, mirrorAtY, mirrorAtX, rotateCurves, cloneAnnotations, moveAnnotations, mirrorAnnotationsAtY, mirrorAnnotationsAtX, rotateAnnotations } from './selection.js';
import { ANNOT_MODES, newText, newBrace, newAtlas } from './annotations.js';

// --- DOM Elements ---
const svg = document.getElementById('workspace');
const curvesGroup = document.getElementById('curves-group');
const pointsGroup = document.getElementById('points-group');
const marksGroup = document.getElementById('marks-group');
const selectGroup = document.getElementById('select-group');
const annotGroup = document.getElementById('annot-group');
const bboxGroup = document.getElementById('bbox-group');
const gridGroup = document.getElementById('grid');
const tabsContainer = document.getElementById('tabs-container');

const btnModeEdit = document.getElementById('btn-mode-edit');
const btnModePan = document.getElementById('btn-mode-pan');
const btnModeSelect = document.getElementById('btn-mode-select');
const btnModeAnnots = { text: document.getElementById('btn-mode-text'), brace: document.getElementById('btn-mode-brace'), atlas: document.getElementById('btn-mode-atlas') };
const btnModeMarks = { dot: document.getElementById('btn-mode-dot'), tick: document.getElementById('btn-mode-tick'), label: document.getElementById('btn-mode-label'), node: document.getElementById('btn-mode-node') };

if (svg) svg.addEventListener('contextmenu', e => e.preventDefault());

// --- Core Helper ---
function getSVGCoords(e) {
    let pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    return pt.matrixTransform(svg.getScreenCTM().inverse());
}

function getVisibleBounds() {
    if (!svg) return { minX: state.vbX, minY: state.vbY, maxX: state.vbX + state.vbWidth, maxY: state.vbY + state.vbHeight };
    
    let pt1 = svg.createSVGPoint(); pt1.x = 0; pt1.y = 0;
    let pt2 = svg.createSVGPoint(); pt2.x = svg.clientWidth; pt2.y = svg.clientHeight;
    
    let mat = svg.getScreenCTM().inverse();
    let pMin = pt1.matrixTransform(mat);
    let pMax = pt2.matrixTransform(mat);
    
    return { 
        minX: Math.min(pMin.x, pMax.x), 
        minY: Math.min(pMin.y, pMax.y), 
        maxX: Math.max(pMin.x, pMax.x), 
        maxY: Math.max(pMin.y, pMax.y) 
    };
}

// On a Mac, Cmd does what Ctrl does elsewhere, and the keys have other names
const modKey = (e) => e.ctrlKey || e.metaKey;
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || '');
const keyNames = (text) => IS_MAC ? text.replace(/Ctrl/g, 'Cmd').replace(/Alt/g, 'Option') : text;

const TIKZ_DEFAULT_LINE_WIDTH = 0.4; // pt, for curves without a line width of their own

function refreshUI() {
    updateUI(); 
    updateAnnotUI();
    const contextBar = document.getElementById('context-toolbox');
    const markBar = document.getElementById('mark-toolbox');
    const markSelected = state.activeMark !== null;
    if (contextBar) {
        if (state.activeCurveIndex !== -1 && !markSelected) contextBar.classList.add('show');
        else contextBar.classList.remove('show');
    }
    if (markBar) markBar.classList.toggle('show', markSelected);
    const nodeBar = document.getElementById('node-toolbox');
    if (nodeBar) nodeBar.classList.toggle('show', state.currentMode === 'node' && !markSelected);
    const selBar = document.getElementById('select-toolbox');
    if (selBar) {
        selBar.classList.toggle('show', state.currentMode === 'select');
        const n = selCount();
        const info = document.getElementById('ui-select-count');
        if (info) info.textContent = n === 0 ? 'Box or click curves' : `${n} object${n === 1 ? '' : 's'}`;
        selBar.querySelectorAll('button').forEach(b => { b.disabled = n === 0; });
        const paste = document.getElementById('btn-sel-paste');
        if (paste) paste.disabled = !hasClipboard();
        const width = document.getElementById('ui-sel-width');
        if (width) {
            const widths = [...new Set(state.selection.map(i => state.curves[i]).filter(Boolean).map(c => c.lineWidth ?? TIKZ_DEFAULT_LINE_WIDTH))];
            width.disabled = state.selection.length === 0;
            width.placeholder = widths.length > 1 ? 'mixed' : '';
            if (document.activeElement !== width) width.value = widths.length === 1 ? widths[0] : '';
        }
        const opts = document.getElementById('ui-sel-options');
        if (opts) {
            const all = [...new Set(state.selection.map(i => state.curves[i]).filter(Boolean).map(c => c.options || ''))];
            opts.disabled = state.selection.length === 0;
            opts.placeholder = all.length > 1 ? 'mixed' : (state.selection.length ? 'dashed, red, ->' : '');
            if (document.activeElement !== opts) opts.value = all.length === 1 ? all[0] : '';
        }
    }
}

// --- Live Bounding Box Logic ---
// The tab being edited, with its live (unsaved) curves and settings
function liveTab() {
    const style = getMarkStyle();
    return {
        curves: state.curves,
        annotations: state.annotations,
        scale: uiScale.value, xscale: uiXScale.value, yscale: uiYScale.value,
        dotSize: style.dotSize, tickLength: style.tickLength, labelSize: style.labelSize
    };
}

// All tabs for Max-Box: the saved ones, but the active tab in its live version
function liveTabs(cur) {
    const active = getActiveTabIndex();
    return getLibrary().filter((_, i) => i !== active).concat([cur]);
}

const boxToPx = (b) => ({ p1: tikzToPxObj(b.minX, b.minY), p2: tikzToPxObj(b.maxX, b.maxY) });

function updateLiveBbox() {
    const modeSelect = document.getElementById('ui-bbox-mode');
    const padInput = document.getElementById('ui-bbox-pad');
    if (!modeSelect) return;

    const mode = modeSelect.value;
    const pad = parseFloat(padInput.value) || 0; // cm on paper

    if (mode === 'off') { state.bbox = null; return; }

    const cur = liveTab();
    if (mode === 'manual') {
        if (!state.bbox && state.curves.length > 0) {
            const b = autoBox(cur, pad);
            state.bbox = b ? boxToPx(b) : { p1: tikzToPx(-1, -1), p2: tikzToPx(6, 5) };
        }
        return;
    }

    const b = boxForMode(cur, mode, liveTabs(cur), pad);
    state.bbox = b ? boxToPx(b) : null;
}

// --- Select tool: copy, mirror, move and delete whole curves ---
let clipboard = null; // { curves, annotations }: copies that survive switching tabs
const selCount = () => state.selection.length + state.selectionAnn.length;
const hasClipboard = () => !!clipboard && (clipboard.curves.length + clipboard.annotations.length > 0);

function afterSelectionChange() { refreshUI(); updateAll(true, true); }

function selectAll() {
    state.selection = state.curves.map((c, i) => i).filter(i => state.curves[i].pts.length >= 2);
    state.selectionAnn = state.annotations.map((_, i) => i);
    refreshUI(); updateAll(false, false);
}

// Appends copies and selects them
function appendCopies(curves, annotations) {
    const base = state.curves.length, aBase = state.annotations.length;
    cloneCurves(curves, curves.map((_, i) => i), base).forEach(c => state.curves.push(c));
    annotations.forEach(a => state.annotations.push(JSON.parse(JSON.stringify(a))));
    state.selection = curves.map((_, k) => base + k);
    state.selectionAnn = annotations.map((_, k) => aBase + k);
}

function currentCopies() {
    return { curves: cloneCurves(state.curves, state.selection, 0), annotations: cloneAnnotations(state.annotations, state.selectionAnn) };
}

function duplicateSelection() {
    if (!selCount()) return;
    const c = currentCopies();
    appendCopies(c.curves, c.annotations);
    afterSelectionChange();
}

function copySelection() {
    if (!selCount()) return;
    clipboard = currentCopies();
    refreshUI();
    const info = document.getElementById('ui-select-count');
    if (info) info.textContent = `Copied ${selCount()}`;
}

function pasteClipboard() {
    if (!hasClipboard()) return;
    if (getActiveTabIndex() === -1) addNewTab(true);
    appendCopies(clipboard.curves, clipboard.annotations);
    if (state.currentMode !== 'select') setMode('select', true);
    afterSelectionChange();
}

function deleteSelection() {
    if (!selCount()) return;
    deleteCurves(state.curves, state.selection);
    const gone = new Set(state.selectionAnn);
    state.annotations = state.annotations.filter((_, i) => !gone.has(i));
    state.selection = []; state.selectionAnn = [];
    state.activeCurveIndex = -1; state.activePointIndex = -1; state.activeMark = null; state.activeAnnotation = -1;
    afterSelectionChange();
}

function moveSelection(dx, dy) {
    if (!selCount() || (!dx && !dy)) return;
    moveCurves(state.curves, state.selection, dx, dy);
    moveAnnotations(state.annotations, state.selectionAnn, dx, dy);
    afterSelectionChange();
}

function mirrorSelection(axis) {
    if (!selCount()) return;
    const v = parseFloat(document.getElementById(axis === 'y' ? 'ui-sel-mirror-y' : 'ui-sel-mirror-x').value) || 0;
    if (axis === 'y') { mirrorAtY(state.curves, state.selection, v); mirrorAnnotationsAtY(state.annotations, state.selectionAnn, v); }
    else { mirrorAtX(state.curves, state.selection, v); mirrorAnnotationsAtX(state.annotations, state.selectionAnn, v); }
    afterSelectionChange();
}

function rotateSelection() {
    if (!selCount()) return;
    const deg = parseFloat(document.getElementById('ui-sel-rotate').value) || 0;
    if (!deg) return;
    // Centre of the drawn selection, snapped to the grid so that e.g. 90° keeps points on the grid
    let lo = { x: Infinity, y: Infinity }, hi = { x: -Infinity, y: -Infinity };
    const add = (px, py) => {
        const t = pxToTikzObj(px, py);
        lo.x = Math.min(lo.x, t.x); lo.y = Math.min(lo.y, t.y); hi.x = Math.max(hi.x, t.x); hi.y = Math.max(hi.y, t.y);
    };
    state.selection.forEach(ci => {
        const g = buildGeometry(state.curves[ci]);
        if (g) g.samples.forEach(p => add(p.x, p.y));
    });
    state.selectionAnn.forEach(i => {
        const a = state.annotations[i];
        if (a.type === 'brace') { add(a.x0, a.y0); add(a.x1, a.y1); } else add(a.x, a.y);
    });
    if (!isFinite(lo.x)) return;
    let cx = (lo.x + hi.x) / 2, cy = (lo.y + hi.y) / 2;
    if (uiSnapEnabled.checked) { const st = gridStep(); cx = Math.round(cx / st) * st; cy = Math.round(cy / st) * st; }
    rotateCurves(state.curves, state.selection, deg, cx, cy);
    rotateAnnotations(state.annotations, state.selectionAnn, deg, cx, cy);
    afterSelectionChange();
}

// Annotations lying inside the box (editor px); for a brace both ends count
function annotationsInBox(r) {
    const x0 = Math.min(r.x0, r.x1), x1 = Math.max(r.x0, r.x1), y0 = Math.min(r.y0, r.y1), y1 = Math.max(r.y0, r.y1);
    const inside = (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
    const out = [];
    state.annotations.forEach((a, i) => {
        if (a.type === 'brace' ? (inside(a.x0, a.y0) && inside(a.x1, a.y1)) : inside(a.x, a.y)) out.push(i);
    });
    return out;
}

// --- Free text and braces ---
function activeAnnotation() { return state.annotations[state.activeAnnotation] || null; }

let annotInFields = null; // the object whose values the toolbar fields currently show

function updateAnnotUI() {
    const bar = document.getElementById('annot-toolbox');
    if (!bar) return;
    const a = activeAnnotation();
    bar.classList.toggle('show', !!a);
    if (!a) return;
    const isBrace = a.type === 'brace', isAtlas = a.type === 'atlas';
    document.getElementById('ui-annot-title').textContent = isAtlas ? 'Atlas:' : (isBrace ? 'Brace:' : 'Text:');
    bar.querySelectorAll('.annot-text-only').forEach(el => { el.style.display = isAtlas ? 'none' : ''; });
    bar.querySelectorAll('.annot-atlas-only').forEach(el => { el.style.display = isAtlas ? '' : 'none'; });
    bar.querySelectorAll('.annot-brace-only').forEach(el => { el.style.display = isBrace ? '' : 'none'; });
    if (isAtlas) { document.getElementById('ui-annot-size').value = a.labelSize || ''; renderAtlasRows(a); return; }
    const input = document.getElementById('ui-annot-text'), size = document.getElementById('ui-annot-size'), amp = document.getElementById('ui-annot-amp');
    // A focused field is left alone while typing, but it must follow when another object becomes active
    const switched = annotInFields !== a;
    annotInFields = a;
    if (switched || document.activeElement !== input) input.value = isBrace ? a.label : a.text;
    size.value = a.labelSize || '';
    if (isBrace && (switched || document.activeElement !== amp)) amp.value = a.amplitude;
}

// The row editor of the atlas. It is rebuilt only when the atlas or its number of rows changes, so typing keeps the focus.
let atlasRowsKey = '';
function renderAtlasRows(a) {
    const box = document.getElementById('annot-atlas-rows');
    const key = `${state.activeAnnotation}:${a.rows.length}`;
    if (key === atlasRowsKey && box.childElementCount === a.rows.length) {
        [...box.children].forEach((row, i) => {
            const [w, t] = row.querySelectorAll('input');
            if (document.activeElement !== w) w.value = a.rows[i].lw;
            if (document.activeElement !== t) t.value = a.rows[i].text;
        });
        return;
    }
    atlasRowsKey = key;
    box.innerHTML = '';
    a.rows.forEach((r, i) => {
        const row = document.createElement('div');
        row.className = 'atlas-row';
        const w = document.createElement('input');
        w.type = 'number'; w.step = '0.1'; w.min = '0.1'; w.value = r.lw; w.title = 'Line width in pt';
        const t = document.createElement('input');
        t.type = 'text'; t.spellcheck = false; t.value = r.text; t.title = 'LaTeX, e.g. $g=2$';
        const del = document.createElement('button');
        del.className = 'toolbar-text-btn'; del.textContent = '−'; del.title = 'Remove this row';
        const cur = () => (activeAnnotation() || { rows: [] }).rows[i];
        w.addEventListener('input', () => { const v = parseFloat(w.value), c = cur(); if (c && v > 0) { c.lw = v; updateAll(true, false); } });
        t.addEventListener('input', () => { const c = cur(); if (c) { c.text = t.value; updateAll(true, false); } });
        w.addEventListener('change', () => updateAll(true, true));
        t.addEventListener('change', () => updateAll(true, true));
        del.addEventListener('click', (e) => {
            e.preventDefault();
            const at = activeAnnotation();
            if (!at || at.rows.length <= 1) return;
            at.rows.splice(i, 1);
            refreshUI(); updateAll(true, true);
        });
        row.append(w, t, del);
        box.appendChild(row);
    });
}

// Rows for a new atlas: one per line width used above the default
function atlasRowsFromCurves() {
    const widths = [...new Set(state.curves.map(c => parseFloat(c.lineWidth)).filter(v => v > DEFAULTS.lineWidth))].sort((a, b) => a - b);
    return (widths.length ? widths : [1.6]).map(lw => ({ lw, text: '$g=$' }));
}

// A text that was emptied and left behind is removed, so it cannot end up in the export as an empty node
function dropEmptyText() {
    const a = activeAnnotation();
    if (!a || a.type !== 'text' || (a.text || '').trim() !== '') return false;
    state.annotations.splice(state.activeAnnotation, 1);
    state.activeAnnotation = -1;
    return true;
}

// The newest object of a kind, so that the next one starts with the same content
const newestAnnotation = (type) => [...state.annotations].reverse().find(a => a.type === type);

function selectAnnotation(i) {
    state.activeAnnotation = i;
    state.activeCurveIndex = -1; state.activePointIndex = -1; state.activeMark = null;
}

function deleteActiveAnnotation() {
    if (state.activeAnnotation < 0) return;
    state.annotations.splice(state.activeAnnotation, 1);
    state.activeAnnotation = -1;
    refreshUI(); updateAll(true, true);
}

function setupAnnotationToolbar() {
    const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };
    const setSelectionWidth = (e, record) => {
        const v = parseFloat(e.target.value);
        if (isNaN(v) || v < 0) { if (record) refreshUI(); return; }
        state.selection.forEach(i => { if (state.curves[i]) state.curves[i].lineWidth = v; });
        updateAll(true, record);
    };
    on('ui-sel-width', 'input', (e) => setSelectionWidth(e, false));
    on('ui-sel-width', 'change', (e) => setSelectionWidth(e, true));
    const setSelectionOptions = (e, record) => {
        state.selection.forEach(i => { if (state.curves[i]) state.curves[i].options = e.target.value.trim(); });
        updateAll(true, record);
    };
    on('ui-sel-options', 'input', (e) => setSelectionOptions(e, false));
    on('ui-sel-options', 'change', (e) => setSelectionOptions(e, true));
    on('ui-curve-options', 'input', (e) => {
        const c = state.curves[state.activeCurveIndex];
        if (c) { c.options = e.target.value.trim(); updateAll(true, false); }
    });
    on('ui-curve-options', 'change', () => updateAll(true, true));

    on('ui-annot-text', 'input', (e) => {
        const a = activeAnnotation(); if (!a) return;
        if (a.type === 'brace') a.label = e.target.value; else a.text = e.target.value;
        updateAll(true, false);
    });
    on('ui-annot-text', 'change', () => updateAll(true, true));
    on('ui-annot-size', 'change', (e) => { const a = activeAnnotation(); if (a) { a.labelSize = e.target.value || null; updateAll(true, true); } });
    on('ui-annot-amp', 'input', (e) => { const a = activeAnnotation(), v = parseFloat(e.target.value); if (a && a.type === 'brace' && v > 0) { a.amplitude = v; updateAll(true, false); } });
    on('ui-annot-amp', 'change', () => updateAll(true, true));
    on('btn-atlas-add', 'click', (e) => {
        e.preventDefault(); e.target.blur();
        const a = activeAnnotation(); if (!a || a.type !== 'atlas') return;
        const last = a.rows[a.rows.length - 1];
        a.rows.push({ lw: last ? Number((last.lw + 1).toFixed(2)) : 1.6, text: '$g=$' });
        refreshUI(); updateAll(true, true);
    });
    on('btn-annot-flip', 'click', (e) => {
        e.preventDefault(); e.target.blur();
        const a = activeAnnotation(); if (!a || a.type !== 'brace') return;
        [a.x0, a.x1] = [a.x1, a.x0]; [a.y0, a.y1] = [a.y1, a.y0];
        updateAll(true, true);
    });
    on('btn-annot-delete', 'click', (e) => { e.preventDefault(); e.target.blur(); deleteActiveAnnotation(); });
    on('btn-annot-clear', 'click', (e) => { e.preventDefault(); e.target.blur(); const dropped = dropEmptyText(); state.activeAnnotation = -1; refreshUI(); updateAll(dropped, dropped); });
}

// Curves whose whole drawn path lies inside the box (editor px)
function curvesInBox(r) {
    const x0 = Math.min(r.x0, r.x1), x1 = Math.max(r.x0, r.x1), y0 = Math.min(r.y0, r.y1), y1 = Math.max(r.y0, r.y1);
    const out = [];
    state.curves.forEach((c, i) => {
        const g = buildGeometry(c);
        if (g && g.samples.every(p => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1)) out.push(i);
    });
    return out;
}

function gridStep() { const v = parseFloat(uiSnapStep.value); return v > 0 ? v : 0.5; }

// --- Renderer Callbacks ---
const domElements = { bboxGroup, curvesGroup, pointsGroup, gridGroup, marksGroup, selectGroup, annotGroup };
const eventCallbacks = {
    onBboxDragStart: (index, e) => {
        const modeSelect = document.getElementById('ui-bbox-mode');
        if (modeSelect && modeSelect.value !== 'manual') modeSelect.value = 'manual';
        
        state.draggingData = { isBbox: true, pointIndex: index };
        e.stopPropagation(); 
        updateAll();
    },
    onBboxDblClick: (e) => {
        const modeSelect = document.getElementById('ui-bbox-mode');
        if (modeSelect) modeSelect.value = 'off';
        state.bbox = null; 
        e.stopPropagation(); 
        updateAll(true, true);
    },
    onAnnotMousedown: (i, part, e) => {
        e.stopPropagation();
        const wasActive = state.activeAnnotation;
        if (i !== wasActive && dropEmptyText() && i > wasActive) i--;
        if (state.currentMode === 'select') {
            if (modKey(e)) {
                const k = state.selectionAnn.indexOf(i);
                if (k >= 0) state.selectionAnn.splice(k, 1); else state.selectionAnn.push(i);
                refreshUI(); updateAll(false, false); return;
            }
            const onTouch = e.pointerType === 'touch', wasSelected = state.selectionAnn.includes(i);
            if (!wasSelected) { if (onTouch) state.selectionAnn.push(i); else { state.selection = []; state.selectionAnn = [i]; } }
            state.draggingData = { isSelectionMove: true, start: unscalePt(getSVGCoords(e), getVisualScales()),
                snapshot: JSON.stringify(state.curves), snapshotAnn: JSON.stringify(state.annotations), moved: false, clickedAnn: i, touchRemove: onTouch ? wasSelected : undefined };
            refreshUI(); updateAll(false, false); return;
        }
        selectAnnotation(i);
        const a = state.annotations[i];
        state.draggingData = { isAnnot: true, index: i, part, start: unscalePt(getSVGCoords(e), getVisualScales()), snapshot: JSON.stringify(a), moved: false };
        refreshUI(); updateAll(false, false);
    },
    onCurveMousedown: (index, curve, e) => {
        if (ANNOT_MODES.includes(state.currentMode)) return; // the canvas handles the click (curves do not block these tools)
        if (state.currentMode === 'select') {
            e.stopPropagation();
            if (modKey(e)) { // Ctrl+click adds or removes a curve
                const k = state.selection.indexOf(index);
                if (k >= 0) state.selection.splice(k, 1); else state.selection.push(index);
                refreshUI(); updateAll(false, false); return;
            }
            const onTouch = e.pointerType === 'touch', wasSelected = state.selection.includes(index);
            if (!wasSelected) { if (onTouch) state.selection.push(index); else { state.selection = [index]; state.selectionAnn = []; } }
            // Dragging a selected curve moves the whole selection (in grid steps; Ctrl for free moves)
            state.draggingData = { isSelectionMove: true, start: unscalePt(getSVGCoords(e), getVisualScales()),
                snapshot: JSON.stringify(state.curves), snapshotAnn: JSON.stringify(state.annotations), moved: false, clicked: index, touchRemove: onTouch ? wasSelected : undefined };
            refreshUI(); updateAll(false, false); return;
        }
        if (MARK_MODES.includes(state.currentMode)) {
            if (state.currentMode !== 'node') placeMark(index, e);
            else if (state.activeMark) { state.activeMark = null; refreshUI(); updateAll(false, false); }
            e.stopPropagation(); return;
        }
        if (e.altKey) {
            const pt = getSVGCoords(e);
            let scales = getVisualScales();
            let unscaled = unscalePt(pt, scales);
            let finalPt = snapPt(unscaled, uiSnapEnabled.checked && !modKey(e), parseFloat(uiSnapStep.value));
            
            let closestIndex = 0; let minDist = Infinity;
            let ptsArray = curve.pts; let n_pts = ptsArray.length;
            let check_segs = curve.isClosed ? n_pts : n_pts - 1;
            
            for(let i = 0; i < check_segs; i++) {
                let next_i = (i + 1) % n_pts;
                let d2 = distToSegmentSquared(finalPt, ptsArray[i], ptsArray[next_i]);
                if(d2 < minDist) { minDist = d2; closestIndex = i; }
            }
            
            const same = (p) => p && Math.hypot(p.x - finalPt.x, p.y - finalPt.y) < 0.5;
            if (same(ptsArray[closestIndex]) || same(ptsArray[(closestIndex + 1) % n_pts])) { e.stopPropagation(); return; } // no doubled points
            withMarksKept(curve, () => {
                curve.pts.splice(closestIndex + 1, 0, { x: finalPt.x, y: finalPt.y, outAngle: null, inAngle: null, syncAngles: false, connected: false, split: false });
            });
            state.activeCurveIndex = index; state.activePointIndex = closestIndex + 1;
            refreshUI(); updateAll(true, true); e.stopPropagation(); return;
        }
        state.activeCurveIndex = index; refreshUI(); updateAll(false, false); e.stopPropagation();
    },
    onMarkMousedown: (ci, mi, inst, nInst, e) => {
        e.stopPropagation();
        const curve = state.curves[ci];
        if (e.altKey) {
            curve.marks.splice(mi, 1);
            state.activeMark = null;
            refreshUI(); updateAll(true, true); return;
        }
        selectMark(ci, mi);
        const m = curve.marks[mi];
        let handle = 'u';
        if (isSeries(m)) handle = inst === 0 ? 'u' : (inst === nInst - 1 ? 'u2' : 'shift');
        startMarkDrag(ci, mi, handle, e);
        refreshUI(); updateAll(false, false);
    },
    onNodeCandidateMousedown: (idx, e) => {
        e.stopPropagation();
        const n = state.nodeCandidates && state.nodeCandidates[idx];
        if (!n) return;
        const st = getNodeToolSettings();
        const used = state.curves.reduce((k, c) => k + (c.marks || []).filter(m => m.node && st.label && m.label === st.label).length, 0);
        const ref = addNodeMark(n, st, st.start + used);
        selectMark(ref.ci, ref.mi);
        refreshUI(); updateAll(true, true);
    },
    onLabelMousedown: (ci, mi, inst, e) => {
        e.stopPropagation();
        selectMark(ci, mi);
        state.draggingData = { isLabel: true, ci, mi, inst };
        refreshUI(); updateAll(false, false);
    },
    onPointMousedown: (cIndex, pIndex, e) => {
        if (e.altKey) {
            withMarksKept(state.curves[cIndex], () => state.curves[cIndex].pts.splice(pIndex, 1));
            if (state.activePointIndex >= state.curves[cIndex].pts.length) state.activePointIndex = Math.max(0, state.curves[cIndex].pts.length - 1);
            e.stopPropagation(); updateAll(true, true); return;
        }
        state.draggingData = { isBbox: false, curveIndex: cIndex, pointIndex: pIndex };
        state.activeCurveIndex = cIndex; state.activePointIndex = pIndex; 
        refreshUI(); e.stopPropagation(); updateAll();
    }
};

initRenderer(domElements, eventCallbacks);

// --- Markings: placing, selecting, dragging ---
function allGeometries(phys = getPhysScales()) {
    return state.curves.map(c => buildGeometry(c, phys));
}

// --- Nodes (crossings) ---
function addNodeMark(n, settings, index) {
    const curve = state.curves[n.a.ci];
    if (!curve.marks) curve.marks = [];
    const m = newMark(settings.type, n.a.u);
    m.node = nodeLink(n.b.ci, n.b.u, n);
    m.label = settings.label || '';
    m.indexStart = index;
    curve.marks.push(m);
    return { ci: n.a.ci, mi: curve.marks.length - 1 };
}

// Crossings that do not carry a marking yet
function unmarkedNodes(nodes) {
    const geos = allGeometries();
    const taken = [];
    state.curves.forEach((c, ci) => (c.marks || []).forEach(m => {
        if (!geos[ci] || isSeries(m)) return;
        if (m.node && !m.node.lost) taken.push({ x: m.node.x, y: m.node.y });
        else { const p = pointAt(geos[ci], m.u); taken.push({ x: p.x, y: p.y }); }
    }));
    return nodes.filter(n => !taken.some(t => Math.hypot(t.x - n.x, t.y - n.y) < 1));
}

function markAllNodes() {
    const st = getNodeToolSettings();
    const phys = getPhysScales();
    const todo = unmarkedNodes(findNodes(state.curves, allGeometries(phys), phys))
        .map(n => ({ n, t: pxToTikzObj(n.x, n.y) }))
        .sort((p, q) => (p.t.x - q.t.x) || (q.t.y - p.t.y)); // left to right, then top to bottom
    if (todo.length === 0) return;
    const used = st.label && hasIndexPlaceholder(st.label)
        ? state.curves.reduce((k, c) => k + (c.marks || []).filter(m => m.node && m.label === st.label).length, 0) : 0;
    todo.forEach(({ n }, k) => addNodeMark(n, st, st.start + used + k));
    state.activeMark = null;
    refreshUI(); updateAll(true, true);
}

function draggedMark() {
    const d = state.draggingData;
    if (!d || !d.isMark) return null;
    const c = state.curves[d.ci];
    return c && c.marks ? c.marks[d.mi] : null;
}

function selectMark(ci, mi) {
    state.activeMark = { ci, mi };
    state.activeCurveIndex = -1; // no thick curve highlight, so the marking stays visible
    state.activePointIndex = -1;
}

// Snap targets along curve ci besides points and nodes: the heights / x positions of markings on
// other curves (shown with a guide line), and grid lines when grid snapping is on
function lineSnapTargets(ci, skipMark) {
    const phys = getPhysScales();
    const geo = buildGeometry(state.curves[ci], phys);
    const res = { align: [], grid: [] };
    if (!geo) return res;
    state.curves.forEach((c, cj) => {
        if (cj === ci || !c.marks || c.marks.length === 0) return;
        const g = buildGeometry(c, phys);
        if (!g) return;
        c.marks.forEach(m => {
            if (m === skipMark) return;
            expandMark(g, m).forEach(u => {
                const p = pointAt(g, u), from = { x: p.x, y: p.y };
                ['x', 'y'].forEach(axis => levelCrossings(geo, axis, p[axis])
                    .forEach(v => res.align.push({ u: v, node: null, from, axis })));
            });
        });
    });
    const step = parseFloat(uiSnapStep.value);
    if (uiSnapEnabled.checked && step > 0) {
        let lo = { x: Infinity, y: Infinity }, hi = { x: -Infinity, y: -Infinity };
        geo.samples.forEach(p => {
            const t = pxToTikzObj(p.x, p.y);
            lo.x = Math.min(lo.x, t.x); lo.y = Math.min(lo.y, t.y); hi.x = Math.max(hi.x, t.x); hi.y = Math.max(hi.y, t.y);
        });
        ['x', 'y'].forEach(axis => {
            for (let k = Math.ceil(lo[axis] / step - 1e-9); k <= Math.floor(hi[axis] / step + 1e-9); k++) {
                const px = tikzToPxObj(k * step, k * step)[axis];
                levelCrossings(geo, axis, px).forEach(v => res.grid.push({ u: v, node: null }));
            }
        });
    }
    return res;
}

// Projects the mouse onto curve ci and snaps (hold Ctrl to disable), in this order of preference:
// control points and crossings, then markings on other curves, then grid lines
function projectMouse(ci, e, snaps, lineSnaps) {
    const vis = getVisualScales();
    const pt = unscalePt(getSVGCoords(e), vis);
    const geo = buildGeometry(state.curves[ci], getPhysScales());
    if (!geo) return null;
    let u = projectToCurve(geo, pt, vis).u, snap = null;
    if (!modKey(e)) {
        const sw = screenUnit(state.vbWidth), mouse = getSVGCoords(e), onCurve = scalePt(pointAt(geo, u), vis);
        const nearest = (list, ref, radius) => {
            let best = radius * sw, hit = null;
            (list || []).forEach(t => {
                const sp = scalePt(pointAt(geo, t.u), vis);
                const d = Math.hypot(sp.x - ref.x, sp.y - ref.y);
                if (d < best) { best = d; hit = t; }
            });
            return hit;
        };
        snap = nearest(snaps, mouse, 9)
            || (lineSnaps && (nearest(lineSnaps.align, onCurve, 7) || nearest(lineSnaps.grid, onCurve, 7)))
            || null;
        if (snap) u = snap.u;
    }
    state.snapGuide = snap && snap.from ? { from: snap.from, to: pointAt(geo, snap.u) } : null;
    return { u, geo, snap };
}

function startMarkDrag(ci, mi, handle, e) {
    const phys = getPhysScales();
    const snaps = snapTargets(state.curves, allGeometries(phys), ci, phys);
    const m = state.curves[ci].marks[mi];
    const data = { isMark: true, ci, mi, handle, snaps, lineSnaps: lineSnapTargets(ci, m), moved: false };
    if (handle === 'shift') {
        const pr = projectMouse(ci, e, null);
        data.s0 = arcAt(pr.geo, pr.u);
        data.su = arcAt(pr.geo, m.u);
        data.su2 = arcAt(pr.geo, m.u2);
    }
    state.draggingData = data;
}

function placeMark(ci, e) {
    const curve = state.curves[ci];
    if (!curve.marks) curve.marks = [];
    const phys = getPhysScales();
    const snaps = snapTargets(state.curves, allGeometries(phys), ci, phys);
    const lineSnaps = lineSnapTargets(ci, null);
    const pr = projectMouse(ci, e, snaps, lineSnaps);
    if (!pr) return;
    const m = newMark(state.currentMode, pr.u);
    if (pr.snap && pr.snap.node) m.node = { ...pr.snap.node }; // dropped on a crossing: becomes a node marking
    curve.marks.push(m);
    selectMark(ci, curve.marks.length - 1);
    state.draggingData = { isMark: true, ci, mi: curve.marks.length - 1, handle: 'u', snaps, lineSnaps, moved: false, created: true };
    refreshUI(); updateAll(true, false);
    if (m.type === 'label') {
        const inp = document.getElementById('ui-mark-label');
        if (inp) setTimeout(() => inp.focus(), 0);
    }
}

function dragMark(e) {
    const d = state.draggingData;
    const curve = state.curves[d.ci];
    const m = curve && curve.marks ? curve.marks[d.mi] : null;
    if (!m) return;
    d.moved = true;
    if (d.handle === 'shift') {
        const pr = projectMouse(d.ci, e, null);
        let delta = arcAt(pr.geo, pr.u) - d.s0;
        if (pr.geo.closed) { // shortest way around the loop
            const T = pr.geo.total;
            delta = ((delta % T) + T + T / 2) % T - T / 2;
        } else {
            delta = Math.max(-Math.min(d.su, d.su2), Math.min(pr.geo.total - Math.max(d.su, d.su2), delta));
        }
        m.u = uAtArc(pr.geo, d.su + delta);
        m.u2 = uAtArc(pr.geo, d.su2 + delta);
        return;
    }
    const pr = projectMouse(d.ci, e, d.snaps, d.lineSnaps);
    if (!pr) return;
    m[d.handle] = pr.u;
    if (d.handle === 'u' && !isSeries(m)) m.node = pr.snap && pr.snap.node ? { ...pr.snap.node } : null;
}

function dragLabel(e) {
    const d = state.draggingData;
    const curve = state.curves[d.ci];
    const m = curve && curve.marks ? curve.marks[d.mi] : null;
    if (!m) return;
    const phys = getPhysScales(), vis = getVisualScales();
    const geo = buildGeometry(curve, phys);
    if (!geo) return;
    const u = expandMark(geo, m)[d.inst] ?? m.u;
    const sp = scalePt(pointAt(geo, u), vis);
    const mouse = getSVGCoords(e);
    const dx = mouse.x - sp.x, dy = -(mouse.y - sp.y);
    let ang = Math.atan2(dy, dx) * 180 / Math.PI;
    if (!modKey(e)) ang = Math.round(ang / 15) * 15; // 15° steps, Ctrl for free angles
    m.labelAngle = ((ang % 360) + 360) % 360;
    // Distance: from the mark's centre to the label's centre, minus the usual gap
    const distPt = Math.hypot(dx, dy) / PX_PER_PT - LABEL_INNER_SEP_PT - 5;
    m.labelDist = Math.max(0, Math.round(distPt * 2) / 2);
}

// --- Fullscreen Grid ---
function refreshGrid() {
    if (!gridGroup) return;
    let scales = getVisualScales();
    gridGroup.innerHTML = '';
    
    let bounds = getVisibleBounds(); 

    let unscaledTL = unscalePt({ x: bounds.minX, y: bounds.minY }, scales);
    let unscaledBR = unscalePt({ x: bounds.maxX, y: bounds.maxY }, scales);

    let tikzTL = pxToTikzObj(unscaledTL.x, unscaledTL.y);
    let tikzBR = pxToTikzObj(unscaledBR.x, unscaledBR.y);

    let tMinX = Math.min(tikzTL.x, tikzBR.x) - 1; 
    let tMaxX = Math.max(tikzTL.x, tikzBR.x) + 1;
    let tMinY = Math.min(tikzTL.y, tikzBR.y) - 1;
    let tMaxY = Math.max(tikzTL.y, tikzBR.y) + 1;

    // Grid spacing chosen on screen pixels (zoom-aware): powers of two of a unit, but at least 1/2
    const screenPerSvg = Math.min(svg.clientWidth / state.vbWidth, svg.clientHeight / state.vbHeight) || 1;
    let testPx1 = scalePt(tikzToPxObj(0, 0), scales);
    let testPx2 = scalePt(tikzToPxObj(1, 1), scales);
    let pixelPerX = Math.abs(testPx2.x - testPx1.x) * screenPerSvg;
    let pixelPerY = Math.abs(testPx2.y - testPx1.y) * screenPerSvg;
    const pickStep = (ppu) => {
        let st = 1;
        if (!(ppu > 0)) return st;
        while (st * ppu < 25) st *= 2;
        while (st > 0.5 && st * ppu >= 50) st /= 2;
        return st;
    };
    let stepX = pickStep(pixelPerX), stepY = pickStep(pixelPerY);

    let pathStr = '';
    let axisStr = '';

    for (let k = Math.floor(tMinX / stepX); k <= Math.ceil(tMaxX / stepX); k++) {
        const x = k * stepX;
        let pxObj = scalePt(tikzToPxObj(x, 0), scales);
        let line = `M ${pxObj.x},${bounds.minY - 100} L ${pxObj.x},${bounds.maxY + 100} `;
        if (Math.abs(x) < 0.001) axisStr += line;
        else pathStr += line;
    }

    for (let k = Math.floor(tMinY / stepY); k <= Math.ceil(tMaxY / stepY); k++) {
        const y = k * stepY;
        let pxObj = scalePt(tikzToPxObj(0, y), scales);
        let line = `M ${bounds.minX - 100},${pxObj.y} L ${bounds.maxX + 100},${pxObj.y} `;
        if (Math.abs(y) < 0.001) axisStr += line;
        else pathStr += line;
    }

    if (pathStr) {
        let p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        p.setAttribute('d', pathStr);
        p.setAttribute('stroke', '#e4e4e4');
        p.setAttribute('stroke-width', '1');
        p.setAttribute('vector-effect', 'non-scaling-stroke');
        gridGroup.appendChild(p);
    }
    if (axisStr) {
        let p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        p.setAttribute('d', axisStr);
        p.setAttribute('stroke', '#a0a0a0');
        p.setAttribute('stroke-width', '2');
        p.setAttribute('vector-effect', 'non-scaling-stroke');
        gridGroup.appendChild(p);
    }
}

// --- Start-up settings (see defaults.js) ---
function applyDefaultSettings() {
    uiScale.value = DEFAULTS.scale; uiXScale.value = DEFAULTS.xscale; uiYScale.value = DEFAULTS.yscale;
    uiSnapEnabled.checked = DEFAULTS.snap; uiSnapStep.value = DEFAULTS.snapStep;
    const modeSelect = document.getElementById('ui-bbox-mode');
    if (modeSelect) modeSelect.value = DEFAULTS.bboxMode;
    const pad = document.getElementById('ui-bbox-pad');
    if (pad) pad.value = DEFAULTS.bboxPad;
    setMarkStyle(DEFAULTS.marks);
}

// --- Core Update / Redraw ---
function forceRedraw() {
    let scales = getVisualScales();
    // Bounding-box hatching: keep a constant on-screen density at every zoom level
    const sw = screenUnit(state.vbWidth), pattern = document.getElementById('diagonalHatch'), hatchLine = document.getElementById('hatchLine');
    if (pattern && hatchLine) {
        pattern.setAttribute('width', 10 * sw); pattern.setAttribute('height', 10 * sw);
        hatchLine.setAttribute('y2', 10 * sw); hatchLine.setAttribute('stroke-width', 1 * sw);
    }
    refreshGrid(); 
    renderBbox(state.bbox, scales, state.vbWidth, state.currentMode);
    renderCurves(state.curves, state.activeCurveIndex, scales, state.vbWidth, state.currentMode);
    renderPoints(state.curves, state.activeCurveIndex, state.activePointIndex, scales, state.vbWidth, state.currentMode);
    const phys = getPhysScales();
    const geos = state.curves.map(c => buildGeometry(c, phys));
    state.nodeCandidates = [];
    if (state.currentMode === 'node') {
        const all = findNodes(state.curves, geos, phys);
        state.nodeCandidates = unmarkedNodes(all);
        const info = document.getElementById('ui-node-count');
        if (info) info.textContent = `${all.length} found · ${all.length - state.nodeCandidates.length} marked`;
        const btn = document.getElementById('btn-mark-all-nodes');
        if (btn) btn.disabled = state.nodeCandidates.length === 0;
    }
    renderMarks({
        curves: state.curves, geos,
        activeMark: state.activeMark, vis: scales, phys, vbWidth: state.vbWidth,
        currentMode: state.currentMode, style: getMarkStyle(), nodeCandidates: state.nodeCandidates
    });
    renderSnapGuide(state.snapGuide, scales, state.vbWidth);
    renderAnnotations({ annotations: state.annotations, activeIndex: state.activeAnnotation, selected: state.currentMode === 'select' ? state.selectionAnn : [],
        vis: scales, phys, vbWidth: state.vbWidth, currentMode: state.currentMode, style: getMarkStyle() });
    renderSelection(state.curves, state.currentMode === 'select' ? state.selection : [], state.selectRect, scales, state.vbWidth);
}

// --- Dynamic View Refresh ---
function updateAll(updateCode = true, recordHistory = false) {
    state.selection = state.selection.filter(i => i < state.curves.length);
    state.selectionAnn = state.selectionAnn.filter(i => i < state.annotations.length);
    if (state.activeAnnotation >= state.annotations.length) state.activeAnnotation = -1;
    trackNodeMarks(state.curves, getPhysScales(), draggedMark());
    if (state.activeMark) updateUI(); // node status (lost / found) may have changed
    updateLiveBbox(); 
    forceRedraw();
    if(updateCode) updateLatexTextarea();
    if(recordHistory) saveState();
}

// --- Setup / Init ---
function init() {
    initLibrary({
        tabsContainer,
        getCurrentAppState: () => ({
            curves: state.curves, annotations: state.annotations, bbox: state.bbox,
            bboxMode: document.getElementById('ui-bbox-mode') ? document.getElementById('ui-bbox-mode').value : 'auto',
            scale: parseFloat(uiScale.value),
            xscale: parseFloat(uiXScale.value),
            yscale: parseFloat(uiYScale.value),
            dotSize: getMarkStyle().dotSize,
            tickLength: getMarkStyle().tickLength,
            labelSize: getMarkStyle().labelSize,
            latex: ioField.value,
            bboxPad: parseFloat(document.getElementById('ui-bbox-pad')?.value) || 0
        }),
        getHistory: () => ({ states: state.historyStates, index: state.historyIndex }),
        loadAppState: (newState, savedHistory) => {
            if (!newState) {
                clearState(); 
                ioField.value = "";
                applyDefaultSettings();
                refreshUI();             
                updateAll(false, true);  
                focusView();             
                return;
            }
            state.curves = JSON.parse(JSON.stringify(newState.curves));
            state.annotations = JSON.parse(JSON.stringify(newState.annotations || []));
            state.activeAnnotation = -1;
            state.selectionAnn = [];
            state.bbox = newState.bbox ? JSON.parse(JSON.stringify(newState.bbox)) : null;
            const modeSelect = document.getElementById('ui-bbox-mode');
            if (modeSelect) modeSelect.value = newState.bboxMode !== undefined ? newState.bboxMode : 'auto';
            uiScale.value = newState.scale !== undefined ? newState.scale : 1;
            uiXScale.value = newState.xscale !== undefined ? newState.xscale : 1;
            uiYScale.value = newState.yscale !== undefined ? newState.yscale : 1;
            setMarkStyle({ dotSize: newState.dotSize || DEFAULTS.marks.dotSize, tickLength: newState.tickLength || DEFAULTS.marks.tickLength, labelSize: newState.labelSize || DEFAULTS.marks.labelSize });
            state.activeMark = null;
            ioField.value = newState.latex !== undefined ? newState.latex : "";
            
            // A freshly opened tab starts with nothing selected, in every tool (selecting the last curve here
            // highlighted it even in the hand tool, and a click in the curve tool silently extended it)
            state.activeCurveIndex = -1;
            state.activePointIndex = -1;
            state.selection = [];
            
            // Returning to a tab brings back its own undo history
            const restored = !!(savedHistory && savedHistory.states.length);
            state.historyStates = restored ? savedHistory.states : [];
            state.historyIndex = restored ? savedHistory.index : -1;
            
            if (!newState.latex) updateLatexTextarea(); 
            refreshUI();
            updateAll(false, !restored); 
            if (state.curves.some(c => c.pts.length > 0)) focusView(); // an empty tab keeps the current view
        }
    });

    initUI(updateAll, focusView, refreshUI);

    function safeAddListener(id, event, callback) {
        const el = document.getElementById(id);
        if (el) el.addEventListener(event, callback);
    }

    safeAddListener('btn-lib-add', 'click', () => addNewTab(false));
    safeAddListener('btn-lib-import', 'click', () => { document.getElementById('file-upload').click(); });
    safeAddListener('btn-lib-export', 'click', exportLibrary);
    safeAddListener('btn-lib-clear', 'click', clearLibrary);
    safeAddListener('file-upload', 'change', importLibrary);

    // Replaces the current picture by the text in the code window. It can be undone like any other change.
    function importCode() {
        let userInput = ioField.value;
        if (getActiveTabIndex() === -1) addNewTab(true); 
        if (getActiveTabIndex() !== -1) {
            let data = parseTikzToData(userInput);
            state.curves = data.curves; state.bbox = data.bbox;
            state.annotations = data.annotations || []; state.activeAnnotation = -1; state.selectionAnn = [];
            uiScale.value = data.scale; uiXScale.value = data.xscale; uiYScale.value = data.yscale;
            setMarkStyle({ dotSize: data.dotSize, tickLength: data.tickLength, labelSize: data.labelSize });
            state.activeMark = null;
            setMode('pan'); 
            updateAll(true, true);
        }
        hideParseWarning();
        document.getElementById('modal-overlay').classList.remove('show');
    }

    const parseWarning = document.getElementById('parse-warning');
    function hideParseWarning() { parseWarning.style.display = 'none'; }
    function showParseWarning(message, canContinue) {
        document.getElementById('parse-warning-text').textContent = message;
        document.getElementById('btn-parse-anyway').style.display = canContinue ? '' : 'none';
        parseWarning.style.display = 'block';
    }

    safeAddListener('btn-import', 'click', () => {
        const data = parseTikzToData(ioField.value);
        if (!data.curves.some(c => c.pts.length > 0) && data.annotations.length === 0) {
            showParseWarning('No curves were found in this text, so the picture was left as it is.', false);
            return;
        }
        const problems = findUnsupported(ioField.value);
        if (problems.length > 0) {
            showParseWarning(`The editor cannot read these parts, and they would be lost: ${problems.join(', ')}. The rest would replace the current picture.`, true);
            return;
        }
        importCode();
    });
    safeAddListener('btn-parse-anyway', 'click', importCode);
    safeAddListener('btn-parse-cancel', 'click', hideParseWarning);
    safeAddListener('btn-close-code', 'click', hideParseWarning);
    safeAddListener('latex-io', 'input', hideParseWarning);

    safeAddListener('btn-open-code', 'click', async (e) => {
        e.preventDefault();
        saveCurrentTab(); 
        
        const library = getLibrary();
        if (library.length > 0) {
            try {
                const url = await generatePermalink(library, getActiveTabIndex());
                updateLatexTextarea(); 
                ioField.value = `% ${url}\n% Needs \\usepackage{tikz} and \\usetikzlibrary{hobby} in the preamble of your document.\n` + ioField.value;
            } catch (err) {
                console.error("Error generating the permalink:", err);
            }
        }
    });

    safeAddListener('btn-copy-code', 'click', () => {
        navigator.clipboard.writeText(ioField.value).then(() => {
            ioField.focus();
            ioField.select();
        });
    });
    
    safeAddListener('ui-bbox-mode', 'change', () => { updateAll(true, true); focusView(); });
    safeAddListener('ui-bbox-pad', 'input', () => { updateAll(true, false); });
    safeAddListener('ui-bbox-pad', 'change', () => { updateAll(true, true); focusView(); });

    safeAddListener('btn-clear', 'click', (e) => { e.preventDefault(); clearAll(); });
    
    safeAddListener('btn-deselect-curve', 'click', (e) => {
        e.preventDefault();
        state.activeCurveIndex = -1;
        state.activePointIndex = -1;
        refreshUI();
        updateAll(false, false);
    });
    
    safeAddListener('btn-undo', 'click', (e) => { e.preventDefault(); undo(() => { refreshUI(); updateAll(true, false); }); });
    safeAddListener('btn-redo', 'click', (e) => { e.preventDefault(); redo(() => { refreshUI(); updateAll(true, false); }); });
    safeAddListener('btn-mode-edit', 'click', (e) => { e.preventDefault(); setMode('edit'); });
    safeAddListener('btn-mode-pan', 'click', (e) => { e.preventDefault(); setMode('pan'); });
    safeAddListener('btn-mode-select', 'click', (e) => { e.preventDefault(); setMode('select'); });
    ANNOT_MODES.forEach(m => safeAddListener(`btn-mode-${m}`, 'click', (e) => { e.preventDefault(); setMode(m); }));
    setupAnnotationToolbar();
    // Document font size (a property of the user's paper, so it is remembered in this browser)
    const docFont = document.getElementById('ui-doc-font');
    if (docFont) {
        try { const v = localStorage.getItem('hobby-editor.documentFontPt'); if (v) docFont.value = v; } catch (e) {}
        setDocumentFontSize(parseFloat(docFont.value));
        docFont.addEventListener('change', () => {
            setDocumentFontSize(parseFloat(docFont.value));
            try { localStorage.setItem('hobby-editor.documentFontPt', docFont.value); } catch (e) {}
            updateAll(true, false);
        });
    }
    // Once MathJax has loaded, redraw the labels typeset like LaTeX (and refit the bounding box)
    window.addEventListener('mathjax-ready', () => updateAll(true, false));
    if (window.MathJax && typeof window.MathJax.tex2svg === 'function') setTimeout(() => updateAll(true, false), 0);
    safeAddListener('btn-sel-duplicate', 'click', (e) => { e.preventDefault(); duplicateSelection(); });
    safeAddListener('btn-sel-mirror-y', 'click', (e) => { e.preventDefault(); mirrorSelection('y'); });
    safeAddListener('btn-sel-mirror-x', 'click', (e) => { e.preventDefault(); mirrorSelection('x'); });
    safeAddListener('btn-sel-move', 'click', (e) => {
        e.preventDefault();
        moveSelection(parseFloat(document.getElementById('ui-sel-dx').value) || 0, parseFloat(document.getElementById('ui-sel-dy').value) || 0);
    });
    safeAddListener('btn-sel-delete', 'click', (e) => { e.preventDefault(); deleteSelection(); });
    safeAddListener('btn-sel-rotate', 'click', (e) => { e.preventDefault(); rotateSelection(); });
    safeAddListener('btn-sel-copy', 'click', (e) => { e.preventDefault(); copySelection(); });
    safeAddListener('btn-sel-paste', 'click', (e) => { e.preventDefault(); pasteClipboard(); });
    safeAddListener('btn-sel-clear', 'click', (e) => { e.preventDefault(); state.selection = []; state.selectionAnn = []; refreshUI(); updateAll(false, false); });
    // Toolbar buttons should not keep keyboard focus (Delete / arrow keys go to the selection)
    document.querySelectorAll('#select-toolbox button').forEach(b => b.addEventListener('click', () => b.blur()));
    MARK_MODES.forEach(m => safeAddListener(`btn-mode-${m}`, 'click', (e) => { e.preventDefault(); setMode(m); }));
    safeAddListener('btn-mark-all-nodes', 'click', (e) => { e.preventDefault(); markAllNodes(); });
    
    safeAddListener('btn-zoom-in', 'click', () => zoomView(1.2));
    safeAddListener('btn-zoom-out', 'click', () => zoomView(1/1.2));
    safeAddListener('btn-focus', 'click', focusView);

    safeAddListener('btn-copy-link', 'click', async (e) => {
        e.preventDefault();
        saveCurrentTab(); 
        
        const library = getLibrary();
        if (library.length === 0) {
            showMessage("The library is empty, so there is nothing to share.");
            return;
        }

        try {
            const url = await generatePermalink(library, getActiveTabIndex());
            
            if (navigator.clipboard && window.isSecureContext) {
                await navigator.clipboard.writeText(url);
            } else {
                const textArea = document.createElement("textarea");
                textArea.value = url;
                textArea.style.position = "absolute";
                textArea.style.left = "-999999px";
                document.body.appendChild(textArea);
                textArea.select();
                const successful = document.execCommand('copy');
                textArea.remove();
                if (!successful) throw new Error("Fallback: execCommand('copy') failed.");
            }
            
            const btnImg = document.querySelector('#btn-copy-link img');
            if (btnImg) {
                const oldSrc = btnImg.src;
                btnImg.src = 'data:image/svg+xml;utf8,<svg fill="%234CAF50" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M9 16.2L4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4L9 16.2z"/></svg>';
                setTimeout(() => { btnImg.src = oldSrc; }, 2000);
            }
            
        } catch (err) {
            console.error("Copy failed", err);
            let urlObj = new URL(window.location.href); 
            try { 
                const genUrl = await generatePermalink(library, getActiveTabIndex());
                window.location.hash = genUrl.split('#')[1];
            } catch(e) {}
            showMessage("The browser blocked copying, but the link is now in your address bar.");
        }
    });

    applyDefaultSettings();
    setMode(DEFAULTS.tool);
    refreshUI();
    focusView();

    setHistorySettings(
        () => ({ scale: uiScale.value, xscale: uiXScale.value, yscale: uiYScale.value, style: getMarkStyle() }),
        (s) => { uiScale.value = s.scale; uiXScale.value = s.xscale; uiYScale.value = s.yscale; setMarkStyle(s.style); }
    );

    loadFromPermalink().then(data => {
        if (data && data.l && data.l.length > 0) {
            startNewSlot(); // a shared link must not overwrite the work saved in this browser
            history.replaceState(null, null, ' ');
            replaceLibrary(data.l, data.i !== undefined ? data.i : 0);
            if (IS_COARSE) setMode('pan'); // a shared picture opens for viewing, so a stray tap cannot change it
        } else {
            const saved = startupAutosave();
            if (saved && saved.l.length > 0) replaceLibrary(saved.l, saved.i);
        }
        autosaveNow();
        setInterval(autosaveNow, AUTOSAVE_INTERVAL_MS);
    });

    initDialogs();
    document.querySelectorAll('[title]').forEach(el => { el.title = keyNames(el.title); });
    updateToolHint();
    // The second press of a double-click ends the curve. The dblclick event cannot be used for this, since the
    // point under the cursor is redrawn between the two presses. Capturing keeps the press from adding a point.
    if (svg) {
        svg.addEventListener('pointerdown', closeFloatingPanels, true);
        initTouch(svg, { snapshot: touchSnapshot, restore: touchRestore, pinch: pinchView, longPress: touchLongPress });
        let lastPress = { t: -Infinity, x: 0, y: 0 };
        svg.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            const now = performance.now(), reach = e.pointerType === 'touch' ? 24 : 6;
            const second = now - lastPress.t < 450 && Math.hypot(e.clientX - lastPress.x, e.clientY - lastPress.y) < reach;
            lastPress = second ? { t: -Infinity, x: 0, y: 0 } : { t: now, x: e.clientX, y: e.clientY };
            if (second && state.currentMode === 'edit' && now - lastPointAddedAt < 700) {
                e.stopPropagation();
                finishCurve();
            }
        }, true);
        svg.addEventListener('mousedown', (e) => e.preventDefault()); // keeps the focus in a field that is being edited
    }
    setupToolGroups();
    setupCompactLayout();
    safeAddListener('btn-toggle-snap', 'click', (e) => { e.preventDefault(); toggleSnap(); });
    uiSnapEnabled.addEventListener('change', () => document.getElementById('btn-toggle-snap').classList.toggle('active-mode', uiSnapEnabled.checked));
    const hintBox = document.getElementById('ui-show-hints');
    try { if (localStorage.getItem('hobby-editor.showHints') === '0') hintBox.checked = false; } catch (e) {}
    hintBox.addEventListener('change', () => {
        try { localStorage.setItem('hobby-editor.showHints', hintBox.checked ? '1' : '0'); } catch (e) {}
        updateToolHint();
    });
    updateToolHint();

    safeAddListener('btn-lib-recover', 'click', openRecoverDialog);
    safeAddListener('btn-recover-cancel', 'click', () => { document.getElementById('recover-modal-overlay').style.display = 'none'; });
    window.addEventListener('pagehide', autosaveNow);
    document.addEventListener('visibilitychange', () => { if (document.hidden) autosaveNow(); });
}

// --- Autosave ---
const AUTOSAVE_INTERVAL_MS = 1500;
let autosaveBaseline = null; // what is already stored; null until the start-up state is known
let autosaveFailed = false;

function autosaveNow() {
    if (state.draggingData) return;
    saveCurrentTab();
    const json = serializeLibrary(getLibrary(), getActiveTabIndex());
    if (autosaveBaseline === null) { autosaveBaseline = json; return; } // just opening something is not a change
    if (json === autosaveBaseline) return;
    autosaveFailed = !writeAutosave(json);
    if (!autosaveFailed) autosaveBaseline = json;
    const note = document.getElementById('autosave-warning');
    if (note) note.style.display = autosaveFailed ? 'block' : 'none';
}

function openRecoverDialog() {
    autosaveNow();
    const overlay = document.getElementById('recover-modal-overlay'), list = document.getElementById('recover-list');
    list.innerHTML = '';
    const slots = listAutosaves();
    if (slots.length === 0) list.textContent = 'There is no other autosaved library in this browser.';
    slots.forEach(slot => {
        const names = slot.l.map(t => t.name).slice(0, 4).join(', ') + (slot.l.length > 4 ? ', …' : '');
        const btn = document.createElement('button');
        btn.className = 'recover-item';
        btn.textContent = `${new Date(slot.t).toLocaleString()}: ${slot.l.length} picture${slot.l.length === 1 ? '' : 's'} (${names})`;
        btn.addEventListener('click', () => {
            startNewSlot(); // the library that is open now stays available in its own slot
            autosaveBaseline = '';
            replaceLibrary(slot.l, slot.i);
            overlay.style.display = 'none';
            autosaveNow();
        });
        list.appendChild(btn);
    });
    overlay.style.display = 'flex';
}

const TOOL_HINTS = {
    pan: 'Drag to move the view. Use the Curve tool to edit points.',
    edit: 'Click to add points, double-click or Enter to finish. Drag a point to move it. Alt-click a curve to add a point, or a point to remove it.',
    dot: 'Click a curve to add a dot, and drag it along the curve. Alt-click or Del removes it.',
    tick: 'Click a curve to add a tick, and drag it along the curve. Alt-click or Del removes it.',
    label: 'Click a curve to add a label, and drag it along the curve. Alt-click or Del removes it.',
    node: 'Click a pink circle to mark that crossing, or use Mark all at the top.',
    select: 'Drag a box around curves, or click one. Hold Ctrl to add or remove.',
    text: 'Click to place a text, then type LaTeX at the top. Esc deselects.',
    brace: 'Drag from one end to the other. The brace points to the left of the drag.',
    atlas: 'Click to place a key of line widths, then edit its rows at the top.'
};

const TOUCH_HINTS = {
    pan: 'Drag to move the view. Pinch with two fingers to zoom.',
    edit: 'Tap to add points, then Done. Drag a point to move it. Long-press a curve to add a point.',
    dot: 'Tap a curve to add a dot, and drag it along the curve.',
    tick: 'Tap a curve to add a tick, and drag it along the curve.',
    label: 'Tap a curve to add a label, and drag it along the curve.',
    node: 'Tap a pink circle to mark that crossing, or use Mark all.',
    select: 'Drag a box around curves, or tap them to add or remove.',
    text: 'Tap to place a text, then type LaTeX in the panel.',
    brace: 'Drag from one end to the other. The brace points to the left of the drag.',
    atlas: 'Tap to place a key of line widths, then edit its rows in the panel.'
};

function updateToolHint() {
    const hint = document.getElementById('tool-hint'), on = document.getElementById('ui-show-hints');
    if (hint) hint.textContent = on && on.checked ? (IS_COARSE ? (TOUCH_HINTS[state.currentMode] || '') : keyNames(TOOL_HINTS[state.currentMode] || '')) : '';
}

// A curve with a single point is not a curve, so one left behind while drawing is removed
function dropStrayCurve() {
    const curve = state.curves[state.activeCurveIndex];
    if (state.currentMode !== 'edit' || !curve || curve.pts.length >= 2) return false;
    deleteCurves(state.curves, [state.activeCurveIndex]);
    state.activeCurveIndex = -1;
    state.activePointIndex = -1;
    return true;
}

// Ends the curve being drawn
let lastPointAddedAt = -Infinity;
function finishCurve() {
    if (state.currentMode !== 'edit' || !state.curves[state.activeCurveIndex]) return;
    const stray = dropStrayCurve();
    state.activeCurveIndex = -1;
    state.activePointIndex = -1;
    refreshUI();
    updateAll(stray, stray);
}

// --- Touch ---
const touchSnapshot = () => ({ curves: JSON.stringify(state.curves), annotations: JSON.stringify(state.annotations), historyIndex: state.historyIndex });

// Takes back what a first finger started, when it turned out to be the start of a pinch
function touchRestore(snap) {
    state.draggingData = null; state.selectRect = null; state.isPanning = false; state.snapGuide = null;
    state.curves = JSON.parse(snap.curves);
    state.annotations = JSON.parse(snap.annotations);
    if (state.historyIndex > snap.historyIndex) { state.historyIndex = snap.historyIndex; state.historyStates.length = snap.historyIndex + 1; }
    if (state.activeCurveIndex >= state.curves.length) { state.activeCurveIndex = -1; state.activePointIndex = -1; }
    if (state.activeAnnotation >= state.annotations.length) state.activeAnnotation = -1;
    refreshUI();
    updateAll(true, false);
}

function screenToPicture(x, y) { return getSVGCoords({ clientX: x, clientY: y }); }

let pinchRedraw = 0;
function pinchView(from, to) {
    const anchor = screenToPicture(from.x, from.y);
    const zoom = Math.min(Math.max(to.dist / from.dist, 0.5), 2);
    const width = state.vbWidth / zoom;
    if (width >= 20 && width <= 40000) {
        state.vbX = anchor.x - (anchor.x - state.vbX) / zoom;
        state.vbY = anchor.y - (anchor.y - state.vbY) / zoom;
        state.vbWidth = width;
        state.vbHeight /= zoom;
        svg.setAttribute('viewBox', `${state.vbX} ${state.vbY} ${state.vbWidth} ${state.vbHeight}`);
    }
    const moved = screenToPicture(to.x, to.y); // keeps the picture under the fingers
    state.vbX += anchor.x - moved.x;
    state.vbY += anchor.y - moved.y;
    svg.setAttribute('viewBox', `${state.vbX} ${state.vbY} ${state.vbWidth} ${state.vbHeight}`);
    if (!pinchRedraw) pinchRedraw = requestAnimationFrame(() => { pinchRedraw = 0; forceRedraw(); });
}

// A long press on a curve in the Curve tool inserts a point, like Alt-click
function touchLongPress(x, y, press) {
    if (state.currentMode !== 'edit' || state.draggingData) return;
    const under = document.elementFromPoint(x, y);
    if (!under || !under.classList.contains('curve-hit')) return;
    press(under, true);
    if (navigator.vibrate) navigator.vibrate(20);
}

// --- Compact layout ---
function closeFloatingPanels() {
    const popup = document.getElementById('tool-popup');
    if (popup) { popup.classList.remove('show'); popup.dataset.group = ''; }
    document.getElementById('left-sidebar-area')?.classList.remove('open');
}

function syncToolGroups() {
    const member = (group, mode) => (group === 'marks' ? MARK_MODES.includes(mode) : group === 'annotate' ? ANNOT_MODES.includes(mode) : false);
    document.querySelectorAll('.group-button a').forEach(btn => {
        const group = btn.dataset.group;
        const active = member(group, state.currentMode);
        btn.classList.toggle('active-mode', active);
        const source = active ? document.querySelector(`#btn-mode-${state.currentMode} img`) : null;
        const img = btn.querySelector('img'), icon = source ? source.getAttribute('src') : btn.dataset.icon;
        if (img && icon) img.src = icon;
    });
}

// On a narrow screen related tools share one button, which opens a small row above the toolbar
function setupToolGroups() {
    const popup = document.getElementById('tool-popup');
    if (!popup) return;
    document.querySelectorAll('.group-button a').forEach(btn => {
        btn.dataset.icon = btn.querySelector('img') ? btn.querySelector('img').getAttribute('src') : '';
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            const group = btn.dataset.group;
            if (popup.dataset.group === group) { closeFloatingPanels(); return; }
            popup.innerHTML = '';
            document.querySelectorAll(`#toolbox li[data-group="${group}"] a`).forEach(original => {
                const copy = original.cloneNode(true);
                copy.removeAttribute('id');
                copy.title = original.parentElement.title || '';
                copy.addEventListener('click', (ev) => { ev.preventDefault(); closeFloatingPanels(); original.click(); });
                popup.appendChild(copy);
            });
            popup.dataset.group = group;
            popup.classList.add('show');
        });
    });
    syncToolGroups();
}

function setupCompactLayout() {
    const area = document.getElementById('left-sidebar-area');
    document.getElementById('btn-library')?.addEventListener('click', (e) => { e.preventDefault(); area.classList.toggle('open'); });
    document.getElementById('tabs-container')?.addEventListener('click', (e) => {
        if (e.target.closest('.sidebar-tab-item') && !e.target.closest('.tab-action-btn')) area.classList.remove('open');
    });
    const vv = window.visualViewport;
    if (vv) { // keeps the panels above the on-screen keyboard
        const place = () => document.documentElement.style.setProperty('--keyboard', `${Math.max(0, window.innerHeight - vv.height - vv.offsetTop)}px`);
        vv.addEventListener('resize', place);
        vv.addEventListener('scroll', place);
    }
    document.getElementById('btn-finish-curve')?.addEventListener('click', (e) => { e.preventDefault(); finishCurve(); });
}

const anyDialogOpen = () => document.getElementById('modal-overlay').classList.contains('show')
    || ['merge-modal-overlay', 'recover-modal-overlay', 'app-dialog-overlay'].some(id => document.getElementById(id).style.display === 'flex');

const TOOL_KEYS = { h: 'pan', c: 'edit', d: 'dot', k: 'tick', l: 'label', n: 'node', s: 'select', t: 'text', b: 'brace', a: 'atlas' };

function toggleSnap() {
    uiSnapEnabled.checked = !uiSnapEnabled.checked;
    uiSnapEnabled.dispatchEvent(new Event('change'));
}

function setMode(mode, keepSelection = false) {
    const strayGone = dropStrayCurve();
    state.currentMode = mode;
    if (mode !== 'select' && !keepSelection) { state.selection = []; state.selectionAnn = []; }
    const textGone = dropEmptyText();
    if (strayGone || textGone) updateAll(true, true);
    if (!ANNOT_MODES.includes(mode)) state.activeAnnotation = -1;
    Object.entries(btnModeAnnots).forEach(([k, b]) => { if (b) b.classList.toggle('active-mode', mode === k); });
    if (ANNOT_MODES.includes(mode)) { state.activeCurveIndex = -1; state.activePointIndex = -1; state.activeMark = null; }
    if (mode === 'select') { state.activeCurveIndex = -1; state.activePointIndex = -1; state.activeMark = null; }
    if(btnModeSelect) btnModeSelect.classList.toggle('active-mode', mode === 'select');
    if(btnModeEdit) btnModeEdit.classList.toggle('active-mode', mode === 'edit');
    if(btnModePan) btnModePan.classList.toggle('active-mode', mode === 'pan');
    Object.entries(btnModeMarks).forEach(([k, b]) => { if (b) b.classList.toggle('active-mode', mode === k); });
    if(svg) svg.style.cursor = mode === 'pan' ? 'grab' : 'crosshair';
    updateToolHint();
    syncToolGroups();
    
    if (!MARK_MODES.includes(mode) && state.activeMark) state.activeMark = null;
    if (mode === 'node') { state.activeCurveIndex = -1; state.activePointIndex = -1; }
    refreshUI();
    
    if (mode === 'pan') {
        state.activeCurveIndex = -1;
        state.activePointIndex = -1;
        refreshUI();
        updateAll(false, false);
    } else {
        forceRedraw();
    }
}

function zoomView(factor) {
    let cx = state.vbX + state.vbWidth / 2, cy = state.vbY + state.vbHeight / 2;
    state.vbWidth /= factor; state.vbHeight /= factor;
    state.vbX = cx - state.vbWidth / 2; state.vbY = cy - state.vbHeight / 2;
    svg.setAttribute('viewBox', `${state.vbX} ${state.vbY} ${state.vbWidth} ${state.vbHeight}`); 
    forceRedraw();
}

function focusView() {
    let scales = getVisualScales(), minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, hasPoints = false;
    if (state.bbox) {
        let sp1 = scalePt(state.bbox.p1, scales), sp2 = scalePt(state.bbox.p2, scales);
        minX = Math.min(sp1.x, sp2.x); maxX = Math.max(sp1.x, sp2.x); minY = Math.min(sp1.y, sp2.y); maxY = Math.max(sp1.y, sp2.y); hasPoints = true;
    } else {
        state.curves.forEach(c => c.pts.forEach(p => {
            let sp = scalePt(p, scales);
            if (sp.x < minX) minX = sp.x; if (sp.x > maxX) maxX = sp.x; if (sp.y < minY) minY = sp.y; if (sp.y > maxY) maxY = sp.y; hasPoints = true;
        }));
    }
    if (hasPoints) {
        let w = Math.max(maxX - minX, 1), h = Math.max(maxY - minY, 1), cx = minX + w/2, cy = minY + h/2;
        state.vbWidth = w * 1.2; state.vbHeight = h * 1.2;
        if (state.vbWidth / state.vbHeight > 850/500) state.vbHeight = state.vbWidth * (500/850); else state.vbWidth = state.vbHeight * (850/500);
        state.vbX = cx - state.vbWidth / 2; state.vbY = cy - state.vbHeight / 2;
    } else {
        // Empty canvas: show the default drawing region (origin near the lower left)
        const v = DEFAULTS.view;
        const a = scalePt(tikzToPxObj(v.minX, v.minY), scales), b = scalePt(tikzToPxObj(v.maxX, v.maxY), scales);
        const w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
        state.vbWidth = w; state.vbHeight = h;
        if (state.vbWidth / state.vbHeight > 850/500) state.vbHeight = state.vbWidth * (500/850); else state.vbWidth = state.vbHeight * (850/500);
        state.vbX = (a.x + b.x) / 2 - state.vbWidth / 2; state.vbY = (a.y + b.y) / 2 - state.vbHeight / 2;
    }
    svg.setAttribute('viewBox', `${state.vbX} ${state.vbY} ${state.vbWidth} ${state.vbHeight}`);
    forceRedraw();
}

function clearAll() {
    state.activeMark = null;
    state.annotations = []; state.activeAnnotation = -1; state.selectionAnn = [];
    state.curves = [];
    state.bbox = null;
    state.activeCurveIndex = -1;
    state.activePointIndex = -1;
    uiScale.value = DEFAULTS.scale; uiXScale.value = DEFAULTS.xscale; uiYScale.value = DEFAULTS.yscale;
    saveState();
    refreshUI(); updateAll(true, true); focusView();
}

window.addEventListener('resize', () => {
    forceRedraw();
});

window.addEventListener('keydown', e => {
    const keyDown = e.key.toLowerCase();
    if (modKey(e) && keyDown === 'z' && !e.shiftKey) { e.preventDefault(); undo(() => { refreshUI(); updateAll(true, false); }); }
    if (modKey(e) && (keyDown === 'y' || (keyDown === 'z' && e.shiftKey))) { e.preventDefault(); redo(() => { refreshUI(); updateAll(true, false); }); }
    
    const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement && document.activeElement.tagName);
    const key = keyDown;
    if (!typing && !modKey(e) && !e.altKey && !anyDialogOpen()) {
        if (e.key === 'Enter') { e.preventDefault(); finishCurve(); return; }
        if (TOOL_KEYS[key]) { e.preventDefault(); setMode(TOOL_KEYS[key]); return; }
        if (key === 'g') { e.preventDefault(); toggleSnap(); return; }
        if (key === 'f') { e.preventDefault(); focusView(); return; }
    }
    if (!typing && modKey(e) && key === 'v' && hasClipboard()) { e.preventDefault(); pasteClipboard(); return; }
    if (!typing && state.currentMode === 'select') {
        if (modKey(e) && key === 'a') { e.preventDefault(); selectAll(); return; }
        if (modKey(e) && key === 'c') { e.preventDefault(); copySelection(); return; }
        if (modKey(e) && key === 'd') { e.preventDefault(); duplicateSelection(); return; }
        if ((e.key === 'Delete' || e.key === 'Backspace') && selCount()) { e.preventDefault(); deleteSelection(); return; }
        const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
        if (arrows[e.key] && selCount()) {
            e.preventDefault();
            const st = gridStep();
            moveSelection(arrows[e.key][0] * st, arrows[e.key][1] * st);
            return;
        }
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && state.activeAnnotation >= 0 && !typing) { e.preventDefault(); deleteActiveAnnotation(); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && state.activeMark && !typing) {
        e.preventDefault();
        const { ci, mi } = state.activeMark;
        state.curves[ci].marks.splice(mi, 1);
        state.activeMark = null;
        refreshUI(); updateAll(true, true);
        return;
    }
    if (e.key === 'Escape') {
        e.preventDefault();
        if (typing) document.activeElement.blur();
        const textGone = dropEmptyText(), strayGone = dropStrayCurve(), dropped = textGone || strayGone;
        state.activeMark = null;
        state.activeCurveIndex = -1;
        state.activePointIndex = -1;
        state.selection = [];
        state.selectionAnn = [];
        state.activeAnnotation = -1;
        refreshUI();
        updateAll(dropped, dropped);
    }
});

if(svg) {
    svg.addEventListener('wheel', (e) => {
        e.preventDefault(); const zoomFactor = 1.1, pt = getSVGCoords(e);
        if (e.deltaY < 0) { state.vbWidth /= zoomFactor; state.vbHeight /= zoomFactor; state.vbX = pt.x - (pt.x - state.vbX) / zoomFactor; state.vbY = pt.y - (pt.y - state.vbY) / zoomFactor; }
        else { state.vbWidth *= zoomFactor; state.vbHeight *= zoomFactor; state.vbX = pt.x - (pt.x - state.vbX) * zoomFactor; state.vbY = pt.y - (pt.y - state.vbY) * zoomFactor; }
        svg.setAttribute('viewBox', `${state.vbX} ${state.vbY} ${state.vbWidth} ${state.vbHeight}`); 
        forceRedraw();
    });

    svg.addEventListener('pointerdown', (e) => {
        if (e.button === 2 || e.button === 1 || e.shiftKey || state.currentMode === 'pan') { 
            state.isPanning = true; state.startPanX = e.clientX; state.startPanY = e.clientY; svg.style.cursor = 'grabbing'; return; 
        }

        if (ANNOT_MODES.includes(state.currentMode)) {
            // Commit a toolbar field that is being edited first, so its undo step does not contain the new object
            if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
            // A picture rarely has two atlases, so here a click on the empty canvas only deselects
            if (state.currentMode === 'atlas' && state.activeAnnotation >= 0) { state.activeAnnotation = -1; refreshUI(); updateAll(false, false); return; }
            dropEmptyText();
            if (getActiveTabIndex() === -1) addNewTab(true);
            const p = snapPt(unscalePt(getSVGCoords(e), getVisualScales()), uiSnapEnabled.checked && !modKey(e), parseFloat(uiSnapStep.value));
            if (state.currentMode === 'atlas') {
                state.annotations.push(newAtlas(p.x, p.y, atlasRowsFromCurves()));
                selectAnnotation(state.annotations.length - 1);
                refreshUI(); updateAll(true, true);
            } else if (state.currentMode === 'text') {
                const prev = newestAnnotation('text'), text = newText(p.x, p.y, prev ? prev.text : undefined);
                if (prev) text.labelSize = prev.labelSize;
                state.annotations.push(text);
                selectAnnotation(state.annotations.length - 1);
                refreshUI(); updateAll(true, true);
                const inp = document.getElementById('ui-annot-text');
                if (inp) setTimeout(() => { inp.focus(); inp.select(); }, 0);
            } else {
                const prev = newestAnnotation('brace'), brace = newBrace(p.x, p.y, p.x, p.y);
                if (prev) { brace.label = prev.label; brace.labelSize = prev.labelSize; brace.amplitude = prev.amplitude; }
                state.annotations.push(brace);
                selectAnnotation(state.annotations.length - 1);
                state.draggingData = { isAnnot: true, index: state.annotations.length - 1, part: 'p1', start: p, snapshot: JSON.stringify(state.annotations[state.annotations.length - 1]), moved: false, created: true };
                refreshUI(); updateAll(false, false);
            }
            return;
        }

        if (state.currentMode === 'select') {
            const p = unscalePt(getSVGCoords(e), getVisualScales());
            state.selectRect = { x0: p.x, y0: p.y, x1: p.x, y1: p.y, additive: modKey(e) };
            return;
        }

        if (MARK_MODES.includes(state.currentMode)) {
            // Click on empty canvas in a marking tool: just deselect
            if (state.activeMark) { state.activeMark = null; refreshUI(); updateAll(false, false); }
            return;
        }

        if (getActiveTabIndex() === -1) { 
            addNewTab(true); 
        }

        const pt = getSVGCoords(e); let scales = getVisualScales(), unscaled = unscalePt(pt, scales);
        let finalPt = snapPt(unscaled, uiSnapEnabled.checked && !modKey(e), parseFloat(uiSnapStep.value));
        
        if (state.curves.length === 0 || state.activeCurveIndex === -1) {
            state.curves.push({ pts: [], isQuick: false, isClosed: false, lineWidth: DEFAULTS.lineWidth, marks: [] });
            state.activeCurveIndex = state.curves.length - 1; 
        }
        
        const cur = state.curves[state.activeCurveIndex], last = cur.pts[cur.pts.length - 1];
        if (last && Math.hypot(last.x - finalPt.x, last.y - finalPt.y) < 0.5) {
            // Same spot as the last point (e.g. a second click that snapped to it): a doubled point
            // would break the curve in LaTeX, so just select the existing point
            state.activePointIndex = cur.pts.length - 1;
            refreshUI(); updateAll(false, false); return;
        }
        lastPointAddedAt = performance.now();
        cur.pts.push({ x: finalPt.x, y: finalPt.y, outAngle: null, inAngle: null, syncAngles: false, connected: false, split: false });
        state.activePointIndex = cur.pts.length - 1;
        refreshUI(); updateAll(true, true);
    });
}

window.addEventListener('pointermove', (e) => {
    if (state.isPanning) {
        let dx = e.clientX - state.startPanX, dy = e.clientY - state.startPanY;
        let ratioX = state.vbWidth / svg.clientWidth, ratioY = state.vbHeight / svg.clientHeight;
        state.vbX -= dx * ratioX; state.vbY -= dy * ratioY;
        svg.setAttribute('viewBox', `${state.vbX} ${state.vbY} ${state.vbWidth} ${state.vbHeight}`);
        refreshGrid(); 
        state.startPanX = e.clientX; state.startPanY = e.clientY; return;
    }
    if (state.selectRect) {
        const p = unscalePt(getSVGCoords(e), getVisualScales());
        state.selectRect.x1 = p.x; state.selectRect.y1 = p.y;
        forceRedraw(); return;
    }
    if (state.draggingData && state.draggingData.isSelectionMove) {
        const d = state.draggingData, p = unscalePt(getSVGCoords(e), getVisualScales());
        let dx = (p.x - d.start.x) / SCALE, dy = -(p.y - d.start.y) / SCALE;
        if (uiSnapEnabled.checked && !modKey(e)) { const st = gridStep(); dx = Math.round(dx / st) * st; dy = Math.round(dy / st) * st; }
        state.curves = JSON.parse(d.snapshot);
        state.annotations = JSON.parse(d.snapshotAnn);
        moveCurves(state.curves, state.selection, dx, dy);
        moveAnnotations(state.annotations, state.selectionAnn, dx, dy);
        d.moved = dx !== 0 || dy !== 0;
        updateAll(true, false); return;
    }
    if (state.draggingData && state.draggingData.isAnnot) {
        const d = state.draggingData, a = state.annotations[d.index];
        if (!a) return;
        const snap = uiSnapEnabled.checked && !modKey(e), step = parseFloat(uiSnapStep.value);
        const raw = unscalePt(getSVGCoords(e), getVisualScales()), p = snapPt(raw, snap, step);
        d.moved = true;
        if (d.part === 'p0') { a.x0 = p.x; a.y0 = p.y; }
        else if (d.part === 'p1') { a.x1 = p.x; a.y1 = p.y; }
        else {
            const o = JSON.parse(d.snapshot);
            if (a.type === 'text') { a.x = p.x; a.y = p.y; }
            else if (a.type === 'atlas') {
                const q = snapPt({ x: o.x + raw.x - d.start.x, y: o.y + raw.y - d.start.y }, snap, step);
                a.x = q.x; a.y = q.y;
            }
            else { // move the brace so that its first end stays on the grid
                const q = snapPt({ x: o.x0 + raw.x - d.start.x, y: o.y0 + raw.y - d.start.y }, snap, step), dx = q.x - o.x0, dy = q.y - o.y0;
                a.x0 = o.x0 + dx; a.y0 = o.y0 + dy; a.x1 = o.x1 + dx; a.y1 = o.y1 + dy;
            }
        }
        updateAll(true, false); return;
    }
    if (state.draggingData !== null) {
        const pt = getSVGCoords(e); let scales = getVisualScales(), unscaled = unscalePt(pt, scales);
        let finalPt = snapPt(unscaled, uiSnapEnabled.checked && !modKey(e), parseFloat(uiSnapStep.value)); 
 
        if (state.draggingData.isMark) { dragMark(e); refreshUI(); updateAll(true, false); return; }
        if (state.draggingData.isLabel) { dragLabel(e); refreshUI(); updateAll(true, false); return; }
        if (state.draggingData.isBbox) { 
            if (state.draggingData.pointIndex === 0) state.bbox.p1 = finalPt; 
            else state.bbox.p2 = finalPt; 
        } 
        else {
            state.curves[state.draggingData.curveIndex].pts[state.draggingData.pointIndex].x = finalPt.x;
            state.curves[state.draggingData.curveIndex].pts[state.draggingData.pointIndex].y = finalPt.y;
        }
        refreshUI(); 
        updateAll(true, false); 
    }
});

function endPointerAction() {
    state.isPanning = false; state.snapGuide = null;
    if (state.selectRect) {
        const r = state.selectRect, sw = screenUnit(state.vbWidth);
        state.selectRect = null;
        if (Math.abs(r.x1 - r.x0) < 3 * sw && Math.abs(r.y1 - r.y0) < 3 * sw) {
            if (!r.additive) { state.selection = []; state.selectionAnn = []; } // click on empty canvas
        } else {
            const hit = curvesInBox(r), hitAnn = annotationsInBox(r);
            state.selection = r.additive ? [...new Set([...state.selection, ...hit])] : hit;
            state.selectionAnn = r.additive ? [...new Set([...state.selectionAnn, ...hitAnn])] : hitAnn;
        }
        refreshUI(); updateAll(false, false);
    }
    if (state.draggingData && state.draggingData.isAnnot) {
        const d = state.draggingData, a = state.annotations[d.index];
        state.draggingData = null;
        // A brace needs two different ends; a click without dragging leaves nothing behind
        if (a && a.type === 'brace' && Math.hypot(a.x1 - a.x0, a.y1 - a.y0) < 1) { state.annotations.splice(d.index, 1); state.activeAnnotation = -1; refreshUI(); }
        updateAll(true, d.moved);
    } else if (state.draggingData && state.draggingData.isSelectionMove) {
        const { moved, clicked, clickedAnn, touchRemove } = state.draggingData;
        state.draggingData = null;
        if (!moved && touchRemove !== undefined) { // a tap adds an object to the selection or removes it
            if (touchRemove) {
                state.selection = state.selection.filter(i => i !== clicked);
                state.selectionAnn = state.selectionAnn.filter(i => i !== clickedAnn);
            }
            refreshUI();
        } else if (!moved) { // a plain click selects just that object
            state.selection = clicked !== undefined ? [clicked] : [];
            state.selectionAnn = clickedAnn !== undefined ? [clickedAnn] : [];
            refreshUI();
        }
        updateAll(true, moved);
    } else if (state.draggingData !== null) { state.draggingData = null; updateAll(true, false); saveState(); }
    if(svg) svg.style.cursor = state.currentMode === 'pan' ? 'grab' : 'crosshair'; 
}
window.addEventListener('pointerup', endPointerAction);
window.addEventListener('pointercancel', endPointerAction);

init();

window.addEventListener('beforeunload', (e) => {
    autosaveNow();
    if (!autosaveFailed && autosaveBaseline !== null) return; // everything is stored, so nothing can be lost

    let hasData = state.curves.length > 0;
    
    if (!hasData) {
        const currentLibrary = getLibrary();
        for (let i = 0; i < currentLibrary.length; i++) {
            if (currentLibrary[i].curves && currentLibrary[i].curves.length > 0) {
                hasData = true;
                break;
            }
        }
    }

    if (hasData) {
        e.preventDefault();
        e.returnValue = '';
    }
});
