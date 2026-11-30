import { parseTikzToData, generateTikzString } from './tikz-parser.js';
import { generatePermalink } from './permalink.js';
import { DEFAULTS } from './defaults.js';
import { boxForMode } from './bbox.js';
import { tikzToPxObj } from './geometry.js';
import { showMessage, askConfirm, askText } from './dialog.js';

let library = [];
let activeTabIndex = -1;
let deps = {}; // Stores DOM elements and callback functions of the main app

export function initLibrary(dependencies) {
    deps = dependencies;
}

export function getLibrary() { return library; }
export function getActiveTabIndex() { return activeTabIndex; }

export function renderTabs() {
    deps.tabsContainer.innerHTML = '';
    
    library.forEach((item, index) => {
        const wrapper = document.createElement('div');
        wrapper.className = 'sidebar-tab-item' + (index === activeTabIndex ? ' active-tab' : '');
        
        wrapper.addEventListener('click', () => switchTab(index));
        
        const nameSpan = document.createElement('span');
        nameSpan.className = 'tab-name';
        nameSpan.innerText = item.name;
        
        const actionsDiv = document.createElement('div');
        actionsDiv.className = 'tab-actions';
        
        // --- RENAME BUTTON ---
        const renameBtn = document.createElement('button');
        renameBtn.className = 'tab-action-btn';
        renameBtn.innerHTML = '<span class="tab-icon edit-icon"></span>';
        renameBtn.title = 'Rename';
        renameBtn.addEventListener('click', (e) => {
            e.stopPropagation(); 
            askText("New name for this picture:", item.name).then(newName => {
                if (newName && newName.trim() !== "") {
                    item.name = newName.trim();
                    renderTabs();
                }
            });
        });

        // --- DELETE BUTTON ---
        const deleteBtn = document.createElement('button');
        deleteBtn.className = 'tab-action-btn';
        deleteBtn.innerHTML = '<span class="tab-icon trash-icon"></span>';
        deleteBtn.title = 'Delete';
        deleteBtn.addEventListener('click', (e) => {
            e.stopPropagation(); 
            askConfirm(`Delete the picture "${item.name}" from the library?`, 'Delete').then(yes => {
                const at = library.indexOf(item);
                if (yes && at !== -1) deleteTab(at);
            });
        });
        
        actionsDiv.appendChild(renameBtn);
        actionsDiv.appendChild(deleteBtn);
        
        wrapper.appendChild(nameSpan);
        wrapper.appendChild(actionsDiv);
        
        deps.tabsContainer.appendChild(wrapper);
    });
}

function deleteTab(index) {
    library.splice(index, 1);
    
    if (library.length === 0) {
        activeTabIndex = -1;
        deps.loadAppState(null);
    } else {
        if (index === activeTabIndex) {
            activeTabIndex = Math.max(0, index - 1);
            loadCurrentTab();
        } 
        else if (index < activeTabIndex) {
            activeTabIndex--;
        }
    }
    
    renderTabs();
}

export function switchTab(index) {
    if (index === activeTabIndex) return;
    saveCurrentTab();
    activeTabIndex = index;
    loadCurrentTab();
    renderTabs();
}

export function addNewTab(skipPrompt = false) {
    const defaultName = "Picture " + (library.length + 1);
    if (skipPrompt) { createTab(defaultName); return; }
    askText("Name for the new picture:", defaultName).then(name => {
        if (name && name.trim() !== "") createTab(name);
    });
}

function createTab(newName) {
    saveCurrentTab();
    // A new tab continues with the settings currently in use (the very first tab is created by the
    // first click on the canvas, and must not undo settings chosen before that click)
    const cur = deps.getCurrentAppState ? deps.getCurrentAppState() : {};
    const pick = (v, d) => (typeof v === 'number' && isFinite(v) && v !== 0) ? v : d;
    library.push({ 
        name: newName.trim(), 
        curves: [], 
        annotations: [],
        bbox: null, bboxMode: cur.bboxMode || DEFAULTS.bboxMode,
        scale: pick(cur.scale, DEFAULTS.scale), xscale: pick(cur.xscale, DEFAULTS.xscale), yscale: pick(cur.yscale, DEFAULTS.yscale),
        dotSize: cur.dotSize || DEFAULTS.marks.dotSize, tickLength: cur.tickLength || DEFAULTS.marks.tickLength,
        labelSize: cur.labelSize || DEFAULTS.marks.labelSize, latex: "" 
    });
    activeTabIndex = library.length - 1;
    loadCurrentTab();
    renderTabs();
}

