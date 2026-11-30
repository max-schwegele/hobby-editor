/**
 * dialog.js
 * Small in-app dialogs instead of the browser's alert, confirm and prompt.
 * Each returns a promise. Enter confirms and Esc cancels.
 */
const el = (id) => document.getElementById(id);
let finish = null;

function open({ message, input = null, okLabel = 'OK', cancel = true }) {
    if (finish) finish(null); // only one dialog at a time
    return new Promise(resolve => {
        const overlay = el('app-dialog-overlay'), field = el('app-dialog-input'), ok = el('app-dialog-ok'), no = el('app-dialog-cancel');
        el('app-dialog-text').textContent = message;
        ok.textContent = okLabel;
        no.style.display = cancel ? '' : 'none';
        field.style.display = input === null ? 'none' : 'block';
        field.value = input === null ? '' : input;
        overlay.style.display = 'flex';
        finish = (value) => {
            finish = null;
            overlay.style.display = 'none';
            resolve(value);
        };
        if (input === null) ok.focus(); else { field.focus(); field.select(); }
    });
}

export function initDialogs() {
    const accept = () => { if (finish) finish(el('app-dialog-input').style.display === 'none' ? true : el('app-dialog-input').value); };
    const dismiss = () => { if (finish) finish(null); };
    el('app-dialog-ok').addEventListener('click', accept);
    el('app-dialog-cancel').addEventListener('click', dismiss);
    el('app-dialog-overlay').addEventListener('keydown', (e) => {
        e.stopPropagation(); // the keys of a dialog must not reach the tools behind it
        if (e.key === 'Enter') { e.preventDefault(); accept(); }
        if (e.key === 'Escape') { e.preventDefault(); dismiss(); }
    });
}

export const showMessage = (message) => open({ message, cancel: false });
export const askConfirm = (message, okLabel = 'OK') => open({ message, okLabel }).then(v => v === true);
export const askText = (message, initial = '') => open({ message, input: initial });
