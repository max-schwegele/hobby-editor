// Markings on curves, node detection, the Select tool's operations and automatic boxes
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGeometry, pointAt, expandMark, arcAt, substituteIndex, seriesLabel, hasIndexPlaceholder, findNodes,
    nodeAutoAngle, trackNodeMarks, withMarksKept, newMark } from '../../js/marks.js';
import { cloneCurves, deleteCurves, moveCurves, mirrorAtX, mirrorAtY, rotateCurves } from '../../js/selection.js';
import { autoBox, maxBox } from '../../js/bbox.js';
import { pxToTikz, tikzToPx } from '../../js/geometry.js';
import { curve, mark, markNodes, picture, text } from '../../tools/examples.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} is not close to ${b}`);
const tikzAt = (c, u) => { const p = pointAt(buildGeometry(c), u); return pxToTikz(p.x, p.y); };
const tikzPts = (c) => c.pts.map(p => { const t = pxToTikz(p.x, p.y); return [t.x, t.y]; });

test('the running number of a label', () => {
    assert.equal(substituteIndex('$p_#$', 3), '$p_3$');
    assert.equal(substituteIndex('$p_#$', 10), '$p_{10}$'); // p_{10}, not p_10
    assert.equal(substituteIndex('$\\#p_#$', 2), '$\\#p_2$'); // \# is a literal #
    assert.ok(hasIndexPlaceholder('$q_#$'));
    assert.ok(!hasIndexPlaceholder('$\\#$'));
    assert.equal(seriesLabel({ label: '$p_#$', indexStart: 0 }, 2), '$p_2$');
    assert.equal(seriesLabel({ label: '' }, 2), '');
});

test('a series spreads its copies evenly by arc length', () => {
    const c = curve([[0, 0], [1, 1.5], [4, 0]]);
    const m = mark(c, 'tick', [0.2, 0.3], { to: [3.6, 0.3], count: 5 });
    const geo = buildGeometry(c);
    const s = expandMark(geo, m).map(u => arcAt(geo, u));
    assert.equal(s.length, 5);
    for (let i = 2; i < s.length; i++) close(s[i] - s[i - 1], s[1] - s[0], 1e-3);
});

test('a series on a closed curve can go once around it', () => {
    const c = curve([[0, 0], [2, 0], [2, 2], [0, 2]], { closed: true });
    const m = newMark('dot', 0.5); m.u2 = 0.5; m.count = 4;
    const geo = buildGeometry(c);
    const s = expandMark(geo, m).map(u => arcAt(geo, u));
    assert.equal(s.length, 4);
    s.slice(1).forEach((v, i) => close(((v - s[i]) % geo.total + geo.total) % geo.total, geo.total / 4, 1e-3));
});

test('markings stay where they are on the paper when a point is moved', () => {
    const c = curve([[0, 0], [2, 0], [4, 0]]);
    mark(c, 'dot', [3, 0]);
    withMarksKept(c, () => { c.pts[2] = { ...c.pts[2], ...tikzToPx(6, 0) }; }); // stretch the line
    const p = tikzAt(c, c.marks[0].u);
    close(p.x, 3, 1e-3); close(p.y, 0, 1e-3);
});

test('crossings are found: between curves, of a curve with itself, but not where curves only meet', () => {
    const x = [curve([[0, 0], [2, 2]]), curve([[0, 2], [2, 0]])];
    const nodes = findNodes(x, x.map(c => buildGeometry(c)));
    assert.equal(nodes.length, 1);
    assert.deepEqual(pxToTikz(nodes[0].x, nodes[0].y), { x: 1, y: 1 });

    const loop = [curve([[0, -0.4], [2.2, 1.0], [3.2, 0.5], [2.4, -0.2], [0, 1.4]])];
    const self = findNodes(loop, loop.map(c => buildGeometry(c)));
    assert.equal(self.length, 1);
    assert.equal(self[0].a.ci, 0); assert.equal(self[0].b.ci, 0);

    const ends = [curve([[0, 0], [1, 1]]), curve([[1, 1], [2, 0]])]; // an end point is not a node
    assert.equal(findNodes(ends, ends.map(c => buildGeometry(c))).length, 0);
});

test('a node label goes into the widest gap between the branches', () => {
    // Branches at 0, 30, 180 and 210 degrees: the widest gaps are around 105 and 285
    const a = nodeAutoAngle(0, 30);
    assert.ok(a === 105 || a === 285, String(a));
});

