import { tikzToPx, pxToTikz } from './geometry.js';

export function parseOptions(matchStr) {
    let opts = { outAngle: null, inAngle: null, isQuick: false, isClosed: false, lineWidth: null };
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

export function parseTikzToData(text) {
    let s=1, xs=1, ys=1;
    const tikzMatch = text.match(/\\begin\{tikzpicture\}(?:\[(.*?)\])?/);
    if (tikzMatch && tikzMatch[1]) {
        let optsStr = tikzMatch[1];
        let mScale = optsStr.match(/scale\s*=\s*([-\d.]+)/); if (mScale) s = parseFloat(mScale[1]);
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
            if (ptsObj.length > 0) {
                if (opts.outAngle !== null) ptsObj[0].outAngle = opts.outAngle;
                if (opts.inAngle !== null) ptsObj[ptsObj.length-1].inAngle = opts.inAngle;
                if(ptsObj.length === 1 && ptsObj[0].outAngle !== null && ptsObj[0].outAngle === ptsObj[0].inAngle) {
                    ptsObj[0].syncAngles = true;
                }

                let merged = false;
                if (pCurves.length > 0) {
                    let lastCurve = pCurves[pCurves.length - 1];
                    let lastPt = lastCurve.pts[lastCurve.pts.length - 1];
                    let firstPt = ptsObj[0];

                    if (Math.abs(lastPt.x - firstPt.x) < 2 && Math.abs(lastPt.y - firstPt.y) < 2) {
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
                    pCurves.push({ pts: ptsObj, isQuick: opts.isQuick, isClosed: opts.isClosed, lineWidth: opts.lineWidth });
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

    if (pCurves.length === 0) {
        pCurves.push({ pts: [], isQuick: false, isClosed: false, lineWidth: null });
    }

    return { curves: pCurves, bbox: pBbox, scale: s, xscale: xs, yscale: ys };
}

export function generateTikzString(cArr, bb, optStr) {
    let latex = `\\begin{tikzpicture}${optStr ? `[${optStr}]` : ''}\n`;
    
    if (bb) {
        let tP1 = pxToTikz(bb.p1.x, bb.p1.y), tP2 = pxToTikz(bb.p2.x, bb.p2.y);
        latex += `    \\useasboundingbox (${tP1.x},${tP1.y}) rectangle (${tP2.x},${tP2.y});\n`;
        latex += `    \\clip (${tP1.x},${tP1.y}) rectangle (${tP2.x},${tP2.y});\n`;
    }

    cArr.forEach(curve => {
        if (curve.pts.length < 2) return;
        
        let hasAnyAngles = curve.pts.some(p => (p.inAngle !== null || p.outAngle !== null || p.split) && !curve.isQuick);
        let isCyclic = curve.isClosed && curve.pts.length > 2 && !hasAnyAngles;

        let drawOpts = [];
        if (curve.lineWidth !== null) drawOpts.push(`line width = ${curve.lineWidth}`);
        let drawStr = drawOpts.length > 0 ? `\\draw[${drawOpts.join(', ')}]` : `\\draw`;

        if (isCyclic) {
            let tPts = curve.pts.map(p => pxToTikz(p.x, p.y));
            latex += `    ${drawStr} (${tPts[0].x}, ${tPts[0].y}) `;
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
                
                latex += `    ${drawStr} (${tStart.x}, ${tStart.y}) ${toStr} (${tEnd.x}, ${tEnd.y});\n`;
            }
        }
        
        let baseLw = curve.lineWidth !== null ? curve.lineWidth : 0.4;
        curve.pts.forEach(p => {
            if (p.connected) {
                let tPt = pxToTikz(p.x, p.y);
                latex += `    \\node[circle, fill, inner sep=0pt, minimum size=${baseLw}pt] at (${tPt.x}, ${tPt.y}) {};\n`;
            }
        });
    });
    latex += `\\end{tikzpicture}`;
    return latex;
}
