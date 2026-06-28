import { ORIGIN_X, ORIGIN_Y, SCALE, scalePt, computeCurveSegments } from './geometry.js';

let dom = {};
let callbacks = {};

// Initializes the renderer with the necessary DOM elements and event callbacks
export function initRenderer(domElements, eventCallbacks) {
    dom = domElements;
    callbacks = eventCallbacks;
}

export function drawGrid(vbX, vbY, vbWidth, vbHeight) {
    let sw = vbWidth / 850; 
    const pattern = document.getElementById('diagonalHatch'); 
    const hatchLine = document.getElementById('hatchLine');
    if (pattern && hatchLine) { 
        pattern.setAttribute('width', 10 * sw); 
        pattern.setAttribute('height', 10 * sw); 
        hatchLine.setAttribute('y2', 10 * sw); 
        hatchLine.setAttribute('stroke-width', 1 * sw); 
    }
    
    let gridHTML = `<line x1="-100000" y1="${ORIGIN_Y}" x2="100000" y2="${ORIGIN_Y}" stroke="#ccc" stroke-width="${2 * sw}"/>`;
    gridHTML += `<line x1="${ORIGIN_X}" y1="-100000" x2="${ORIGIN_X}" y2="100000" stroke="#ccc" stroke-width="${2 * sw}"/>`;
    
    let startX = Math.floor(vbX / SCALE) * SCALE;
    for(let x = startX; x <= vbX + vbWidth; x += SCALE) { 
        if(x !== ORIGIN_X) gridHTML += `<line x1="${x}" y1="-100000" x2="${x}" y2="100000" stroke="#eee" stroke-width="${1 * sw}"/>`; 
    }
    
    let startY = Math.floor(vbY / SCALE) * SCALE;
    for(let y = startY; y <= vbY + vbHeight; y += SCALE) { 
        if(y !== ORIGIN_Y) gridHTML += `<line x1="-100000" y1="${y}" x2="100000" y2="${y}" stroke="#eee" stroke-width="${1 * sw}"/>`; 
    }
    dom.gridGroup.innerHTML = gridHTML;
}

export function renderBbox(bbox, scales, vbWidth, currentMode) {
    dom.bboxGroup.innerHTML = '';
    if (!bbox) return;
    
    let sw = vbWidth / 850;
    let sp1 = scalePt(bbox.p1, scales);
    let sp2 = scalePt(bbox.p2, scales);
    let left = Math.min(sp1.x, sp2.x), right = Math.max(sp1.x, sp2.x);
    let top = Math.min(sp1.y, sp2.y), bottom = Math.max(sp1.y, sp2.y);
    
    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute('x', left); rect.setAttribute('y', top);
    rect.setAttribute('width', right - left); rect.setAttribute('height', bottom - top);
    rect.setAttribute('fill', 'url(#diagonalHatch)'); rect.setAttribute('stroke', '#9c27b0'); 
    rect.setAttribute('stroke-dasharray', `${5*sw},${5*sw}`); rect.setAttribute('stroke-width', 2 * sw);
    dom.bboxGroup.appendChild(rect);

    [sp1, sp2].forEach((p, index) => {
        const handle = document.createElementNS("http://www.w3.org/2000/svg", "rect");
        let size = 10 * sw;
        handle.setAttribute('x', p.x - size/2); handle.setAttribute('y', p.y - size/2);
        handle.setAttribute('width', size); handle.setAttribute('height', size);
        handle.setAttribute('fill', '#9c27b0'); handle.setAttribute('stroke', '#fff');
        handle.setAttribute('stroke-width', 1.5 * sw); handle.style.cursor = 'grab';
        
        handle.addEventListener('mousedown', (e) => {
            if (e.button !== 0 || currentMode === 'pan') return;
            callbacks.onBboxDragStart(index, e);
        });
        
        handle.addEventListener('dblclick', (e) => { 
            if(currentMode === 'pan') return; 
            callbacks.onBboxDblClick(e); 
        });
        dom.bboxGroup.appendChild(handle);
    });
}

