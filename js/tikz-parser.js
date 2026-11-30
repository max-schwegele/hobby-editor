import { tikzToPx, pxToTikz } from './geometry.js';
import { DEFAULT_MARK_STYLE, markStyleTikz, generateMarksTikz, parseMarks } from './marks.js';
import { generateAnnotationsTikz, parseAnnotations } from './annotations.js';
import { splitOptions, partOptions, joinArrows, continues } from './curve-options.js';

export function parseOptions(matchStr) {
    let opts = { outAngle: null, inAngle: null, isQuick: false, isClosed: false, lineWidth: null, options: '' };
    const bracket = matchStr.match(/^\\draw\s*\[/);
    if (bracket) {
        const open = bracket[0].length - 1, end = groupEnd(matchStr, open);
        if (end !== -1) opts.options = splitOptions(matchStr.slice(open + 1, end)).filter(o => !DRAW_OPTIONS.some(r => r.test(o))).join(', ');
    }
    if (/quick\s+curve\s+through/.test(matchStr)) opts.isQuick = true;
    if (/\[.*?closed.*?\]|closed\s*,|,\s*closed/.test(matchStr)) opts.isClosed = true;
    let outMatch = matchStr.match(/out\s*(?:angle)?\s*=\s*(-?[\d.]+)/); if (outMatch) opts.outAngle = parseFloat(outMatch[1]);
    let inMatch = matchStr.match(/in\s*(?:angle)?\s*=\s*(-?[\d.]+)/); if (inMatch) opts.inAngle = parseFloat(inMatch[1]);
    let lwMatch = matchStr.match(/line\s*width\s*=\s*([\d.]+)/);
    if (lwMatch) { opts.lineWidth = parseFloat(lwMatch[1]); } else {
        if (matchStr.includes('ultra thin')) opts.lineWidth = 0.1;
        else if (matchStr.includes('very thin')) opts.lineWidth = 0.2;
        else if (matchStr.includes('thin')) opts.lineWidth = 0.4;
        else if (matchStr.includes('semithick')) opts.lineWidth = 0.6;
        else if (matchStr.includes('ultra thick')) opts.lineWidth = 1.6;
        else if (matchStr.includes('very thick')) opts.lineWidth = 1.2;
        else if (matchStr.includes('thick')) opts.lineWidth = 0.8;
    }
    return opts;
}

// The end of a group that opens at text[start] (either { or [), or -1
function groupEnd(text, start) {
    const open = text[start], close = open === '{' ? '}' : ']';
    let depth = 0;
    for (let i = start; i < text.length; i++) {
        if (text[i] === open) depth++;
        else if (text[i] === close && --depth === 0) return i;
    }
    return -1;
}

const COORD = /\(\s*-?\d+\.?\d*\s*,\s*-?\d+\.?\d*\s*\)/g;
const DRAW_OPTIONS = [/^line\s*width\s*=/, /^(ultra thin|very thin|thin|semithick|thick|very thick|ultra thick)$/, /^closed$/, /^use Hobby shortcut$/, /^hobby$/];
const TO_OPTIONS = [/^out(\s*angle)?\s*=/, /^in(\s*angle)?\s*=/, /^(quick\s+)?curve through\s*=/, /^closed$/];

/**
 * What the importer cannot read in a TikZ picture and would silently drop, as a list of short names.
 * Everything the editor itself writes is understood, so its own output gives an empty list.
 */
export function findUnsupported(text) {
    const problems = new Set();
    let body = text.split('\n').map(l => l.replace(/(^|[^\\])%.*$/, '$1')).join('\n');
    const generated = /%\s*hobby (brace|atlas)/.test(text);

    const begin = body.match(/\\begin\{tikzpicture\}/);
    if (begin) {
        let i = begin.index + begin[0].length;
        while (/\s/.test(body[i] || '')) i++;
        if (body[i] === '[') {
            const end = groupEnd(body, i);
            if (end !== -1) {
                splitOptions(body.slice(i + 1, end)).forEach(o => { if (!/^([xy]?scale\s*=|#1$)/.test(o)) problems.add(`picture option "${o}"`); });
                i = end + 1;
            }
        }
        body = body.slice(i);
    }
    body = body.replace(/\\end\{tikzpicture\}[\s\S]*$/, '');

    // \tikzset never ends in a semicolon of its own
    for (let at = body.indexOf('\\tikzset'); at !== -1; at = body.indexOf('\\tikzset')) {
        const open = body.indexOf('{', at), end = open === -1 ? -1 : groupEnd(body, open);
        if (end === -1) break;
        if (!/hobby (dot|tick|point|label)/.test(body.slice(at, end))) problems.add('\\tikzset');
        body = body.slice(0, at) + body.slice(end + 1);
    }

    const statements = [];
    let depth = 0, cur = '';
    for (const ch of body) {
        if (ch === '{') depth++;
        if (ch === '}') depth--;
        if (ch === ';' && depth === 0) { statements.push(cur.trim()); cur = ''; } else cur += ch;
    }

    statements.filter(Boolean).forEach(st => {
        const cmd = (st.match(/^\\([A-Za-z]+)/) || [])[1];
        if (!cmd) return;
        if (cmd === 'useasboundingbox') return;
        if (cmd === 'clip') { if (!/rectangle/.test(st)) problems.add('\\clip'); return; }
        if (cmd === 'path') {
            if (!/use as bounding box/.test(st) && !(generated && /^\\path\[draw/.test(st))) problems.add('\\path');
            return;
        }
        if (cmd === 'node') {
            if (!/^\\node\s*\[\s*(hobby\s|circle, fill, inner sep=0pt, minimum size=)/.test(st)) problems.add('\\node (free text)');
            return;
        }
        if (cmd !== 'draw') { problems.add('\\' + cmd); return; }

        let rest = st.slice('\\draw'.length).trim();
        if (rest[0] === '[') {
            const end = groupEnd(rest, 0);
            if (end === -1) { problems.add('\\draw'); return; }
            rest = rest.slice(end + 1); // line style, colour and arrow tips are kept as options of the curve
        }
        for (let m = rest.match(/\bto\s*\[/); m; m = rest.match(/\bto\s*\[/)) {
            const open = m.index + m[0].length - 1, end = groupEnd(rest, open);
            if (end === -1) break;
            splitOptions(rest.slice(open + 1, end)).forEach(o => { if (!TO_OPTIONS.some(r => r.test(o))) problems.add(`option "${o}"`); });
            rest = rest.slice(0, m.index) + ' to ' + rest.slice(end + 1);
        }
        const coords = (rest.match(COORD) || []).length;
        rest = rest.replace(COORD, ' @ ');
        (rest.match(/\b(arc|circle|ellipse|rectangle|grid|plot|parabola|sin|cos|node|coordinate|controls|edge|cycle|svg)\b/g) || []).forEach(w => problems.add(w));
        if (/\|-|-\|/.test(rest)) problems.add('corner paths (|- or -|)');
        if (rest.includes('(')) problems.add('coordinates that are not plain numbers');
        if (rest.includes('--') && coords > 2) problems.add('straight segments (--), which would become one smooth curve');
    });
    return [...problems];
}

export function parseTikzToData(text) {
    let s=1, xs=1, ys=1;
    const tikzMatch = text.match(/\\begin\{tikzpicture\}(?:\[(.*?)\])?/);
    if (tikzMatch && tikzMatch[1]) {
        let optsStr = tikzMatch[1];
        let mScale = optsStr.match(/(?<![xy])scale\s*=\s*([-\d.]+)/); if (mScale) s = parseFloat(mScale[1]);
        let mXScale = optsStr.match(/xscale\s*=\s*([-\d.]+)/); if (mXScale) xs = parseFloat(mXScale[1]);
        let mYScale = optsStr.match(/yscale\s*=\s*([-\d.]+)/); if (mYScale) ys = parseFloat(mYScale[1]);
    }

    let pBbox = null;
    let bboxMatch = text.match(/\\path\[[^\]]*use as bounding box[^\]]*\]\s*\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)\s*rectangle\s*\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)\s*;/);
    if (!bboxMatch) {
        bboxMatch = text.match(/\\useasboundingbox\s*\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)\s*rectangle\s*\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)\s*;/);
    }
    if (bboxMatch) pBbox = { p1: tikzToPx(parseFloat(bboxMatch[1]), parseFloat(bboxMatch[2])), p2: tikzToPx(parseFloat(bboxMatch[3]), parseFloat(bboxMatch[4])) };

    let pCurves = [];
    const matches = text.match(/\\draw[^;]*;/g);
    if (matches) {
        const coordRegex = /\(\s*(-?\d+\.?\d*)\s*,\s*(-?\d+\.?\d*)\s*\)/g;
        matches.forEach(match => {
            let ptsObj = [], coordMatch;
            while ((coordMatch = coordRegex.exec(match)) !== null) {
                let pt = tikzToPx(coordMatch[1], coordMatch[2]);
                ptsObj.push({ x: pt.x, y: pt.y, outAngle: null, inAngle: null, syncAngles: false, connected: false, split: false });
            }
            let opts = parseOptions(match);
            // A \draw with fewer than two plain points is no curve (e.g. "\draw (1,1) circle (1);", which the
            // importer reports as unreadable); keeping it would leave a stray point in the picture
            if (ptsObj.length >= 2) {
                if (opts.outAngle !== null) ptsObj[0].outAngle = opts.outAngle;
                if (opts.inAngle !== null) ptsObj[ptsObj.length-1].inAngle = opts.inAngle;

                let merged = false;
                if (pCurves.length > 0) {
                    let lastCurve = pCurves[pCurves.length - 1];
                    let lastPt = lastCurve.pts[lastCurve.pts.length - 1];
                    let firstPt = ptsObj[0];

                    const sameCurve = lastCurve.lineWidth === opts.lineWidth && continues(lastCurve.options, opts.options);
                    if (sameCurve && Math.abs(lastPt.x - firstPt.x) < 2 && Math.abs(lastPt.y - firstPt.y) < 2) {
                        lastCurve.options = joinArrows(lastCurve.options, opts.options);
                        lastPt.outAngle = firstPt.outAngle;
                        lastPt.split = true;
                        if (lastPt.inAngle !== null && lastPt.outAngle !== null && lastPt.inAngle === lastPt.outAngle) {
                            lastPt.syncAngles = true;
                        }
                        for (let i = 1; i < ptsObj.length; i++) {
                            lastCurve.pts.push(ptsObj[i]);
                        }
                        merged = true;
                    }
                }

                if (!merged) {
                    pCurves.push({ pts: ptsObj, isQuick: opts.isQuick, isClosed: opts.isClosed, lineWidth: opts.lineWidth, options: opts.options });
                }
            }
        });
    }

    pCurves.forEach(c => {
        if (c.pts.length > 2) {
            let firstPt = c.pts[0];
            let lastPt = c.pts[c.pts.length - 1];
            if (Math.abs(firstPt.x - lastPt.x) < 2 && Math.abs(firstPt.y - lastPt.y) < 2) {
                c.isClosed = true;
                firstPt.inAngle = lastPt.inAngle;
                if (firstPt.inAngle !== null && firstPt.outAngle !== null && firstPt.inAngle === firstPt.outAngle) {
                    firstPt.syncAngles = true;
                }
                c.pts.pop(); 
            }
        }
    });

    const nodeRegex = /\\node\[([^\]]*circle[^\]]*)\]\s*at\s*\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)/g;
    let nodeMatch;
    while ((nodeMatch = nodeRegex.exec(text)) !== null) {
        let optsStr = nodeMatch[1];
        let nx = parseFloat(nodeMatch[2]);
        let ny = parseFloat(nodeMatch[3]);
        
        let sizeMatch = optsStr.match(/minimum size\s*=\s*([\d.]+)pt/);
        let nodeSize = sizeMatch ? parseFloat(sizeMatch[1]) : 0.4; 

        pCurves.forEach(c => {
            let cLw = c.lineWidth !== null ? c.lineWidth : 0.4;
            if (Math.abs(cLw - nodeSize) < 0.05) {
                c.pts.forEach(p => {
                    let tPt = pxToTikz(p.x, p.y);
                    if (Math.abs(parseFloat(tPt.x) - nx) < 0.05 && Math.abs(parseFloat(tPt.y) - ny) < 0.05) {
                        p.connected = true;
                    }
                });
            }
        });
    }

    pCurves.forEach(c => { c.marks = []; });
    const markStyle = parseMarks(text, pCurves, tikzToPx);

    if (pCurves.length === 0) {
        pCurves.push({ pts: [], isQuick: false, isClosed: false, lineWidth: null, marks: [] });
    }

    return { curves: pCurves, annotations: parseAnnotations(text), bbox: pBbox, scale: s, xscale: xs, yscale: ys, dotSize: markStyle.dotSize, tickLength: markStyle.tickLength, labelSize: markStyle.labelSize };
}

