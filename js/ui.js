import { state } from './state.js';
import { generateTikzString } from './tikz-parser.js';
import { pxToTikzObj } from './geometry.js';
import { buildGeometry, arcAt, uAtArc, withMarksKept, hasIndexPlaceholder, DEFAULT_MARK_STYLE, LABEL_SIZES } from './marks.js';

// --- Export DOM Elements ---
export const ioField = document.getElementById('latex-io');
export const uiOutAngle = document.getElementById('ui-out-angle');
export const uiInAngle = document.getElementById('ui-in-angle');
export const uiPointLabel = document.getElementById('ui-point-label');
export const uiLineWidth = document.getElementById('ui-line-width');
export const uiScale = document.getElementById('ui-scale');

export const btnIsQuick = document.getElementById('btn-is-quick');
export const btnIsClosed = document.getElementById('btn-is-closed');
export const btnSyncAngles = document.getElementById('btn-sync-angles');
export const btnSplitCurve = document.getElementById('btn-split-curve');
export const btnConnected = document.getElementById('btn-connected');
export const btnDeletePoint = document.getElementById('btn-delete-point');
export const uiXScale = document.getElementById('ui-xscale');
export const uiYScale = document.getElementById('ui-yscale');
export const uiApplyScale = document.getElementById('ui-apply-scale');
export const uiSnapEnabled = document.getElementById('ui-snap-enabled');
export const uiSnapStep = document.getElementById('ui-snap-step');

export const uiPointCoordsDisplay = document.getElementById('point-coordinates-display');
export const uiPointCoords = document.getElementById('ui-point-coords');

// Marking controls
const uiDotSize = document.getElementById('ui-dot-size');
const uiTickLength = document.getElementById('ui-tick-length');
const uiMarkSize = document.getElementById('ui-mark-size');
const uiMarkCount = document.getElementById('ui-mark-count');
const uiMarkLabel = document.getElementById('ui-mark-label');
const uiMarkLabelAngle = document.getElementById('ui-mark-label-angle');
const uiMarkLabelDist = document.getElementById('ui-mark-label-dist');
const uiMarkIndexStart = document.getElementById('ui-mark-index-start');
const uiMarkLabelSize = document.getElementById('ui-mark-label-size');
const uiMarkLabelOpts = document.getElementById('ui-mark-label-opts');
const uiLabelSize = document.getElementById('ui-label-size');
const uiMarkTitle = document.getElementById('ui-mark-title');

// Node tool settings (not part of the drawing)
const nodeTool = { type: 'dot', label: '', start: 1 };
const btnNodeAs = { dot: document.getElementById('btn-node-as-dot'), label: document.getElementById('btn-node-as-label') };
const uiNodeLabel = document.getElementById('ui-node-label');
const uiNodeStart = document.getElementById('ui-node-start');

export function getNodeToolSettings() {
    return { ...nodeTool };
}
const btnMarkType = {
    dot: document.getElementById('btn-mark-type-dot'),
    tick: document.getElementById('btn-mark-type-tick'),
    label: document.getElementById('btn-mark-type-label')
};
const btnDeleteMark = document.getElementById('btn-delete-mark');
const btnDeselectMark = document.getElementById('btn-deselect-mark');

let updateAll = null;
let focusView = null;
let refreshUI = null;

export function initUI(updateAllCallback, focusViewCallback, refreshUICallback) {
    updateAll = updateAllCallback;
    focusView = focusViewCallback;
    refreshUI = refreshUICallback || updateUI;
    setupEventListeners();
    setupMarkListeners();
}

// Scale factors as TikZ applies them (independent of the "visual scaling" checkbox)
export function getPhysScales() {
    let s = parseFloat(uiScale.value); if (isNaN(s) || s === 0) s = 1;
    let xs = parseFloat(uiXScale.value); if (isNaN(xs) || xs === 0) xs = 1;
    let ys = parseFloat(uiYScale.value); if (isNaN(ys) || ys === 0) ys = 1;
    return { sx: s * xs, sy: s * ys };
}

export function getMarkStyle() {
    const d = parseFloat(uiDotSize && uiDotSize.value), t = parseFloat(uiTickLength && uiTickLength.value);
    const ls = uiLabelSize && LABEL_SIZES[uiLabelSize.value] ? uiLabelSize.value : DEFAULT_MARK_STYLE.labelSize;
    return {
        dotSize: d > 0 ? d : DEFAULT_MARK_STYLE.dotSize,
        tickLength: t > 0 ? t : DEFAULT_MARK_STYLE.tickLength,
        labelSize: ls
    };
}

