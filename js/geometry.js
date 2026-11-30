import { solveTridiagonal, solveMatrix } from './math.js';

// --- Geometric Constants ---
export const SCALE = 50; 
export const ORIGIN_X = 200; 
export const ORIGIN_Y = 350; 

// --- Coordinate & Transformation Helpers ---
export function pxToTikz(px, py) { 
    return { 
        x: parseFloat(((px - ORIGIN_X) / SCALE).toFixed(4)), 
        y: parseFloat(((ORIGIN_Y - py) / SCALE).toFixed(4)) 
    }; 
}

export function tikzToPx(tx, ty) { 
    return { x: (parseFloat(tx) * SCALE) + ORIGIN_X, y: ORIGIN_Y - (parseFloat(ty) * SCALE) }; 
}

export function pxToTikzObj(px, py) { 
    return { x: parseFloat(((px - ORIGIN_X) / SCALE).toFixed(4)), y: parseFloat(((ORIGIN_Y - py) / SCALE).toFixed(4)) }; 
}

export function tikzToPxObj(tx, ty) { 
    return { x: (tx * SCALE) + ORIGIN_X, y: ORIGIN_Y - (ty * SCALE) }; 
}

export function tikzAngleToScreenRad(deg) { 
    return -(deg * Math.PI / 180); 
}

export function scalePt(p, scales) { 
    return { x: ORIGIN_X + (p.x - ORIGIN_X) * scales.sx, y: ORIGIN_Y - (ORIGIN_Y - p.y) * scales.sy }; 
}

export function unscalePt(p, scales) { 
    return { x: ORIGIN_X + (p.x - ORIGIN_X) / scales.sx, y: ORIGIN_Y - (ORIGIN_Y - p.y) / scales.sy }; 
}

export function snapPt(pt_unscaled, snapEnabled, snapStep) {
    if (!snapEnabled) return pt_unscaled;
    if (isNaN(snapStep) || snapStep <= 0) return pt_unscaled;
    let tx = Math.round(((pt_unscaled.x - ORIGIN_X) / SCALE) / snapStep) * snapStep;
    let ty = Math.round(((ORIGIN_Y - pt_unscaled.y) / SCALE) / snapStep) * snapStep;
    return { x: (tx * SCALE) + ORIGIN_X, y: ORIGIN_Y - (ty * SCALE) };
}

export function distToSegmentSquared(p, v, w) {
    let l2 = (v.x - w.x)**2 + (v.y - w.y)**2;
    if (l2 === 0) return (p.x - v.x)**2 + (p.y - v.y)**2;
    let t = ((p.x - v.x) * (w.x - v.x) + (p.y - v.y) * (w.y - v.y)) / l2;
    t = Math.max(0, Math.min(1, t));
    return (p.x - (v.x + t * (w.x - v.x)))**2 + (p.y - (v.y + t * (w.y - v.y)))**2;
}