test('node markings follow the crossing when a curve moves', () => {
    const cs = [curve([[0, 0], [2, 2]]), curve([[0, 2], [2, 0]])];
    markNodes(cs);
    moveCurves(cs, [1], 0.5, 0); // the second line moves right: the crossing moves to (1.25, 1.25)
    trackNodeMarks(cs, { sx: 1, sy: 1 });
    const m = cs[0].marks[0];
    assert.equal(m.node.lost, false);
    const p = tikzAt(cs[0], m.u);
    close(p.x, 1.25, 1e-3); close(p.y, 1.25, 1e-3);

    moveCurves(cs, [1], 10, 0); // no crossing any more: the marking is flagged and stays
    trackNodeMarks(cs, { sx: 1, sy: 1 });
    assert.equal(m.node.lost, true);
});

test('moving, mirroring and rotating curves', () => {
    const cs = [curve([[0, 0], [1, 2], [3, 1]])];
    moveCurves(cs, [0], 1, -0.5);
    assert.deepEqual(tikzPts(cs[0]), [[1, -0.5], [2, 1.5], [4, 0.5]]);

    mirrorAtX(cs, [0], 0); // left and right swap; the curve is reversed, so it is drawn from the same end
    assert.deepEqual(tikzPts(cs[0]), [[-4, 0.5], [-2, 1.5], [-1, -0.5]]);
    mirrorAtX(cs, [0], 0);
    assert.deepEqual(tikzPts(cs[0]), [[1, -0.5], [2, 1.5], [4, 0.5]]);

    mirrorAtY(cs, [0], 1); // at y = 1
    assert.deepEqual(tikzPts(cs[0]), [[4, 1.5], [2, 0.5], [1, 2.5]]);

    const r = [curve([[1, 0], [2, 0]])];
    rotateCurves(r, [0], 90, 0, 0);
    assert.deepEqual(tikzPts(r[0]), [[0, 1], [0, 2]]);
});

test('mirroring keeps arrow tips and markings in place', () => {
    const c = curve([[0, 0], [1, 1], [2, 0]], { options: '->' });
    mark(c, 'dot', [0.5, 0.7]);
    const before = tikzAt(c, c.marks[0].u);
    mirrorAtX([c], [0], 1); // the picture is symmetric about x = 1
    const after = tikzAt(c, c.marks[0].u);
    close(after.x, 2 - before.x, 1e-6); close(after.y, before.y, 1e-6);
    // The tip was at (2, 0), whose mirror image (0, 0) is now the first point of the reversed curve
    assert.equal(c.options, '<-');
});

test('copies and deletions keep node links consistent', () => {
    const cs = [curve([[0, 0], [2, 2]]), curve([[0, 2], [2, 0]]), curve([[5, 0], [6, 0]])];
    markNodes(cs);
    const owner = cs.findIndex(c => c.marks.length);
    const copies = cloneCurves(cs, [0, 1], cs.length);
    assert.equal(copies[owner].marks[0].node.ci, cs.length + (1 - owner)); // points to the copy of the partner
    const lone = cloneCurves(cs, [owner], cs.length);
    assert.equal(lone[0].marks[0].node, null); // partner not copied: a plain marking

    deleteCurves(cs, [2]);
    assert.equal(cs.length, 2);
    deleteCurves(cs, [1 - owner]);
    assert.equal(cs[0].marks[0].node, null);
});

test('the automatic box surrounds curves, labels and text, plus the padding', () => {
    const c = curve([[0, 0], [4, 0]]);
    mark(c, 'dot', [2, 0], { label: '$p$', labelAngle: 90 });
    const tab = picture('t', [c], [text(2, -1, '$\\cdots$')]);
    const b = autoBox(tab);
    assert.ok(b.minX <= 0 && b.maxX >= 4, JSON.stringify(b));
    assert.ok(b.maxY > 0.3, 'the label above the dot is inside');
    assert.ok(b.minY < -1, 'the text below is inside');
    const p = autoBox(tab, 0.5);
    close(p.minX, b.minX - 0.5); close(p.maxY, b.maxY + 0.5);
    // With scale 2, the padding is still 0.5 cm on paper
    const q = autoBox({ ...tab, scale: 2 }, 0.5);
    const q0 = autoBox({ ...tab, scale: 2 }, 0);
    close(q.maxX - q0.maxX, 0.25);
});

test('Max-Box gives every picture of the library the same size on paper', () => {
    const small = picture('s', [curve([[0, 0], [1, 0.5]])]);
    const big = picture('b', [curve([[0, 0], [5, 3]])]);
    const tabs = [small, big];
    const a = maxBox(small, tabs), b = maxBox(big, tabs);
    close(a.maxX - a.minX, b.maxX - b.minX); close(a.maxY - a.minY, b.maxY - b.minY);
});