export function setMarkStyle(style) {
    if (uiDotSize) uiDotSize.value = style && style.dotSize ? style.dotSize : DEFAULT_MARK_STYLE.dotSize;
    if (uiTickLength) uiTickLength.value = style && style.tickLength ? style.tickLength : DEFAULT_MARK_STYLE.tickLength;
    if (uiLabelSize) uiLabelSize.value = style && LABEL_SIZES[style.labelSize] ? style.labelSize : DEFAULT_MARK_STYLE.labelSize;
}

function getActiveMark() {
    if (!state.activeMark) return null;
    const c = state.curves[state.activeMark.ci];
    if (!c || !c.marks || !c.marks[state.activeMark.mi]) return null;
    return c.marks[state.activeMark.mi];
}

function updateMarkUI() {
    const m = getActiveMark();
    if (!m) return;
    Object.entries(btnMarkType).forEach(([type, li]) => {
        if (li) li.querySelector('a').classList.toggle('active-mode', m.type === type);
    });
    const setVal = (el, v) => { if (el && document.activeElement !== el) el.value = v; };
    setVal(uiMarkSize, m.size !== null && m.size !== undefined ? m.size : '');
    uiMarkSize.disabled = m.type === 'label';
    setVal(uiMarkCount, m.count || 1);
    uiMarkCount.disabled = !!m.node;
    uiMarkCount.title = m.node ? 'A node marking sits on one crossing' : '';
    if (uiMarkTitle) {
        uiMarkTitle.textContent = m.node ? (m.node.lost ? 'Node (lost):' : 'Node:') : 'Marking:';
        uiMarkTitle.classList.toggle('lost', !!(m.node && m.node.lost));
        uiMarkTitle.title = m.node && m.node.lost ? 'The two branches no longer cross here. Reshape the curves so they cross again, or delete this marking.' : '';
    }
    setVal(uiMarkLabel, m.label || '');
    setVal(uiMarkLabelAngle, m.labelAngle !== null && m.labelAngle !== undefined ? Number(m.labelAngle.toFixed(1)) : '');
    setVal(uiMarkLabelDist, m.labelDist ? m.labelDist : '');
    setVal(uiMarkIndexStart, Number.isFinite(m.indexStart) ? m.indexStart : 1);
    const numbered = hasIndexPlaceholder(m.label);
    uiMarkIndexStart.disabled = !numbered;
    uiMarkIndexStart.title = numbered
        ? 'Number used for # in the first copy (e.g. 0 gives Q_0, Q_1, ...)'
        : 'Put # in the label to number it, e.g. $Q_#$ or $Q_{+}[#]$';
    setVal(uiMarkLabelSize, m.labelSize || '');
    setVal(uiMarkLabelOpts, m.labelOpts || '');
}

export function getVisualScales() {
    if (!uiApplyScale.checked) return { sx: 1, sy: 1 };
    let s = parseFloat(uiScale.value); if (isNaN(s) || s === 0) s = 0.001;
    let xs = parseFloat(uiXScale.value); if (isNaN(xs) || xs === 0) xs = 0.001;
    let ys = parseFloat(uiYScale.value); if (isNaN(ys) || ys === 0) ys = 0.001;
    return { sx: s * xs, sy: s * ys };
}

export function updateLatexTextarea() {
    let s = parseFloat(uiScale.value), xs = parseFloat(uiXScale.value), ys = parseFloat(uiYScale.value), opts = [];
    if (!isNaN(s) && s !== 1) opts.push(`scale=${s}`);
    if (!isNaN(xs) && xs !== 1) opts.push(`xscale=${xs}`);
    if (!isNaN(ys) && ys !== 1) opts.push(`yscale=${ys}`);
    
    ioField.value = generateTikzString(state.curves, state.bbox, opts.join(', '), { s, xs, ys }, getMarkStyle(), state.annotations,
        document.getElementById('ui-bbox-mode').value === 'manual');
}

let curveInOptionsField = null; // a focused field is left alone while typing, unless another curve was selected

export function updateUI() {
    if (state.activeMark && !getActiveMark()) state.activeMark = null;
    updateMarkUI();
    updateCurveUI();
}