export function renderCurves(curves, activeCurveIndex, scales, vbWidth, currentMode) {
    dom.curvesGroup.innerHTML = '';
    const colors = ['#007acc', '#d25200', '#4CAF50', '#e91e63', '#ffc107', '#009688'];
    let sw = vbWidth / 850; 

    curves.forEach((curve, index) => {
        if (curve.pts.length < 2) return;
        
        let segments = computeCurveSegments(curve);
        let pathStr = "";

        segments.forEach((seg, i) => {
            if (i === 0 || seg.isSplit) {
                let start = scalePt(seg.p0, scales);
                pathStr += `M ${start.x} ${start.y} `;
            }
            let c1 = scalePt(seg.p1, scales), c2 = scalePt(seg.p2, scales), end = scalePt(seg.p3, scales);
            pathStr += `C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${end.x} ${end.y} `;
        });

        let curveGroup = document.createElementNS("http://www.w3.org/2000/svg", "g");
        const segPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
        segPath.setAttribute('d', pathStr);
        segPath.setAttribute('fill', 'none');
        
        let curveColor = colors[index % colors.length];
        segPath.setAttribute('stroke', curveColor);
        
        let baseLw = curve.lineWidth !== null ? curve.lineWidth : 0.4; 
        let paperLw = baseLw * 1.76; 
        let highlightLw = (index === activeCurveIndex) ? 4 * sw : 0; 
        
        segPath.setAttribute('stroke-width', paperLw + highlightLw);
        segPath.setAttribute('stroke-linecap', 'butt'); 
        segPath.setAttribute('stroke-linejoin', 'miter'); 
        curveGroup.appendChild(segPath);

        curve.pts.forEach(p => {
            if (p.connected) {
                let s_p = scalePt(p, scales);
                const cornerCircle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
                cornerCircle.setAttribute('cx', s_p.x);
                cornerCircle.setAttribute('cy', s_p.y);
                cornerCircle.setAttribute('r', (paperLw + highlightLw) / 2);
                cornerCircle.setAttribute('fill', curveColor);
                curveGroup.appendChild(cornerCircle);
            }
        });

        const hitPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
        hitPath.setAttribute('d', pathStr);
        hitPath.setAttribute('fill', 'none');
        hitPath.setAttribute('stroke', 'transparent');
        hitPath.setAttribute('stroke-width', Math.max(15 * sw, paperLw + 10 * sw)); 
        hitPath.style.cursor = currentMode === 'pan' ? 'grab' : 'copy';
        
        hitPath.addEventListener('mousedown', (e) => {
            if (e.button !== 0 || currentMode === 'pan') return;
            callbacks.onCurveMousedown(index, curve, e);
        });

        curveGroup.appendChild(hitPath);
        dom.curvesGroup.appendChild(curveGroup);
    });
}

export function renderPoints(curves, activeCurveIndex, activePointIndex, scales, vbWidth, currentMode) {
    dom.pointsGroup.innerHTML = '';
    let sw = vbWidth / 850;

    curves.forEach((curve, cIndex) => {
        curve.pts.forEach((p_orig, pIndex) => {
            let p = scalePt(p_orig, scales);
            const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
            circle.setAttribute('cx', p.x); circle.setAttribute('cy', p.y);
            
            let isActivePoint = (cIndex === activeCurveIndex && pIndex === activePointIndex);
            circle.setAttribute('r', (isActivePoint ? 6 : 4) * sw);
            
            let fill = '#ff9800';
            if (pIndex === 0) fill = '#4CAF50';
            if (pIndex === curve.pts.length - 1 && curve.pts.length > 1) fill = '#f44336';
            
            circle.setAttribute('fill', fill); 
            circle.setAttribute('stroke', isActivePoint ? '#ffeb3b' : '#fff');
            circle.setAttribute('stroke-width', (isActivePoint ? 3 : 1) * sw);
            circle.style.cursor = currentMode === 'pan' ? 'grab' : 'pointer';
            
            circle.addEventListener('mousedown', (e) => {
                if (e.button !== 0 || currentMode === 'pan') return;
                callbacks.onPointMousedown(cIndex, pIndex, e);
            });
            
            dom.pointsGroup.appendChild(circle);
        });
    });
}