// Central State Management
export const state = {
    // Data
    curves: [],
    bbox: null,
    activeCurveIndex: -1,
    activePointIndex: -1,
    activeMark: null,        // { ci, mi } of the selected marking, or null
    snapGuide: null,         // { from, to } while a marking snaps to the height / x of another one
    annotations: [],         // free text and braces (see annotations.js)
    activeAnnotation: -1,    // index of the annotation being edited, or -1
    selection: [],           // indices of curves selected with the Select tool
    selectionAnn: [],        // indices of annotations selected with the Select tool
    selectRect: null,        // { x0, y0, x1, y1, additive } while a selection box is dragged
    
    // View & Viewport
    vbX: 0, 
    vbY: 0, 
    vbWidth: 850, 
    vbHeight: 500,
    
    // Mouse & Interaction
    isPanning: false, 
    startPanX: 0, 
    startPanY: 0,
    currentMode: 'pan',
    draggingData: null,
    
    // History (Undo/Redo)
    historyStates: [],
    historyIndex: -1,
    isHistoryMutating: false
};

// --- History & Undo/Redo Logic ---

// The picture settings live in the input fields of the main app, which registers access to them here
let historySettings = null;
export function setHistorySettings(get, set) { historySettings = { get, set }; }

export function saveState() {
    if (state.isHistoryMutating) return;
    
    const stateStr = JSON.stringify({ 
        settings: historySettings ? historySettings.get() : null,
        curves: state.curves, 
        annotations: state.annotations,
        bbox: state.bbox, 
        activeCurveIndex: state.activeCurveIndex, 
        activePointIndex: state.activePointIndex 
    });
    
    // If we are in the past and do something new, discard the future
    if (state.historyIndex < state.historyStates.length - 1) {
        state.historyStates = state.historyStates.slice(0, state.historyIndex + 1);
    }
    
    // Do not save if nothing has changed
    if (state.historyStates.length > 0 && state.historyStates[state.historyStates.length - 1] === stateStr) {
        return;
    }
    
    state.historyStates.push(stateStr);
    state.historyIndex++;
}

export function undo(onRestoreCallback) {
    if (state.historyIndex > 0) {
        state.historyIndex--;
        restoreState(state.historyStates[state.historyIndex], onRestoreCallback);
    }
}

export function redo(onRestoreCallback) {
    if (state.historyIndex < state.historyStates.length - 1) {
        state.historyIndex++;
        restoreState(state.historyStates[state.historyIndex], onRestoreCallback);
    }
}

function restoreState(stateStr, onRestoreCallback) {
    state.isHistoryMutating = true;
    
    const parsed = JSON.parse(stateStr);
    if (parsed.settings && historySettings) historySettings.set(parsed.settings);
    state.curves = parsed.curves;
    state.annotations = parsed.annotations || [];
    state.activeAnnotation = -1;
    state.selectionAnn = [];
    state.bbox = parsed.bbox;
    state.activeCurveIndex = parsed.activeCurveIndex;
    state.activePointIndex = parsed.activePointIndex;
    state.activeMark = null;
    state.selection = [];
    
    // Callback to the main app to redraw the UI
    if (onRestoreCallback) onRestoreCallback();
    
    state.isHistoryMutating = false;
}

export function clearState() {
    state.curves = [];
    state.bbox = null;
    state.activeCurveIndex = -1;
    state.activePointIndex = -1;
    state.activeMark = null;
    state.selection = [];
    state.annotations = [];
    state.activeAnnotation = -1;
    state.selectionAnn = [];
    state.historyStates = [];
    state.historyIndex = -1;
}