function updateCurveUI() {
    if (state.activeCurveIndex === -1 || state.curves.length === 0 || !state.curves[state.activeCurveIndex]) {
        btnIsQuick.querySelector('a').classList.remove('active-mode');
        btnIsClosed.querySelector('a').classList.remove('active-mode');
        uiLineWidth.value = "";
        uiOutAngle.disabled = true; uiInAngle.disabled = true;
        uiOutAngle.style.opacity = 0.5; uiInAngle.style.opacity = 0.5;
        
        btnSyncAngles.querySelector('a').classList.remove('active-mode');
        btnSplitCurve.querySelector('a').classList.remove('active-mode');
        btnConnected.querySelector('a').classList.remove('active-mode');
        
        btnSyncAngles.style.opacity = 0.5; btnSyncAngles.style.pointerEvents = 'none';
        btnSplitCurve.style.opacity = 0.5; btnSplitCurve.style.pointerEvents = 'none';
        btnConnected.style.opacity = 0.5; btnConnected.style.pointerEvents = 'none';
        btnDeletePoint.style.opacity = 0.5; btnDeletePoint.style.pointerEvents = 'none';
        
        uiPointLabel.innerText = "-"; 
        
        if(uiPointCoordsDisplay) uiPointCoordsDisplay.classList.add('hidden');
        
        uiOutAngle.value = ""; uiInAngle.value = ""; 
        return;
    }

    const c = state.curves[state.activeCurveIndex];
    
    if (c.isQuick) btnIsQuick.querySelector('a').classList.add('active-mode');
    else btnIsQuick.querySelector('a').classList.remove('active-mode');

    if (c.isClosed) btnIsClosed.querySelector('a').classList.add('active-mode');
    else btnIsClosed.querySelector('a').classList.remove('active-mode');

    uiLineWidth.value = c.lineWidth !== null ? c.lineWidth : "";
    const optionsField = document.getElementById('ui-curve-options');
    if (optionsField && (optionsField !== document.activeElement || curveInOptionsField !== c)) optionsField.value = c.options || '';
    curveInOptionsField = c;
    
    let p = c.pts[state.activePointIndex];
    
    if (!p) {
        uiPointLabel.innerText = "-"; 
        if(uiPointCoordsDisplay) uiPointCoordsDisplay.classList.add('hidden');
        
        uiOutAngle.value = ""; uiInAngle.value = ""; 
        
        btnSyncAngles.querySelector('a').classList.remove('active-mode');
        btnSplitCurve.querySelector('a').classList.remove('active-mode');
        btnConnected.querySelector('a').classList.remove('active-mode');
        
        btnSyncAngles.style.opacity = 0.5; btnSyncAngles.style.pointerEvents = 'none';
        btnSplitCurve.style.opacity = 0.5; btnSplitCurve.style.pointerEvents = 'none';
        btnConnected.style.opacity = 0.5; btnConnected.style.pointerEvents = 'none';
        btnDeletePoint.style.opacity = 0.5; btnDeletePoint.style.pointerEvents = 'none';
        return;
    }

    let disableAngles = c.isQuick;
    let isStartNode = (state.activePointIndex === 0 && !c.isClosed);
    let isEndNode = (state.activePointIndex === c.pts.length - 1 && !c.isClosed);

    uiOutAngle.disabled = disableAngles || isEndNode;
    uiInAngle.disabled = disableAngles || isStartNode;
    
    let isSyncDisabled = disableAngles || isStartNode || isEndNode;
    let hasCustomAngle = (p.outAngle !== null || p.inAngle !== null);
    let isSplitDisabled = disableAngles || isStartNode || isEndNode || hasCustomAngle;
    
    if (uiOutAngle.disabled) {
        uiOutAngle.style.opacity = 0.5;
        uiOutAngle.title = isEndNode ? "End point has no outgoing angle" : "Ignored by LaTeX in 'quick' mode";
    } else {
        uiOutAngle.style.opacity = 1;
        uiOutAngle.title = "Outgoing angle of this point";
    }

    if (uiInAngle.disabled) {
        uiInAngle.style.opacity = 0.5;
        uiInAngle.title = isStartNode ? "Start point has no incoming angle" : "Ignored by LaTeX in 'quick' mode";
    } else {
        uiInAngle.style.opacity = 1;
        uiInAngle.title = "Incoming angle into this point";
    }

    btnSyncAngles.style.opacity = isSyncDisabled ? 0.5 : 1;
    btnSyncAngles.style.pointerEvents = isSyncDisabled ? 'none' : 'auto';
    
    btnSplitCurve.style.opacity = isSplitDisabled ? 0.5 : 1;
    btnSplitCurve.style.pointerEvents = isSplitDisabled ? 'none' : 'auto';
    
    btnConnected.style.opacity = disableAngles ? 0.5 : 1;
    btnConnected.style.pointerEvents = disableAngles ? 'none' : 'auto';

    btnDeletePoint.style.opacity = 1;
    btnDeletePoint.style.pointerEvents = 'auto';

    uiPointLabel.innerText = state.activePointIndex;
    if(uiPointCoords && uiPointCoordsDisplay) {
        let tikzPt = pxToTikzObj(p.x, p.y);
        let tx = Number(tikzPt.x.toFixed(2));
        let ty = Number(tikzPt.y.toFixed(2));
        
        uiPointCoords.innerText = `X: ${tx}  Y: ${ty}`;
        uiPointCoordsDisplay.classList.remove('hidden'); 
    }

    if (document.activeElement !== uiOutAngle) uiOutAngle.value = p.outAngle !== null ? p.outAngle : "";
    if (document.activeElement !== uiInAngle) uiInAngle.value = p.inAngle !== null ? p.inAngle : "";
    
    if (p.syncAngles) btnSyncAngles.querySelector('a').classList.add('active-mode');
    else btnSyncAngles.querySelector('a').classList.remove('active-mode');

    if (p.split) btnSplitCurve.querySelector('a').classList.add('active-mode');
    else btnSplitCurve.querySelector('a').classList.remove('active-mode');

    if (p.connected) btnConnected.querySelector('a').classList.add('active-mode');
    else btnConnected.querySelector('a').classList.remove('active-mode');
}

