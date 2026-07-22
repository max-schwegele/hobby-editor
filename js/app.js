import { 
    SCALE, tikzToPx, pxToTikz, tikzToPxObj, pxToTikzObj, 
    scalePt, unscalePt, snapPt, distToSegmentSquared, 
    computeTikzBBox 
} from './geometry.js';
import { parseTikzToData } from './tikz-parser.js';
import { initRenderer, renderBbox, renderCurves, renderPoints } from './renderer.js';
import { 
    initLibrary, getLibrary, getActiveTabIndex, 
    addNewTab, clearLibrary, exportLibrary, 
    importLibrary, saveCurrentTab, switchTab, renderTabs 
} from './library.js';
import { state, saveState, undo, redo, clearState } from './state.js';
import { 
    initUI, updateUI, updateLatexTextarea, getVisualScales, 
    ioField, uiScale, uiXScale, uiYScale, uiSnapEnabled, uiSnapStep 
} from './ui.js';
import { generatePermalink, loadFromPermalink } from './permalink.js';

// --- DOM Elements ---
const svg = document.getElementById('workspace');
const curvesGroup = document.getElementById('curves-group');
const pointsGroup = document.getElementById('points-group');
const bboxGroup = document.getElementById('bbox-group');
const gridGroup = document.getElementById('grid');
const tabsContainer = document.getElementById('tabs-container');

const btnModeEdit = document.getElementById('btn-mode-edit');
const btnModePan = document.getElementById('btn-mode-pan');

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

function refreshUI() {
    updateUI(); 
    const contextBar = document.getElementById('context-toolbox');
    if (contextBar) {
        if (state.activeCurveIndex !== -1) contextBar.classList.add('show');
        else contextBar.classList.remove('show');
    }
}

// --- Live Bounding Box Logic ---
function computeLiveMaxBBox(userPad) {
    let maxPhysWidth = 0, maxPhysHeight = 0;

    const processTab = (curves, s, xs, ys) => {
        if (s === 0) s = 0.001; if (xs === 0) xs = 0.001; if (ys === 0) ys = 0.001;
        let scaleX = Math.abs(s * xs), scaleY = Math.abs(s * ys);
        let b = computeTikzBBox(curves, s, xs, ys, 0);
        if (b) {
            let physW = (b.maxX - b.minX) * scaleX;
            let physH = (b.maxY - b.minY) * scaleY;
            if (physW > maxPhysWidth) maxPhysWidth = physW;
            if (physH > maxPhysHeight) maxPhysHeight = physH;
        }
    };

    getLibrary().forEach(tab => {
        processTab(tab.curves, tab.scale !== undefined ? tab.scale : 1, tab.xscale !== undefined ? tab.xscale : 1, tab.yscale !== undefined ? tab.yscale : 1);
    });

    let currS = parseFloat(uiScale.value) || 0.001;
    let currXs = parseFloat(uiXScale.value) || 0.001;
    let currYs = parseFloat(uiYScale.value) || 0.001;
    processTab(state.curves, currS, currXs, currYs);

    if (maxPhysWidth === 0 && maxPhysHeight === 0) return null;

    let currScaleX = Math.abs(currS * currXs), currScaleY = Math.abs(currS * currYs);
    let currB = computeTikzBBox(state.curves, currS, currXs, currYs, 0);
    if (!currB) currB = { minX: 0, maxX: 0, minY: 0, maxY: 0 };

    let currPhysWidth = (currB.maxX - currB.minX) * currScaleX;
    let currPhysHeight = (currB.maxY - currB.minY) * currScaleY;

    let diffPhysX = (maxPhysWidth - currPhysWidth) / 2;
    let diffPhysY = (maxPhysHeight - currPhysHeight) / 2;

    let diffLogX = diffPhysX / currScaleX, diffLogY = diffPhysY / currScaleY;

    return {
        p1: tikzToPxObj(currB.minX - diffLogX - userPad, currB.minY - diffLogY - userPad),
        p2: tikzToPxObj(currB.maxX + diffLogX + userPad, currB.maxY + diffLogY + userPad)
    };
}