export function saveCurrentTab() {
    if (activeTabIndex !== -1 && library[activeTabIndex]) {
        const state = deps.getCurrentAppState();
        library[activeTabIndex].curves = JSON.parse(JSON.stringify(state.curves));
        library[activeTabIndex].annotations = JSON.parse(JSON.stringify(state.annotations || []));
        library[activeTabIndex].bbox = state.bbox ? JSON.parse(JSON.stringify(state.bbox)) : null;
        library[activeTabIndex].bboxMode = state.bboxMode;
        library[activeTabIndex].scale = state.scale;
        library[activeTabIndex].xscale = state.xscale;
        library[activeTabIndex].yscale = state.yscale;
        library[activeTabIndex].dotSize = state.dotSize;
        library[activeTabIndex].tickLength = state.tickLength;
        library[activeTabIndex].labelSize = state.labelSize;
        library[activeTabIndex].latex = state.latex;
    }
}

// Undo history of every tab; it is not part of the tab, so it never ends up in files or permalinks
const tabHistories = new WeakMap();
let historyOwner = null;

export function loadCurrentTab() {
    if (historyOwner && deps.getHistory) tabHistories.set(historyOwner, deps.getHistory());
    const tab = (activeTabIndex !== -1 && library[activeTabIndex]) || null;
    historyOwner = tab;
    if (!tab) {
        deps.loadAppState(null);
        return;
    }
    deps.loadAppState(tab, tabHistories.get(tab));
}

// Replaces the whole library, e.g. by a permalink or an autosaved one
export function replaceLibrary(items, index = 0) {
    library = items;
    activeTabIndex = -1;
    renderTabs();
    if (items.length > 0) switchTab(Math.min(Math.max(index, 0), items.length - 1));
    else loadCurrentTab();
}

export function clearLibrary() {
    if (library.length === 0) return;
    askConfirm("Clear the entire library? Pictures you have not exported will be lost.", 'Clear').then(yes => {
        if (!yes) return;
        library = [];
        activeTabIndex = -1;
        loadCurrentTab();
        renderTabs();
    });
}

// Auto-Box and Max-Box of tabs that are not open can be out of date: another tab may have grown,
// or the padding may have changed since. Recompute them from the saved curves.
function refreshAutoBoxes() {
    const pad = deps.getCurrentAppState ? (deps.getCurrentAppState().bboxPad || 0) : 0;
    library.forEach(item => {
        const b = boxForMode(item, item.bboxMode ?? 'auto', library, pad);
        if (b !== undefined) item.bbox = b ? { p1: tikzToPxObj(b.minX, b.minY), p2: tikzToPxObj(b.maxX, b.maxY) } : null;
    });
}

export async function exportLibrary() {
    if (library.length === 0) {
        showMessage("The library is empty, so there is nothing to export.");
        return;
    }
    saveCurrentTab();
    refreshAutoBoxes();
    
    let url = "";
    try {
        url = await generatePermalink(library, activeTabIndex);
    } catch(e) {
        console.error("Error generating the permalink for export:", e);
    }

    let out = `% --- Automatically generated by the Hobby Curve Editor ---\n`;
    out += `% Needs \\usepackage{tikz} and \\usetikzlibrary{hobby} in the preamble of your document.\n`;
    out += `% Permalink: ${url}\n\n`; 

    out += `% Wrapper command (supports optional TikZ parameters)\n`;
    // \\providecommand, so that several exported libraries can be loaded in the same document
    out += `\\providecommand{\\HobbyCurve}[2][]{%\n    \\csname curve:#2\\endcsname[#1]%\n}\n\n`;
    
    library.forEach(item => {
        let s = item.scale || 1, xs = item.xscale || 1, ys = item.yscale || 1;
        let opts = [];
        if (s !== 1) opts.push(`scale=${s}`);
        if (xs !== 1) opts.push(`xscale=${xs}`);
        if (ys !== 1) opts.push(`yscale=${ys}`);
        opts.push('#1'); 
        
        let tikz = generateTikzString(item.curves, item.bbox, opts.join(', '), { s, xs, ys },
            { dotSize: item.dotSize || DEFAULTS.marks.dotSize, tickLength: item.tickLength || DEFAULTS.marks.tickLength, labelSize: item.labelSize || DEFAULTS.marks.labelSize },
            item.annotations || [], item.bboxMode === 'manual');
        out += `\\expandafter\\newcommand\\csname curve:${item.name}\\endcsname[1][]{%\n`;
        out += tikz + `%\n}\n\n`;
    });
    
    const blob = new Blob([out], {type: "text/plain;charset=utf-8"});
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "curve_library.tex";
    a.click();
}

