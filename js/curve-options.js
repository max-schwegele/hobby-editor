/**
 * curve-options.js
 * Free TikZ options of a curve, such as "dashed, red, ->". They are written into the \draw command,
 * and the canvas previews line style, colour and arrow tips.
 */

// Splits at commas that are not inside braces or brackets
export function splitOptions(str) {
    const out = [];
    let depth = 0, cur = '';
    for (const ch of str || '') {
        if (ch === '{' || ch === '[') depth++;
        if (ch === '}' || ch === ']') depth--;
        if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out.filter(Boolean);
}

const TIP = /^(?:\{.*\}|(?:(?:[<>|.*o]|latex'?|stealth'?|to|implies|angle (?:45|60|90)|triangle (?:45|60|90)|Latex|Stealth|Triangle|Circle|Square|Diamond|Ellipse|Rectangle|Kite|Bar|Hooks|Rays|Implies|Arc Barb|Tee Barb|Straight Barb|Turned Square|Computer Modern Rightarrow|Classical TikZ Rightarrow)(?:\[[^\]]*\])?\s*)*)$/;

// An arrow specification splits as "start-end" at a hyphen outside braces and brackets
function parseArrow(option) {
    let depth = 0;
    for (let i = 0; i < option.length; i++) {
        const ch = option[i];
        if (ch === '{' || ch === '[') depth++;
        else if (ch === '}' || ch === ']') depth--;
        else if (ch === '-' && depth === 0) {
            const start = option.slice(0, i).trim(), end = option.slice(i + 1).trim();
            return TIP.test(start) && TIP.test(end) ? { start, end } : null;
        }
    }
    return null;
}

export function findArrow(options) {
    let found = null;
    splitOptions(options).forEach(o => { const a = parseArrow(o); if (a) found = a; });
    return found; // like in TikZ, the last one counts
}

export function withoutArrow(options) {
    return splitOptions(options).filter(o => !parseArrow(o)).join(', ');
}

function replaceArrow(options, start, end) {
    const list = splitOptions(options), arrow = `${start}-${end}`;
    const at = list.findIndex(o => parseArrow(o));
    if (at === -1) { if (start || end) list.push(arrow); return list.join(', '); }
    if (start || end) list[at] = arrow; else list.splice(at, 1);
    return list.filter((o, i) => i === at || !parseArrow(o)).join(', ');
}

// Options for one \draw of a curve that is exported in several parts: only the very ends have tips
export function partOptions(options, isFirst, isLast) {
    const a = findArrow(options);
    return a ? replaceArrow(options, isFirst ? a.start : '', isLast ? a.end : '') : (options || '');
}

// The next \draw of the same curve brings the tip at the far end
export function joinArrows(options, nextOptions) {
    const a = findArrow(options) || { start: '', end: '' }, b = findArrow(nextOptions) || { start: '', end: '' };
    return replaceArrow(options, a.start, b.end);
}

// Two \draw commands can only be parts of one curve if nothing but the inner tips differs
export function continues(options, nextOptions) {
    const a = findArrow(options), b = findArrow(nextOptions);
    return withoutArrow(options) === withoutArrow(nextOptions) && !(a && a.end) && !(b && b.start);
}

function flipTip(tip) {
    let depth = 0, out = '';
    for (const ch of tip) {
        if (ch === '{' || ch === '[') depth++;
        if (ch === '}' || ch === ']') depth--;
        out += depth === 0 && ch === '<' ? '>' : depth === 0 && ch === '>' ? '<' : ch;
    }
    return out;
}

// A curve that runs the other way keeps its tips at the same places
export function reverseArrow(options) {
    const a = findArrow(options);
    return a ? replaceArrow(options, flipTip(a.end), flipTip(a.start)) : (options || '');
}

// --- Preview ---
const DASHES = {
    dotted: (w) => [w, 2], 'densely dotted': (w) => [w, 1], 'loosely dotted': (w) => [w, 4],
    dashed: () => [3, 3], 'densely dashed': () => [3, 2], 'loosely dashed': () => [3, 6],
    dashdotted: (w) => [3, 2, w, 2], 'densely dashdotted': (w) => [3, 1, w, 1], 'loosely dashdotted': (w) => [3, 4, w, 4],
    dashdotdotted: (w) => [3, 2, w, 2, w, 2], 'densely dashdotdotted': (w) => [3, 1, w, 1, w, 1], 'loosely dashdotdotted': (w) => [3, 4, w, 4, w, 4],
    solid: () => null
};

// On and off lengths in pt, or null for a solid line
export function dashPattern(options, lineWidth) {
    let pattern = null;
    splitOptions(options).forEach(o => {
        if (DASHES[o]) pattern = DASHES[o](lineWidth);
        const custom = o.match(/^dash pattern\s*=\s*\{?(.*?)\}?$/);
        if (custom) {
            const nums = [...custom[1].matchAll(/(?:on|off)\s*([\d.]+)\s*(?:pt)?/g)].map(m => parseFloat(m[1]));
            if (nums.length) pattern = nums;
        }
    });
    return pattern;
}