function updateLiveBbox() {
    const modeSelect = document.getElementById('ui-bbox-mode');
    const padInput = document.getElementById('ui-bbox-pad');
    if (!modeSelect) return;

    const mode = modeSelect.value;
    const pad = parseFloat(padInput.value) || 0;

    if (mode === 'off') { state.bbox = null; return; }
    
    if (mode === 'manual') {
        if (!state.bbox && state.curves.length > 0) {
            let b = computeTikzBBox(state.curves, parseFloat(uiScale.value)||1, parseFloat(uiXScale.value)||1, parseFloat(uiYScale.value)||1, pad);
            if (b) state.bbox = { p1: tikzToPxObj(b.minX, b.minY), p2: tikzToPxObj(b.maxX, b.maxY) };
            else state.bbox = { p1: tikzToPx(-1, -1), p2: tikzToPx(6, 5) };
        }
        return;
    }

    if (mode === 'auto') {
        let b = computeTikzBBox(state.curves, parseFloat(uiScale.value)||1, parseFloat(uiXScale.value)||1, parseFloat(uiYScale.value)||1, pad);
        if (b) state.bbox = { p1: tikzToPxObj(b.minX, b.minY), p2: tikzToPxObj(b.maxX, b.maxY) };
        else state.bbox = null;
    }

    if (mode === 'max') {
        let maxB = computeLiveMaxBBox(pad);
        if (maxB) state.bbox = maxB;
        else state.bbox = null;
    }
}

// --- Renderer Callbacks ---
const domElements = { bboxGroup, curvesGroup, pointsGroup, gridGroup };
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
    onCurveMousedown: (index, curve, e) => {
        if (e.altKey) {
            const pt = getSVGCoords(e);
            let scales = getVisualScales();
            let unscaled = unscalePt(pt, scales);
            let finalPt = snapPt(unscaled, uiSnapEnabled.checked, parseFloat(uiSnapStep.value));
            
            let closestIndex = 0; let minDist = Infinity;
            let ptsArray = curve.pts; let n_pts = ptsArray.length;
            let check_segs = curve.isClosed ? n_pts : n_pts - 1;
            
            for(let i = 0; i < check_segs; i++) {
                let next_i = (i + 1) % n_pts;
                let d2 = distToSegmentSquared(finalPt, ptsArray[i], ptsArray[next_i]);
                if(d2 < minDist) { minDist = d2; closestIndex = i; }
            }
            
            curve.pts.splice(closestIndex + 1, 0, { x: finalPt.x, y: finalPt.y, outAngle: null, inAngle: null, syncAngles: false, connected: false, split: false });
            state.activeCurveIndex = index; state.activePointIndex = closestIndex + 1;
            refreshUI(); updateAll(true, true); e.stopPropagation(); return;
        }
        state.activeCurveIndex = index; refreshUI(); updateAll(false, false); e.stopPropagation();
    },
    onPointMousedown: (cIndex, pIndex, e) => {
        if (e.altKey) {
            state.curves[cIndex].pts.splice(pIndex, 1);
            if (state.activePointIndex >= state.curves[cIndex].pts.length) state.activePointIndex = Math.max(0, state.curves[cIndex].pts.length - 1);
            e.stopPropagation(); updateAll(true, true); return;
        }
        state.draggingData = { isBbox: false, curveIndex: cIndex, pointIndex: pIndex };
        state.activeCurveIndex = cIndex; state.activePointIndex = pIndex; 
        refreshUI(); e.stopPropagation(); updateAll();
    }
};

