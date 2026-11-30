// Coordinates, the linear solvers behind Hobby's algorithm, and the free TikZ options of a curve
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pxToTikz, tikzToPx, snapPt, computeCurveSegments, scalePt, unscalePt } from '../../js/geometry.js';
import { solveTridiagonal, solveMatrix } from '../../js/math.js';
import { splitOptions, findArrow, withoutArrow, partOptions, joinArrows, continues, reverseArrow, dashPattern } from '../../js/curve-options.js';
import { curve } from '../../tools/examples.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} is not close to ${b}`);

test('TikZ coordinates and editor coordinates convert back and forth', () => {
    for (const [x, y] of [[0, 0], [1.5, -2.25], [-3.1416, 7]]) {
        const p = tikzToPx(x, y);
        assert.deepEqual(pxToTikz(p.x, p.y), { x, y });
    }
    // y points up in TikZ and down on the screen
    assert.ok(tikzToPx(0, 1).y < tikzToPx(0, 0).y);
});

test('points snap to the grid step', () => {
    const p = snapPt(tikzToPx(0.74, -0.26), true, 0.5);
    assert.deepEqual(pxToTikz(p.x, p.y), { x: 0.5, y: -0.5 });
    const free = tikzToPx(0.74, -0.26);
    assert.deepEqual(snapPt(free, false, 0.5), free);
    assert.deepEqual(snapPt(free, true, 0), free); // an invalid step does not snap
});

test('picture scaling is undone exactly', () => {
    const p = { x: 321, y: 123 }, s = { sx: 0.4, sy: 2.5 };
    const q = unscalePt(scalePt(p, s), s);
    close(q.x, p.x); close(q.y, p.y);
});

test('the tridiagonal solver solves a known system', () => {
    // [2 1 0; 1 2 1; 0 1 2] x = [4 8 8]  =>  x = [1 2 3]
    const x = solveTridiagonal([0, 1, 1], [2, 2, 2], [1, 1, 0], [4, 8, 8]);
    [1, 2, 3].forEach((v, i) => close(x[i], v));
});

test('the general solver solves a known system that needs pivoting', () => {
    const x = solveMatrix([[0, 1, 1], [2, 0, 1], [1, 1, 0]], [5, 5, 3]); // x = [1 2 3]
    [1, 2, 3].forEach((v, i) => close(x[i], v));
});

test('a Hobby curve passes through its points', () => {
    const c = curve([[0, 0], [1, 1], [2.5, 0.5], [3, -1]]);
    const segs = computeCurveSegments(c);
    assert.equal(segs.length, 3);
    segs.forEach((s, i) => {
        close(s.p0.x, c.pts[i].x); close(s.p0.y, c.pts[i].y);
        close(s.p3.x, c.pts[i + 1].x); close(s.p3.y, c.pts[i + 1].y);
    });
});

test('a closed Hobby curve gets one segment per point and closes up', () => {
    const c = curve([[0, 0], [2, 0], [1, 1.5]], { closed: true });
    const segs = computeCurveSegments(c);
    assert.equal(segs.length, 3);
    close(segs[2].p3.x, c.pts[0].x); close(segs[2].p3.y, c.pts[0].y);
});

test('points on a line give a straight curve', () => {
    const c = curve([[0, 1], [1, 1], [3, 1]]);
    computeCurveSegments(c).forEach(s => [s.p0, s.p1, s.p2, s.p3].forEach(p => close(p.y, c.pts[0].y, 1e-6)));
});

test('given angles are respected, with the meaning they have in the hobby package', () => {
    // Like TikZ's in=, hobby's "in angle" is the direction in which the curve comes from: checked with
    // pdflatex, out angle=90 and in angle=-90 from (0,0) to (2,0) draw an S that arrives from below
    const c = curve([[0, 0], [2, 0]]);
    c.pts[0].outAngle = 90; c.pts[1].inAngle = -90;
    const [s] = computeCurveSegments(c);
    close(s.p1.x, s.p0.x, 1e-6); assert.ok(s.p1.y < s.p0.y);   // leaves upwards (screen y points down)
    close(s.p2.x, s.p3.x, 1e-6); assert.ok(s.p2.y > s.p3.y);   // comes in from below
});

test('options split at top-level commas only', () => {
    assert.deepEqual(splitOptions('dashed, red, dash pattern={on 2pt off 1pt}, -{Stealth[length=3mm, width=2mm]}'),
        ['dashed', 'red', 'dash pattern={on 2pt off 1pt}', '-{Stealth[length=3mm, width=2mm]}']);
    assert.deepEqual(splitOptions(''), []);
    assert.deepEqual(splitOptions(undefined), []);
});

test('arrow tips are recognised, also with arrows.meta syntax', () => {
    assert.deepEqual(findArrow('dashed, ->'), { start: '', end: '>' });
    assert.deepEqual(findArrow('<->'), { start: '<', end: '>' });
    assert.deepEqual(findArrow('-{Stealth[length=3mm]}'), { start: '', end: '{Stealth[length=3mm]}' });
    assert.deepEqual(findArrow('|-latex'), { start: '|', end: 'latex' });
    assert.equal(findArrow('dashed, red'), null);
    assert.equal(findArrow('draw=blue!50-red'), null); // a hyphen in a colour is not an arrow
    assert.equal(withoutArrow('dashed, ->, red'), 'dashed, red');
});

test('a curve exported in several parts has its tips only at its very ends', () => {
    assert.equal(partOptions('dashed, <->', true, false), 'dashed, <-');
    assert.equal(partOptions('dashed, <->', false, true), 'dashed, ->');
    assert.equal(partOptions('dashed, <->', false, false), 'dashed');
    assert.equal(partOptions('dashed, <->', true, true), 'dashed, <->');
    assert.equal(partOptions('', true, false), '');
    // ... and the importer joins them again
    assert.ok(continues('dashed, <-', 'dashed, ->'));
    assert.ok(!continues('dashed', 'red'));
    assert.ok(!continues('dashed, ->', 'dashed')); // a tip in the middle ends the curve
    assert.equal(joinArrows('dashed, <-', 'dashed, ->'), 'dashed, <->');
});

test('reversing a curve keeps its tips where they were', () => {
    assert.equal(reverseArrow('->'), '<-');
    assert.equal(reverseArrow('red, |->'), 'red, <-|');
    assert.equal(reverseArrow('dashed'), 'dashed');
});

test('dash patterns of the preview follow TikZ', () => {
    assert.deepEqual(dashPattern('dashed', 0.8), [3, 3]);
    assert.deepEqual(dashPattern('densely dotted', 0.8), [0.8, 1]);
    assert.deepEqual(dashPattern('dash pattern=on 2pt off 1pt on 4pt off 1pt', 0.8), [2, 1, 4, 1]);
    assert.equal(dashPattern('dashed, solid', 0.8), null); // the last one counts
    assert.equal(dashPattern('red', 0.8), null);
});