export function generateTikzString(cArr, bb, optStr, scales = { s: 1, xs: 1, ys: 1 }, markStyle = DEFAULT_MARK_STYLE, annotations = [], clip = false) {
    let latex = `\\begin{tikzpicture}${optStr ? `[${optStr}]` : ''}\n`;
    const num = (v) => (isNaN(v) || v === 0) ? 1 : v;
    const phys = { sx: num(scales.s) * num(scales.xs), sy: num(scales.s) * num(scales.ys) };
    const hasAnnotations = annotations && annotations.length > 0;
    if (hasAnnotations || cArr.some(c => c.marks && c.marks.length > 0 && c.pts.length >= 2)) {
        latex += `    ${markStyleTikz(markStyle, hasAnnotations)}\n`;
    }
    
    if (bb) {
        let tP1 = pxToTikz(bb.p1.x, bb.p1.y), tP2 = pxToTikz(bb.p2.x, bb.p2.y);
        latex += `    \\useasboundingbox (${tP1.x},${tP1.y}) rectangle (${tP2.x},${tP2.y});\n`;
        // Only a box drawn by hand is meant to crop. An automatic box already surrounds the picture, so
        // clipping to it could only cut off a label whose size was slightly underestimated.
        if (clip) latex += `    \\clip (${tP1.x},${tP1.y}) rectangle (${tP2.x},${tP2.y});\n`;
    }

    cArr.forEach(curve => {
        if (curve.pts.length < 2) return;
        
        let hasAnyAngles = curve.pts.some(p => (p.inAngle !== null || p.outAngle !== null || p.split) && !curve.isQuick);
        let isCyclic = curve.isClosed && curve.pts.length > 2 && !hasAnyAngles;

        let drawOpts = [];
        if (curve.lineWidth !== null) drawOpts.push(`line width = ${curve.lineWidth}`);
        const drawFor = (extra) => {
            const all = extra ? [...drawOpts, extra] : drawOpts;
            return all.length > 0 ? `\\draw[${all.join(', ')}]` : `\\draw`;
        };

        if (isCyclic) {
            let tPts = curve.pts.map(p => pxToTikz(p.x, p.y));
            latex += `    ${drawFor(curve.options)} (${tPts[0].x}, ${tPts[0].y}) `;
            let throughOpt = curve.isQuick ? `quick curve through={` : `curve through={`;
            for (let i = 1; i < tPts.length; i++) { throughOpt += `(${tPts[i].x}, ${tPts[i].y})${i < tPts.length - 1 ? ' ' : ''}`; }
            latex += `to[closed, ${throughOpt}}] (${tPts[0].x}, ${tPts[0].y});\n`;
        } else {
            let subPaths = [];
            let currPts = [curve.pts[0]];
            for (let i = 1; i < curve.pts.length - 1; i++) {
                currPts.push(curve.pts[i]);
                if ((curve.pts[i].inAngle !== null || curve.pts[i].outAngle !== null || curve.pts[i].split) && !curve.isQuick) {
                    subPaths.push(currPts);
                    currPts = [curve.pts[i]];
                }
            }
            currPts.push(curve.pts[curve.pts.length - 1]);
            subPaths.push(currPts);

            if (curve.isClosed && hasAnyAngles) {
                subPaths.push([ curve.pts[curve.pts.length - 1], curve.pts[0] ]); 
            }

            for (let i = 0; i < subPaths.length; i++) {
                let sub = subPaths[i], pStart = sub[0], pEnd = sub[sub.length - 1];
                let toOpts = [];
                
                if (pStart.outAngle !== null && !curve.isQuick) toOpts.push(`out angle = ${pStart.outAngle}`);
                if (pEnd.inAngle !== null && !curve.isQuick) toOpts.push(`in angle = ${pEnd.inAngle}`);

                if (sub.length > 2) {
                    let throughOpt = curve.isQuick ? `quick curve through={` : `curve through={`;
                    for (let j = 1; j < sub.length - 1; j++) {
                        let tj = pxToTikz(sub[j].x, sub[j].y);
                        throughOpt += `(${tj.x}, ${tj.y})${j < sub.length - 2 ? ' ' : ''}`;
                    }
                    toOpts.push(throughOpt + '}');
                } else if (!curve.isQuick && (pStart.outAngle !== null || pEnd.inAngle !== null)) {
                    toOpts.push(`curve through={}`);
                }

                let toStr = toOpts.length > 0 ? `to[${toOpts.join(', ')}]` : `to`;
                let tStart = pxToTikz(pStart.x, pStart.y);
                let tEnd = pxToTikz(pEnd.x, pEnd.y);
                
                latex += `    ${drawFor(partOptions(curve.options, i === 0, i === subPaths.length - 1))} (${tStart.x}, ${tStart.y}) ${toStr} (${tEnd.x}, ${tEnd.y});\n`;
            }
        }
        
        let baseLw = curve.lineWidth !== null ? curve.lineWidth : 0.4;
        curve.pts.forEach(p => {
            if (p.connected) {
                let tPt = pxToTikz(p.x, p.y);
                latex += `    \\node[circle, fill, inner sep=0pt, minimum size=${baseLw}pt] at (${tPt.x}, ${tPt.y}) {};\n`;
            }
        });
        latex += generateMarksTikz(curve, phys, markStyle);
    });
    latex += generateAnnotationsTikz(annotations, phys, markStyle);
    latex += `\\end{tikzpicture}`;
    return latex;
}
