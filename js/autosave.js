/**
 * autosave.js
 * Keeps the library in the browser's localStorage, so a reload or a crash loses nothing.
 *
 * Every browser window has its own slot, so two windows do not overwrite each other, and opening a
 * shared link does not destroy earlier work. A slot is { t: time, i: active tab, l: library }; the
 * last few slots are kept and can be brought back with the Recover button of the library.
 */
const PREFIX = 'hobby-editor.autosave.';
const SESSION_KEY = 'hobby-editor.session';
const MAX_SLOTS = 5;

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

function sessionId() {
    try {
        let id = sessionStorage.getItem(SESSION_KEY);
        if (!id) { id = newId(); sessionStorage.setItem(SESSION_KEY, id); }
        return id;
    } catch (e) { return 'default'; }
}

// From now on this window writes to a new slot and leaves its old one alone
export function startNewSlot() {
    try { sessionStorage.setItem(SESSION_KEY, newId()); } catch (e) {}
}

function slotKeys() {
    const keys = [];
    try {
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.startsWith(PREFIX)) keys.push(k);
        }
    } catch (e) {}
    return keys;
}

function readSlot(key) {
    try {
        const d = JSON.parse(localStorage.getItem(key));
        return d && Array.isArray(d.l) ? { key, ...d } : null;
    } catch (e) { return null; }
}

// Newest first
function allSlots() {
    return slotKeys().map(readSlot).filter(Boolean).sort((a, b) => b.t - a.t);
}

// The canonical text of a library; the generated LaTeX is left out, since it can be rebuilt
export function serializeLibrary(library, activeIndex) {
    return JSON.stringify({ i: activeIndex, l: library.map(tab => ({ ...tab, latex: '' })) });
}

/** Returns false if the browser refused to store it, even after dropping the older slots. */
export function writeAutosave(json) {
    const own = PREFIX + sessionId(), text = `{"t":${Date.now()},${json.slice(1)}`;
    const older = () => allSlots().filter(s => s.key !== own).reverse();
    for (;;) {
        try {
            localStorage.setItem(own, text);
            break;
        } catch (e) {
            const victim = older()[0];
            if (!victim) return false;
            try { localStorage.removeItem(victim.key); } catch (e2) { return false; }
        }
    }
    const keys = slotKeys();
    if (keys.length > MAX_SLOTS) older().slice(0, keys.length - MAX_SLOTS).forEach(s => localStorage.removeItem(s.key));
    return true;
}

// What to open at start-up: this window's own slot (after a reload), otherwise the newest one.
// A slot with an empty library counts, so that a cleared library stays cleared.
export function startupAutosave() {
    return readSlot(PREFIX + sessionId()) || allSlots()[0] || null;
}

// Saved libraries that are not the one in this window
export function listAutosaves() {
    const own = PREFIX + sessionId();
    return allSlots().filter(s => s.key !== own && s.l.length > 0);
}
