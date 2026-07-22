import { state } from './state.js';
import { generateTikzString } from './tikz-parser.js';
import { pxToTikzObj } from './geometry.js';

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

let updateAll = null;
let focusView = null;

export function initUI(updateAllCallback, focusViewCallback) {
    updateAll = updateAllCallback;
    focusView = focusViewCallback;
    setupEventListeners();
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
    
    ioField.value = generateTikzString(state.curves, state.bbox, opts.join(', '));
}

export function updateUI() {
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
            state.curves[state.activeCurveIndex].pts.splice(state.activePointIndex, 1);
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
            state.curves[state.activeCurveIndex].isClosed = !state.curves[state.activeCurveIndex].isClosed; 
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