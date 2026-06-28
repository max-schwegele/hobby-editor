// Central State Management
export const state = {
    // Data
    curves: [],
    bbox: null,
    activeCurveIndex: -1,
    activePointIndex: -1,
    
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

export function saveState() {
    if (state.isHistoryMutating) return;
    
    const stateStr = JSON.stringify({ 
        curves: state.curves, 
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
    state.curves = parsed.curves;
    state.bbox = parsed.bbox;
    state.activeCurveIndex = parsed.activeCurveIndex;
    state.activePointIndex = parsed.activePointIndex;
    
    // Callback to the main app to redraw the UI
    if (onRestoreCallback) onRestoreCallback();
    
    state.isHistoryMutating = false;
}

export function clearState() {
    state.curves = [];
    state.bbox = null;
    state.activeCurveIndex = -1;
    state.activePointIndex = -1;
    state.historyStates = [];
    state.historyIndex = -1;
}