function setupEventListeners() {
    btnConnected.addEventListener('click', (e) => {
        e.preventDefault();
        btnConnected.querySelector('a').blur();
        if (state.curves.length > 0 && state.activeCurveIndex !== -1 && state.curves[state.activeCurveIndex].pts[state.activePointIndex]) {
            let p = state.curves[state.activeCurveIndex].pts[state.activePointIndex];
            p.connected = !p.connected;
            updateUI(); updateAll(true, true);
        }
    });

    btnSyncAngles.addEventListener('click', (e) => {
        e.preventDefault();
        btnSyncAngles.querySelector('a').blur(); 
        if (state.curves.length > 0 && state.activeCurveIndex !== -1 && state.curves[state.activeCurveIndex].pts[state.activePointIndex]) {
            let p = state.curves[state.activeCurveIndex].pts[state.activePointIndex];
            p.syncAngles = !p.syncAngles;
            if (p.syncAngles) {
                if (p.outAngle !== null) p.inAngle = p.outAngle;
                else if (p.inAngle !== null) p.outAngle = p.inAngle;
                uiInAngle.value = p.inAngle !== null ? p.inAngle : "";
                uiOutAngle.value = p.outAngle !== null ? p.outAngle : "";
            }
            updateUI(); updateAll(true, true);
        }
    });

    btnSplitCurve.addEventListener('click', (e) => {
        e.preventDefault();
        btnSplitCurve.querySelector('a').blur(); 
        if (state.curves.length > 0 && state.activeCurveIndex !== -1 && state.curves[state.activeCurveIndex].pts[state.activePointIndex]) {
            let p = state.curves[state.activeCurveIndex].pts[state.activePointIndex];
            
            if (p.outAngle !== null || p.inAngle !== null) return;

            p.split = !p.split;
            updateUI(); updateAll(true, true);
        }
    });
    
    btnDeletePoint.addEventListener('click', (e) => {
        e.preventDefault();
        if (state.curves.length > 0 && state.activeCurveIndex !== -1 && state.curves[state.activeCurveIndex].pts[state.activePointIndex]) {
            const c = state.curves[state.activeCurveIndex];
            withMarksKept(c, () => c.pts.splice(state.activePointIndex, 1));
            if (state.activePointIndex >= state.curves[state.activeCurveIndex].pts.length) {
                state.activePointIndex = Math.max(0, state.curves[state.activeCurveIndex].pts.length - 1);
            }
            updateUI(); updateAll(true, true);
        }
    });

    const handleOutAngle = (e, recordHistory) => {
        if (state.curves.length > 0 && state.activeCurveIndex !== -1 && state.curves[state.activeCurveIndex].pts[state.activePointIndex]) {
            let c = state.curves[state.activeCurveIndex];
            let p = c.pts[state.activePointIndex];
            let val = e.target.value === "" ? null : parseFloat(e.target.value);
            
            let isInternal = c.isClosed || (state.activePointIndex > 0 && state.activePointIndex < c.pts.length - 1);
            if (isInternal && p.outAngle === null && p.inAngle === null && val !== null) {
                p.connected = true;
                p.split = true;
            }

            p.outAngle = val;
            if (p.syncAngles) { 
                p.inAngle = val; 
                if (!e.target.validity || !e.target.validity.badInput) uiInAngle.value = e.target.value; 
            }
            
            if (recordHistory) updateUI();
            updateAll(true, recordHistory);
        }
    };
    uiOutAngle.addEventListener('input', (e) => handleOutAngle(e, false));
    uiOutAngle.addEventListener('change', (e) => handleOutAngle(e, true));

    const handleInAngle = (e, recordHistory) => {
        if (state.curves.length > 0 && state.activeCurveIndex !== -1 && state.curves[state.activeCurveIndex].pts[state.activePointIndex]) {
            let c = state.curves[state.activeCurveIndex];
            let p = c.pts[state.activePointIndex];
            let val = e.target.value === "" ? null : parseFloat(e.target.value);
            
            let isInternal = c.isClosed || (state.activePointIndex > 0 && state.activePointIndex < c.pts.length - 1);
            if (isInternal && p.outAngle === null && p.inAngle === null && val !== null) {
                p.connected = true;
                p.split = true;
            }

            p.inAngle = val;
            if (p.syncAngles) { 
                p.outAngle = val; 
                if (!e.target.validity || !e.target.validity.badInput) uiOutAngle.value = e.target.value; 
            }
            
            if (recordHistory) updateUI();
            updateAll(true, recordHistory);
        }
    };
    uiInAngle.addEventListener('input', (e) => handleInAngle(e, false));
    uiInAngle.addEventListener('change', (e) => handleInAngle(e, true));

    uiLineWidth.addEventListener('input', (e) => { 
        if (state.curves.length > 0 && state.activeCurveIndex !== -1) { 
            let val = e.target.value === "" ? null : parseFloat(e.target.value);
            if (val !== null && val < 0) { 
                val = 0; 
                e.target.value = 0; 
            }
            state.curves[state.activeCurveIndex].lineWidth = val; 
            updateAll(true, false); 
        }
    });
    
    uiLineWidth.addEventListener('change', (e) => { 
        if (state.curves.length > 0 && state.activeCurveIndex !== -1) { 
            let val = e.target.value === "" ? null : parseFloat(e.target.value);
            if (val !== null && val < 0) { 
                val = 0; 
                e.target.value = 0; 
            }
            state.curves[state.activeCurveIndex].lineWidth = val; 
            updateAll(true, true); 
        }
    });

    btnIsQuick.addEventListener('click', (e) => { 
        e.preventDefault();
        btnIsQuick.querySelector('a').blur(); 
        if (state.curves.length > 0 && state.activeCurveIndex !== -1) { 
            state.curves[state.activeCurveIndex].isQuick = !state.curves[state.activeCurveIndex].isQuick; 
            updateUI(); 
            updateAll(true, true); 
        }
    });
    
    btnIsClosed.addEventListener('click', (e) => { 
        e.preventDefault();
        btnIsClosed.querySelector('a').blur(); 
        if (state.curves.length > 0 && state.activeCurveIndex !== -1) { 
 
            const c = state.curves[state.activeCurveIndex];
            withMarksKept(c, () => { c.isClosed = !c.isClosed; });
            updateUI(); 
            updateAll(true, true); 
        }
    });

    const scaleChangeHandler = () => { updateAll(true, true); };
    uiScale.addEventListener('change', scaleChangeHandler); 
    uiXScale.addEventListener('change', scaleChangeHandler); 
    uiYScale.addEventListener('change', scaleChangeHandler);

    uiApplyScale.addEventListener('change', () => { 
        focusView(); 
        updateAll(false, false); 
    });
}