initRenderer(domElements, eventCallbacks);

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

    let stepX = 1, stepY = 1;
    let testPx1 = scalePt(tikzToPxObj(0, 0), scales);
    let testPx2 = scalePt(tikzToPxObj(1, 1), scales);
    let pixelPerX = Math.abs(testPx2.x - testPx1.x);
    let pixelPerY = Math.abs(testPx2.y - testPx1.y);

    if (pixelPerX > 0) while (stepX * pixelPerX < 30) stepX *= 2;
    if (pixelPerY > 0) while (stepY * pixelPerY < 30) stepY *= 2;

    let startX = Math.floor(tMinX / stepX) * stepX;
    let endX = Math.ceil(tMaxX / stepX) * stepX;
    let startY = Math.floor(tMinY / stepY) * stepY;
    let endY = Math.ceil(tMaxY / stepY) * stepY;

    let pathStr = '';
    let axisStr = '';

    for (let x = startX; x <= endX; x += stepX) {
        let pxObj = scalePt(tikzToPxObj(x, 0), scales);
        let line = `M ${pxObj.x},${bounds.minY - 100} L ${pxObj.x},${bounds.maxY + 100} `;
        if (Math.abs(x) < 0.001) axisStr += line;
        else pathStr += line;
    }

    for (let y = startY; y <= endY; y += stepY) {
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

// --- Core Update / Redraw ---
function forceRedraw() {
    let scales = getVisualScales();
    refreshGrid(); 
    renderBbox(state.bbox, scales, state.vbWidth, state.currentMode);
    renderCurves(state.curves, state.activeCurveIndex, scales, state.vbWidth, state.currentMode);
    renderPoints(state.curves, state.activeCurveIndex, state.activePointIndex, scales, state.vbWidth, state.currentMode);
}

// --- Dynamic View Refresh ---
function updateAll(updateCode = true, recordHistory = false) {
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
            curves: state.curves, bbox: state.bbox,
            bboxMode: document.getElementById('ui-bbox-mode') ? document.getElementById('ui-bbox-mode').value : 'auto',
            scale: parseFloat(uiScale.value),
            xscale: parseFloat(uiXScale.value),
            yscale: parseFloat(uiYScale.value),
            latex: ioField.value
        }),
        loadAppState: (newState) => {
            if (!newState) {
                clearState(); 
                ioField.value = "";
                const modeSelect = document.getElementById('ui-bbox-mode');
                if (modeSelect) modeSelect.value = 'auto';
                refreshUI();             
                updateAll(false, true);  
                focusView();             
                return;
            }
            state.curves = JSON.parse(JSON.stringify(newState.curves));
            state.bbox = newState.bbox ? JSON.parse(JSON.stringify(newState.bbox)) : null;
            const modeSelect = document.getElementById('ui-bbox-mode');
            if (modeSelect) modeSelect.value = newState.bboxMode !== undefined ? newState.bboxMode : 'auto';
            uiScale.value = newState.scale !== undefined ? newState.scale : 1;
            uiXScale.value = newState.xscale !== undefined ? newState.xscale : 1;
            uiYScale.value = newState.yscale !== undefined ? newState.yscale : 1;
            ioField.value = newState.latex !== undefined ? newState.latex : "";
            
            state.activeCurveIndex = state.curves.length > 0 ? state.curves.length - 1 : -1;
            state.activePointIndex = state.curves.length > 0 && state.curves[state.activeCurveIndex].pts.length > 0 ? state.curves[state.activeCurveIndex].pts.length - 1 : -1;
            
            state.historyStates = []; state.historyIndex = -1;
            
            if (!newState.latex) updateLatexTextarea(); 
            updateAll(false, true); 
            focusView();
        }
    });

    initUI(updateAll, focusView);

    function safeAddListener(id, event, callback) {
        const el = document.getElementById(id);
        if (el) el.addEventListener(event, callback);
    }

    safeAddListener('btn-lib-add', 'click', () => addNewTab(false));
    safeAddListener('btn-lib-import', 'click', () => { document.getElementById('file-upload').click(); });
    safeAddListener('btn-lib-export', 'click', exportLibrary);
    safeAddListener('btn-lib-clear', 'click', clearLibrary);
    safeAddListener('file-upload', 'change', importLibrary);

    safeAddListener('btn-import', 'click', () => {
        let userInput = ioField.value;
        if (getActiveTabIndex() === -1) addNewTab(true); 
        if (getActiveTabIndex() !== -1) {
            let data = parseTikzToData(userInput);
            state.curves = data.curves; state.bbox = data.bbox;
            uiScale.value = data.scale; uiXScale.value = data.xscale; uiYScale.value = data.yscale;
            state.historyStates = []; state.historyIndex = -1;
            setMode('pan'); 
            updateAll(true, true);
        }
    });

    safeAddListener('btn-open-code', 'click', async (e) => {
        e.preventDefault();
        saveCurrentTab(); 
        
        const library = getLibrary();
        if (library.length > 0) {
            try {
                const url = await generatePermalink(library, getActiveTabIndex());
                updateLatexTextarea(); 
                ioField.value = `% ${url}\n` + ioField.value;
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
    
    safeAddListener('btn-zoom-in', 'click', () => zoomView(1.2));
    safeAddListener('btn-zoom-out', 'click', () => zoomView(1/1.2));
    safeAddListener('btn-focus', 'click', focusView);

    safeAddListener('btn-copy-link', 'click', async (e) => {
        e.preventDefault();
        saveCurrentTab(); 
        
        const library = getLibrary();
        if (library.length === 0) {
            alert("The library is empty. There is nothing to share!");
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
            alert("Automatic copying blocked. The permalink URL is now at the top in your address bar!");
        }
    });

    setMode('pan');
    refreshUI();

    loadFromPermalink().then(data => {
        if (data && data.l && data.l.length > 0) {
            const lib = getLibrary();
            lib.length = 0; 
            data.l.forEach(item => lib.push(item)); 
            
            history.replaceState(null, null, ' ');

            renderTabs();
            switchTab(data.i !== undefined ? data.i : 0);
        }
    });
}

function setMode(mode) {
    state.currentMode = mode;
    if(btnModeEdit) btnModeEdit.classList.toggle('active-mode', mode === 'edit');
    if(btnModePan) btnModePan.classList.toggle('active-mode', mode === 'pan');
    if(svg) svg.style.cursor = mode === 'pan' ? 'grab' : 'crosshair';
    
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
    } else { state.vbX = 0; state.vbY = 0; state.vbWidth = 850; state.vbHeight = 500; }
    svg.setAttribute('viewBox', `${state.vbX} ${state.vbY} ${state.vbWidth} ${state.vbHeight}`);
    forceRedraw();
}

function clearAll() {
    state.curves = [];
    state.bbox = null;
    state.activeCurveIndex = -1;
    state.activePointIndex = -1;
    uiScale.value = 1; uiXScale.value = 1; uiYScale.value = 1;
    saveState();
    refreshUI(); updateAll(true, true); focusView();
}

window.addEventListener('resize', () => {
    forceRedraw();
});

window.addEventListener('keydown', e => {
    if (e.ctrlKey && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(() => { refreshUI(); updateAll(true, false); }); }
    if (e.ctrlKey && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(() => { refreshUI(); updateAll(true, false); }); }
    
    if (e.key === 'Escape') {
        e.preventDefault();
        state.activeCurveIndex = -1;
        state.activePointIndex = -1;
        refreshUI();
        updateAll(false, false);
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

    svg.addEventListener('mousedown', (e) => {
        if (e.button === 2 || e.button === 1 || e.shiftKey || state.currentMode === 'pan') { 
            state.isPanning = true; state.startPanX = e.clientX; state.startPanY = e.clientY; svg.style.cursor = 'grabbing'; return; 
        }

        if (getActiveTabIndex() === -1) { 
            addNewTab(true); 
        }

        const pt = getSVGCoords(e); let scales = getVisualScales(), unscaled = unscalePt(pt, scales);
        let finalPt = snapPt(unscaled, uiSnapEnabled.checked, parseFloat(uiSnapStep.value));
        
        if (state.curves.length === 0 || state.activeCurveIndex === -1) {
            state.curves.push({ pts: [], isQuick: false, isClosed: false, lineWidth: null });
            state.activeCurveIndex = state.curves.length - 1; 
        }
        
        state.curves[state.activeCurveIndex].pts.push({ x: finalPt.x, y: finalPt.y, outAngle: null, inAngle: null, syncAngles: false, connected: false, split: false });
        state.activePointIndex = state.curves[state.activeCurveIndex].pts.length - 1;
        refreshUI(); updateAll(true, true);
    });
}

window.addEventListener('mousemove', (e) => {
    if (state.isPanning) {
        let dx = e.clientX - state.startPanX, dy = e.clientY - state.startPanY;
        let ratioX = state.vbWidth / svg.clientWidth, ratioY = state.vbHeight / svg.clientHeight;
        state.vbX -= dx * ratioX; state.vbY -= dy * ratioY;
        svg.setAttribute('viewBox', `${state.vbX} ${state.vbY} ${state.vbWidth} ${state.vbHeight}`);
        refreshGrid(); 
        state.startPanX = e.clientX; state.startPanY = e.clientY; return;
    }
    if (state.draggingData !== null) {
        const pt = getSVGCoords(e); let scales = getVisualScales(), unscaled = unscalePt(pt, scales);
        let finalPt = snapPt(unscaled, uiSnapEnabled.checked, parseFloat(uiSnapStep.value)); 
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

window.addEventListener('mouseup', () => { 
    state.isPanning = false; if (state.draggingData !== null) { state.draggingData = null; saveState(); }
    if(svg) svg.style.cursor = state.currentMode === 'pan' ? 'grab' : 'crosshair'; 
});

init();

window.addEventListener('beforeunload', (e) => {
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