// --- Core Algorithm: Hobby Algorithm to Bézier Segments ---
export function computeCurveSegments(curve) {
    let workingPts = curve.pts.map(p => ({...p}));
    let hasAnyAngles = workingPts.some(p => (p.inAngle !== null || p.outAngle !== null || p.split) && !curve.isQuick);
    let isCyclic = curve.isClosed && workingPts.length > 2 && !hasAnyAngles;

    if (curve.isClosed && hasAnyAngles) {
        workingPts.push({ ...workingPts[0], outAngle: null }); 
    } else if (curve.isClosed) {
        let dx = workingPts[workingPts.length-1].x - workingPts[0].x, dy = workingPts[workingPts.length-1].y - workingPts[0].y;
        if (Math.sqrt(dx*dx + dy*dy) < 0.1) workingPts.pop();
    }

    let segments = [];

    if (isCyclic) {
        let n_segs = workingPts.length;
        let d = new Array(n_segs), w = new Array(n_segs);
        for(let i=0; i<n_segs; i++) {
            let next_i = (i+1) % n_segs;
            let dx = workingPts[next_i].x - workingPts[i].x, dy = workingPts[next_i].y - workingPts[i].y;
            d[i] = Math.sqrt(dx*dx + dy*dy); w[i] = Math.atan2(dy, dx);
            if (i > 0) { 
                let diff = w[i] - w[i-1];
                while (diff >= Math.PI) diff -= 2 * Math.PI; 
                while (diff < -Math.PI) diff += 2 * Math.PI; 
                if (Math.abs(Math.abs(diff) - Math.PI) < 1e-5) {
                    let prevDiff = i > 1 ? (w[i-1] - w[i-2]) : 0;
                    diff = prevDiff >= 0 ? Math.PI : -Math.PI;
                }
                w[i] = w[i-1] + diff;
            }
        }
        let psi = new Array(n_segs);
        let diff0 = w[0] - w[n_segs-1];
        while(diff0 >= Math.PI) diff0 -= 2*Math.PI; while(diff0 < -Math.PI) diff0 += 2*Math.PI;
        if (Math.abs(Math.abs(diff0) - Math.PI) < 1e-5) {
            let prevDiff = w[n_segs-1] - w[n_segs-2];
            diff0 = prevDiff >= 0 ? Math.PI : -Math.PI;
        }
        psi[0] = diff0;
        for(let i=1; i<n_segs; i++) psi[i] = w[i] - w[i-1];
        
        let matrix = Array.from({length: n_segs}, () => new Array(n_segs).fill(0));
        let D = new Array(n_segs).fill(0);
        for(let k=0; k<n_segs; k++) {
            let prev = (k - 1 + n_segs) % n_segs, next = (k + 1) % n_segs;
            matrix[k][prev] = d[k]; matrix[k][k] = 2 * (d[prev] + d[k]); matrix[k][next] = d[prev];
            D[k] = -2 * d[k] * psi[k] - d[prev] * psi[next];
        }
        
        let theta = solveMatrix(matrix, D), phi = new Array(n_segs).fill(0);
        for(let k=0; k<n_segs; k++) phi[k] = -psi[k] - theta[k];

        for(let i=0; i<n_segs; i++) {
            let next_i = (i+1)%n_segs;
            let t = theta[i], p = phi[next_i];
            while(t >= Math.PI) t -= 2*Math.PI; while(t < -Math.PI) t += 2*Math.PI;
            while(p >= Math.PI) p -= 2*Math.PI; while(p < -Math.PI) p += 2*Math.PI;

            let st = Math.sin(t), ct = Math.cos(t), sp = Math.sin(p), cp = Math.cos(p);
            let alpha = Math.SQRT2 * (st - sp/16) * (sp - st/16) * (ct - cp);
            let rho = (2 + alpha) / (1 + ((Math.sqrt(5)-1)/2)*ct + ((3-Math.sqrt(5))/2)*cp);
            let sig = (2 - alpha) / (1 + ((Math.sqrt(5)-1)/2)*cp + ((3-Math.sqrt(5))/2)*ct);
            
            let L1 = (d[i] * rho) / 3, L2 = (d[i] * sig) / 3;
            let cp1 = { x: workingPts[i].x + L1 * Math.cos(w[i] + t), y: workingPts[i].y + L1 * Math.sin(w[i] + t) };
            let cp2 = { x: workingPts[next_i].x - L2 * Math.cos(w[i] - p), y: workingPts[next_i].y - L2 * Math.sin(w[i] - p) };
            segments.push({ p0: workingPts[i], p1: cp1, p2: cp2, p3: workingPts[next_i], isSplit: i === 0 });
        }
    } else {
        let subCurves = [];
        let currPts = [workingPts[0]];
        let currentFOut = workingPts[0].outAngle !== null && !curve.isQuick ? tikzAngleToScreenRad(workingPts[0].outAngle) : null;

        for (let i = 1; i < workingPts.length - 1; i++) {
            currPts.push(workingPts[i]);
            if ((workingPts[i].inAngle !== null || workingPts[i].outAngle !== null || workingPts[i].split) && !curve.isQuick) {
                let currentFIn = workingPts[i].inAngle !== null ? tikzAngleToScreenRad(workingPts[i].inAngle + 180) : null;
                subCurves.push({ pts: currPts, fOut: currentFOut, fIn: currentFIn });
                currPts = [workingPts[i]];
                currentFOut = workingPts[i].outAngle !== null ? tikzAngleToScreenRad(workingPts[i].outAngle) : null;
            }
        }
        currPts.push(workingPts[workingPts.length - 1]);
        
        let finalFIn = workingPts[workingPts.length - 1].inAngle !== null && !curve.isQuick ? tikzAngleToScreenRad(workingPts[workingPts.length - 1].inAngle + 180) : null;
        subCurves.push({ pts: currPts, fOut: currentFOut, fIn: finalFIn });

        for (let sub of subCurves) {
            let pts = sub.pts;
            let n_segs = pts.length - 1;
            if (n_segs < 1) continue;
            let d = new Array(n_segs), w = new Array(n_segs);
            for(let i=0; i<n_segs; i++) {
                let dx = pts[i+1].x - pts[i].x, dy = pts[i+1].y - pts[i].y;
                d[i] = Math.sqrt(dx*dx + dy*dy); w[i] = Math.atan2(dy, dx);
                if (i > 0) { 
                    let diff = w[i] - w[i-1];
                    while (diff >= Math.PI) diff -= 2 * Math.PI; 
                    while (diff < -Math.PI) diff += 2 * Math.PI; 
                    if (Math.abs(Math.abs(diff) - Math.PI) < 1e-5) {
                        let prevDiff = i > 1 ? (w[i-1] - w[i-2]) : 0;
                        diff = prevDiff >= 0 ? Math.PI : -Math.PI;
                    }
                    w[i] = w[i-1] + diff;
                }
            }
            let psi = new Array(n_segs);
            for(let i=1; i<n_segs; i++) psi[i] = w[i] - w[i-1];

            let theta = new Array(n_segs).fill(0), phi = new Array(n_segs+1).fill(0);
            let effFOut = curve.isQuick ? null : sub.fOut;
            let effFIn  = curve.isQuick ? null : sub.fIn;

            if (n_segs === 1) {
                if (effFOut !== null) theta[0] = effFOut - w[0];
                if (effFIn !== null) phi[1] = w[0] - effFIn;
                if (effFOut !== null && effFIn === null) phi[1] = theta[0];
                if (effFIn !== null && effFOut === null) theta[0] = phi[1];
            } else if (curve.isQuick) {
                theta[1] = -psi[1] * d[1] / (d[0] + d[1]); theta[0] = -psi[1] - theta[1];
                phi[1] = theta[0]; phi[2] = theta[1];
                for (let i = 1; i < n_segs - 1; i++) {
                    let t_next = -(2 * psi[i+1] + theta[i]) * d[i+1] / (2 * d[i+1] + d[i]);
                    phi[i+1] = -psi[i+1] - t_next; theta[i+1] = t_next; phi[i+2] = t_next;
                }
            } else {
                let A = new Array(n_segs).fill(0), B = new Array(n_segs).fill(0);
                let C = new Array(n_segs).fill(0), D = new Array(n_segs).fill(0);

                if (effFOut !== null) {
                    B[0] = 1; C[0] = 0;
                    let w0_adj = effFOut - w[0]; while(w0_adj >= Math.PI) w0_adj -= 2*Math.PI; while(w0_adj < -Math.PI) w0_adj += 2*Math.PI;
                    D[0] = w0_adj;
                } else { B[0] = 3; C[0] = 3; D[0] = -3 * psi[1]; }

                for(let i=1; i<n_segs-1; i++) {
                    A[i] = d[i]; B[i] = 2 * (d[i-1] + d[i]); C[i] = d[i-1]; D[i] = -2 * d[i] * psi[i] - d[i-1] * psi[i+1];
                }

                if (effFIn !== null) {
                    let wn_adj = w[n_segs-1] - effFIn; 
                    while(wn_adj >= Math.PI) wn_adj -= 2*Math.PI; while(wn_adj < -Math.PI) wn_adj += 2*Math.PI;
                    A[n_segs-1] = d[n_segs-1]; 
                    B[n_segs-1] = 2 * d[n_segs-1] + 2 * d[n_segs-2]; 
                    C[n_segs-1] = 0; 
                    D[n_segs-1] = -2 * d[n_segs-1] * psi[n_segs-1] + d[n_segs-2] * wn_adj; 
                } else {
                    A[n_segs-1] = d[n_segs-1]; B[n_segs-1] = 2 * d[n_segs-1] + d[n_segs-2]; C[n_segs-1] = 0; D[n_segs-1] = -2 * d[n_segs-1] * psi[n_segs-1];
                }

                theta = solveTridiagonal(A, B, C, D);
                for(let i=1; i<n_segs; i++) phi[i] = -psi[i] - theta[i];

                if (effFIn !== null) {
                    let wn_adj = w[n_segs-1] - effFIn; 
                    while(wn_adj >= Math.PI) wn_adj -= 2*Math.PI; while(wn_adj < -Math.PI) wn_adj += 2*Math.PI;
                    phi[n_segs] = wn_adj;
                } else phi[n_segs] = theta[n_segs-1];
            }

            for(let i=0; i<n_segs; i++) {
                let t = theta[i], p = phi[i+1];
                while(t >= Math.PI) t -= 2*Math.PI; while(t < -Math.PI) t += 2*Math.PI;
                while(p >= Math.PI) p -= 2*Math.PI; while(p < -Math.PI) p += 2*Math.PI;

                let st = Math.sin(t), ct = Math.cos(t), sp = Math.sin(p), cp = Math.cos(p);
                let alpha = Math.SQRT2 * (st - sp/16) * (sp - st/16) * (ct - cp);
                let rho = (2 + alpha) / (1 + ((Math.sqrt(5)-1)/2)*ct + ((3-Math.sqrt(5))/2)*cp);
                let sig = (2 - alpha) / (1 + ((Math.sqrt(5)-1)/2)*cp + ((3-Math.sqrt(5))/2)*ct);

                let L1 = (d[i] * rho) / 3, L2 = (d[i] * sig) / 3;
                let cp1 = { x: pts[i].x + L1 * Math.cos(w[i] + t), y: pts[i].y + L1 * Math.sin(w[i] + t) };
                let cp2 = { x: pts[i+1].x - L2 * Math.cos(w[i] - p), y: pts[i+1].y - L2 * Math.sin(w[i] - p) };

                segments.push({ p0: pts[i], p1: cp1, p2: cp2, p3: pts[i+1], isSplit: i === 0 });
            }
        }
    }
    return segments;
}