function setupMarkListeners() {
    const withMark = (fn, recordHistory = true) => {
        const m = getActiveMark();
        if (!m) return;
        fn(m);
        updateMarkUI();
        updateAll(true, recordHistory);
    };

    Object.entries(btnMarkType).forEach(([type, li]) => {
        if (!li) return;
        li.addEventListener('click', (e) => {
            e.preventDefault();
            li.querySelector('a').blur();
            withMark(m => { m.type = type; });
        });
    });

    const num = (el) => el.value === '' ? null : parseFloat(el.value);

    const onSize = (rec) => withMark(m => { const v = num(uiMarkSize); m.size = v !== null && v > 0 ? v : null; }, rec);
    uiMarkSize.addEventListener('input', () => onSize(false));
    uiMarkSize.addEventListener('change', () => onSize(true));

    const onCount = (rec) => withMark(m => {
        let n = Math.max(1, Math.round(num(uiMarkCount) || 1));
        if (n > 1 && (m.u2 === null || m.u2 === undefined)) {
            // First time this becomes a series: put the end handle a quarter of the curve further along
            const geo = buildGeometry(state.curves[state.activeMark.ci], getPhysScales());
            if (geo) {
                const s0 = arcAt(geo, m.u), step = geo.total / 4;
                m.u2 = uAtArc(geo, (geo.closed || s0 + step <= geo.total) ? s0 + step : s0 - step);
            }
        }
        m.count = n;
    }, rec);
    uiMarkCount.addEventListener('input', () => onCount(false));
    uiMarkCount.addEventListener('change', () => onCount(true));

    uiMarkLabel.addEventListener('input', () => withMark(m => { m.label = uiMarkLabel.value; }, false));
    uiMarkLabel.addEventListener('change', () => withMark(m => { m.label = uiMarkLabel.value; }, true));
    uiMarkLabel.addEventListener('keydown', (e) => { if (e.key === 'Enter') uiMarkLabel.blur(); });

    const onAngle = (rec) => withMark(m => { const v = num(uiMarkLabelAngle); m.labelAngle = v === null || isNaN(v) ? null : v; }, rec);
    uiMarkLabelAngle.addEventListener('input', () => onAngle(false));
    uiMarkLabelAngle.addEventListener('change', () => onAngle(true));

    const onDist = (rec) => withMark(m => { const v = num(uiMarkLabelDist); m.labelDist = v !== null && v > 0 ? v : 0; }, rec);
    uiMarkLabelDist.addEventListener('input', () => onDist(false));
    uiMarkLabelDist.addEventListener('change', () => onDist(true));

    const onStart = (rec) => withMark(m => { const v = num(uiMarkIndexStart); m.indexStart = v === null || isNaN(v) ? 1 : Math.round(v); }, rec);
    uiMarkIndexStart.addEventListener('input', () => onStart(false));
    uiMarkIndexStart.addEventListener('change', () => onStart(true));

    uiMarkLabelSize.addEventListener('change', () => withMark(m => { m.labelSize = uiMarkLabelSize.value || null; }, true));

    uiMarkLabelOpts.addEventListener('input', () => withMark(m => { m.labelOpts = uiMarkLabelOpts.value; }, false));
    uiMarkLabelOpts.addEventListener('change', () => withMark(m => { m.labelOpts = uiMarkLabelOpts.value; }, true));
    uiMarkLabelOpts.addEventListener('keydown', (e) => { if (e.key === 'Enter') uiMarkLabelOpts.blur(); });

    if (uiLabelSize) uiLabelSize.addEventListener('change', () => updateAll(true, true));

    // Node tool bar
    const showNodeType = () => Object.entries(btnNodeAs).forEach(([t, li]) => { if (li) li.querySelector('a').classList.toggle('active-mode', nodeTool.type === t); });
    Object.entries(btnNodeAs).forEach(([t, li]) => {
        if (!li) return;
        li.addEventListener('click', (e) => { e.preventDefault(); li.querySelector('a').blur(); nodeTool.type = t; showNodeType(); });
    });
    showNodeType();
    if (uiNodeLabel) {
        uiNodeLabel.addEventListener('input', () => { nodeTool.label = uiNodeLabel.value; });
        uiNodeLabel.addEventListener('keydown', (e) => { if (e.key === 'Enter') uiNodeLabel.blur(); });
    }
    if (uiNodeStart) uiNodeStart.addEventListener('input', () => { const v = parseInt(uiNodeStart.value, 10); nodeTool.start = isNaN(v) ? 1 : v; });

    btnDeleteMark.addEventListener('click', (e) => {
        e.preventDefault();
        if (!getActiveMark()) return;
        state.curves[state.activeMark.ci].marks.splice(state.activeMark.mi, 1);
        state.activeMark = null;
        refreshUI(); updateAll(true, true);
    });

    btnDeselectMark.addEventListener('click', (e) => {
        e.preventDefault();
        state.activeMark = null;
        refreshUI(); updateAll(false, false);
    });

    [uiDotSize, uiTickLength].forEach(el => {
        if (!el) return;
        el.addEventListener('input', () => updateAll(true, false));
        el.addEventListener('change', () => updateAll(true, true));
    });
}
