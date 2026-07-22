import { parseTikzToData, generateTikzString } from './tikz-parser.js';
import { generatePermalink } from './permalink.js';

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
            let newName = prompt("New name for this curve:", item.name);
            if (newName && newName.trim() !== "") {
                item.name = newName.trim();
                renderTabs();
            }
        });

        // --- DELETE BUTTON ---
        const deleteBtn = document.createElement('button');
        deleteBtn.className = 'tab-action-btn';
        deleteBtn.innerHTML = '<span class="tab-icon trash-icon"></span>';
        deleteBtn.title = 'Delete';
        deleteBtn.addEventListener('click', (e) => {
            e.stopPropagation(); 
            if(confirm(`Do you really want to delete the curve "${item.name}" from the library?`)) {
                deleteTab(index);
            }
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
    let defaultName = "Curve " + (library.length + 1);
    let newName = defaultName;
    
    if (!skipPrompt) {
        newName = prompt("Name for the new curve:", defaultName);
        if (!newName || newName.trim() === "") return; 
    }
    
    saveCurrentTab();
    library.push({ 
        name: newName.trim(), 
        curves: [], 
        bbox: null, bboxMode: 'auto', scale: 1, xscale: 1, yscale: 1, latex: "" 
    });
    activeTabIndex = library.length - 1;
    loadCurrentTab();
    renderTabs();
}

export function saveCurrentTab() {
    if (activeTabIndex !== -1 && library[activeTabIndex]) {
        const state = deps.getCurrentAppState();
        library[activeTabIndex].curves = JSON.parse(JSON.stringify(state.curves));
        library[activeTabIndex].bbox = state.bbox ? JSON.parse(JSON.stringify(state.bbox)) : null;
        library[activeTabIndex].bboxMode = state.bboxMode;
        library[activeTabIndex].scale = state.scale;
        library[activeTabIndex].xscale = state.xscale;
        library[activeTabIndex].yscale = state.yscale;
        library[activeTabIndex].latex = state.latex;
    }
}

export function loadCurrentTab() {
    if (activeTabIndex === -1 || !library[activeTabIndex]) {
        deps.loadAppState(null);
        return;
    }
    deps.loadAppState(library[activeTabIndex]);
}

export function clearLibrary() {
    if (library.length === 0) return;
    if (confirm("Do you really want to clear the entire library? Unexported changes will be lost.")) {
        library = [];
        activeTabIndex = -1;
        loadCurrentTab();
        renderTabs();
    }
}

export async function exportLibrary() {
    if (library.length === 0) {
        alert("The library is empty!");
        return;
    }
    saveCurrentTab();
    
    let url = "";
    try {
        url = await generatePermalink(library, activeTabIndex);
    } catch(e) {
        console.error("Error generating the permalink for export:", e);
    }

    let out = `% --- Automatically generated by the Hobby Curve Editor ---\n`;
    out += `% Permalink: ${url}\n\n`; 

    out += `% Wrapper command (supports optional TikZ parameters)\n`;
    out += `\\newcommand{\\HobbyCurve}[2][]{%\n    \\csname curve:#2\\endcsname[#1]%\n}\n\n`;
    
    library.forEach(item => {
        let s = item.scale || 1, xs = item.xscale || 1, ys = item.yscale || 1;
        let opts = [];
        if (s !== 1) opts.push(`scale=${s}`);
        if (xs !== 1) opts.push(`xscale=${xs}`);
        if (ys !== 1) opts.push(`yscale=${ys}`);
        opts.push('#1'); 
        
        let tikz = generateTikzString(item.curves, item.bbox, opts.join(', '));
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
        text.innerHTML = `The curve <b style="color: #4CAF50; font-size: 15px;">"${name}"</b> already exists in your library.<br>How do you want to proceed?`;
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
        alert("Error: No matching curve data found in this file.");
    }
}