// --- Physical Bounding Box Calculation ---
export function computeTikzBBox(curvesArr, s, xs, ys, userPad) {
    if (!curvesArr || !curvesArr.some(c => c.pts.length >= 2)) return null;

    if (isNaN(s) || s === 0) s = 0.001;
    if (isNaN(xs) || xs === 0) xs = 0.001;
    if (isNaN(ys) || ys === 0) ys = 0.001;
    
    let scaleX = Math.abs(s * xs);
    let scaleY = Math.abs(s * ys);

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;

    curvesArr.forEach(curve => {
        if (curve.pts.length < 2) return;
        let segments = computeCurveSegments(curve);
        let baseLw = curve.lineWidth !== null ? curve.lineWidth : 0.4; 
        
        let radiusCm = (baseLw / 2) / 28.34645; 

        let tikzSegments = segments.map(seg => ({
            p0: pxToTikzObj(seg.p0.x, seg.p0.y),
            p1: pxToTikzObj(seg.p1.x, seg.p1.y),
            p2: pxToTikzObj(seg.p2.x, seg.p2.y),
            p3: pxToTikzObj(seg.p3.x, seg.p3.y)
        }));

        let steps = 50;
        tikzSegments.forEach(seg => {
            for (let i = 0; i <= steps; i++) {
                let t = i / steps;
                let mt = 1 - t;
                
                let x = mt*mt*mt*seg.p0.x + 3*mt*mt*t*seg.p1.x + 3*mt*t*t*seg.p2.x + t*t*t*seg.p3.x;
                let y = mt*mt*mt*seg.p0.y + 3*mt*mt*t*seg.p1.y + 3*mt*t*t*seg.p2.y + t*t*t*seg.p3.y;
                
                let dx = 3*mt*mt*(seg.p1.x - seg.p0.x) + 6*mt*t*(seg.p2.x - seg.p1.x) + 3*t*t*(seg.p3.x - seg.p2.x);
                let dy = 3*mt*mt*(seg.p1.y - seg.p0.y) + 6*mt*t*(seg.p2.y - seg.p1.y) + 3*t*t*(seg.p3.y - seg.p2.y);
                
                let dx_phys = dx * scaleX;
                let dy_phys = dy * scaleY;
                let length = Math.sqrt(dx_phys*dx_phys + dy_phys*dy_phys); 
                
                let nx_phys = 0, ny_phys = 0;
                if (length > 1e-6) {
                    nx_phys = -dy_phys / length;
                    ny_phys = dx_phys / length;
                }
                
                let offX_coord = (nx_phys * radiusCm) / scaleX;
                let offY_coord = (ny_phys * radiusCm) / scaleY;
                
                let x1 = x + offX_coord, y1 = y + offY_coord;
                let x2 = x - offX_coord, y2 = y - offY_coord;
                
                if (x1 < minX) minX = x1; if (x1 > maxX) maxX = x1;
                if (y1 < minY) minY = y1; if (y1 > maxY) maxY = y1;
                if (x2 < minX) minX = x2; if (x2 > maxX) maxX = x2;
                if (y2 < minY) minY = y2; if (y2 > maxY) maxY = y2;
            }
        });

        curve.pts.forEach(p => {
            if (p.connected) {
                let tPt = pxToTikzObj(p.x, p.y);
                let offX = radiusCm / scaleX;
                let offY = radiusCm / scaleY;
                if (tPt.x - offX < minX) minX = tPt.x - offX;
                if (tPt.x + offX > maxX) maxX = tPt.x + offX;
                if (tPt.y - offY < minY) minY = tPt.y - offY;
                if (tPt.y + offY > maxY) maxY = tPt.y + offY;
            }
        });
    });

    if (minX === Infinity) return null;

    minX -= userPad; maxX += userPad;
    minY -= userPad; maxY += userPad;

    return { minX, maxX, minY, maxY };
}

// A finger is much less precise than a mouse pointer
export const IS_COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** Size of one on-screen unit for handles and hit areas, in picture coordinates. */
export function screenUnit(vbWidth) {
    const width = (typeof document !== 'undefined' && document.getElementById('workspace')?.clientWidth) || 850;
    return vbWidth / Math.min(850, width) * (IS_COARSE ? 1.4 : 1);
}