export function importLibrary(e) {
    const file = e.target.files[0];
    if (!file) return;
    
    const reader = new FileReader();
    reader.onload = (event) => {
        processImportedContent(event.target.result);
        document.getElementById('file-upload').value = ""; 
    };
    reader.readAsText(file);
}

function askUserConflictModal(name) {
    return new Promise((resolve) => {
        const overlay = document.getElementById('merge-modal-overlay');
        const text = document.getElementById('merge-modal-text');
        text.innerHTML = `The picture <b style="color: #4CAF50; font-size: 15px;">"${name}"</b> already exists in your library.<br>How do you want to proceed?`;
        overlay.style.display = 'flex';

        const cleanAndResolve = (choice) => {
            const yesBtn = document.getElementById('modal-btn-yes');
            const noBtn = document.getElementById('modal-btn-no');
            const allYesBtn = document.getElementById('modal-btn-all-yes');
            const allNoBtn = document.getElementById('modal-btn-all-no');
            
            yesBtn.replaceWith(yesBtn.cloneNode(true));
            noBtn.replaceWith(noBtn.cloneNode(true));
            allYesBtn.replaceWith(allYesBtn.cloneNode(true));
            allNoBtn.replaceWith(allNoBtn.cloneNode(true));
            
            overlay.style.display = 'none';
            resolve(choice);
        };

        document.getElementById('modal-btn-yes').addEventListener('click', () => cleanAndResolve('yes'));
        document.getElementById('modal-btn-no').addEventListener('click', () => cleanAndResolve('no'));
        document.getElementById('modal-btn-all-yes').addEventListener('click', () => cleanAndResolve('all-yes'));
        document.getElementById('modal-btn-all-no').addEventListener('click', () => cleanAndResolve('all-no'));
    });
}

async function processImportedContent(content) {
    saveCurrentTab();
    
    const regex = /\\expandafter\\newcommand\\csname curve:(.*?)\\endcsname\[1\]\[\]\{\s*([\s\S]*?\\end\{tikzpicture\})/g;
    let match;
    let importedCurves = [];
    
    while ((match = regex.exec(content)) !== null) {
        let name = match[1];
        let tikz = match[2].replace(/,\s*#1|#1\s*,|#1/g, ''); 
        let data = parseTikzToData(tikz);
        data.name = name;
        data.latex = tikz;
        importedCurves.push(data);
    }
    
    if (importedCurves.length > 0) {
        let overwriteAll = false;
        let keepAll = false;

        for (let newCurve of importedCurves) {
            let existingIndex = library.findIndex(c => c.name === newCurve.name);
            
            if (existingIndex !== -1) {
                let decision = '';
                
                if (overwriteAll) {
                    decision = 'yes';
                } else if (keepAll) {
                    decision = 'no';
                } else {
                    decision = await askUserConflictModal(newCurve.name);
                    
                    if (decision === 'all-yes') {
                        overwriteAll = true;
                        decision = 'yes';
                    } else if (decision === 'all-no') {
                        keepAll = true;
                        decision = 'no';
                    }
                }
                
                if (decision === 'yes') {
                    library[existingIndex] = newCurve;
                }
            } else {
                library.push(newCurve);
            }
        }
        
        if (activeTabIndex === -1 && library.length > 0) {
            activeTabIndex = 0;
        }
        
        loadCurrentTab();
        renderTabs();
    } else {
        showMessage("No pictures were found in this file.");
    }
}