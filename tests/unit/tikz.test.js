// TikZ export and import: the editor must read back everything it writes
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateTikzString, parseTikzToData, findUnsupported } from '../../js/tikz-parser.js';
import { pxToTikz } from '../../js/geometry.js';
import { curve, mark, markNodes, text, brace, atlas } from '../../tools/examples.js';

const STYLE = { dotSize: 3.5, tickLength: 6, labelSize: 'normalsize' };
const tikz = (curves, annotations = [], { bbox = null, scales = { s: 1, xs: 1, ys: 1 } } = {}) =>
    generateTikzString(curves, bbox, '', scales, STYLE, annotations, false);
const reexport = (text) => {
    const d = parseTikzToData(text);
    return generateTikzString(d.curves, d.bbox, '', { s: d.scale, xs: d.xscale, ys: d.yscale },
        { dotSize: d.dotSize, tickLength: d.tickLength, labelSize: d.labelSize }, d.annotations, false);
};
const body = (t) => t.split('\n').slice(1, -1).map(l => l.trim());
const tikzPts = (c) => c.pts.map(p => { const t = pxToTikz(p.x, p.y); return [t.x, t.y]; });

// Exports a picture, imports it and exports it again: both exports must agree, and the importer
// must find nothing it cannot read
function roundTrip(curves, annotations = []) {
    const first = tikz(curves, annotations);
    assert.deepEqual(findUnsupported(first), [], first);
    assert.equal(reexport(first), first);
    return first;
}

test('an open curve is written with curve through', () => {
    assert.deepEqual(body(tikz([curve([[0, 0], [1, 1], [2, 0]])])),
        ['\\draw[line width = 0.8] (0, 0) to[curve through={(1, 1)}] (2, 0);']);
});

test('a curve of two points is a plain "to"', () => {
    assert.deepEqual(body(tikz([curve([[0, 0], [2.5, -1]], { lw: null })])), ['\\draw (0, 0) to (2.5, -1);']);
});

test('closed and quick curves', () => {
    assert.deepEqual(body(tikz([curve([[0, 0], [2, 0], [1, 1.5]], { closed: true })])),
        ['\\draw[line width = 0.8] (0, 0) to[closed, curve through={(2, 0) (1, 1.5)}] (0, 0);']);
    assert.deepEqual(body(tikz([curve([[0, 0], [1, 1], [2, 0]], { quick: true })])),
        ['\\draw[line width = 0.8] (0, 0) to[quick curve through={(1, 1)}] (2, 0);']);
});

test('angles split a curve into parts, and the importer joins them again', () => {
    const c = curve([[0, 0], [1, 1], [2, 0], [3, 1]], { options: 'dashed, ->' });
    c.pts[0].outAngle = 45;
    c.pts[2].inAngle = 180; c.pts[2].outAngle = 0;
    const out = roundTrip([c]);
    assert.deepEqual(body(out), [
        '\\draw[line width = 0.8, dashed] (0, 0) to[out angle = 45, in angle = 180, curve through={(1, 1)}] (2, 0);',
        '\\draw[line width = 0.8, dashed, ->] (2, 0) to[out angle = 0, curve through={}] (3, 1);'
    ]);
    const back = parseTikzToData(out).curves;
    assert.equal(back.length, 1);
    assert.deepEqual(tikzPts(back[0]), [[0, 0], [1, 1], [2, 0], [3, 1]]);
    assert.equal(back[0].options, 'dashed, ->');
    assert.equal(back[0].pts[0].outAngle, 45);
    assert.equal(back[0].pts[2].inAngle, 180);
});

test('curves that only touch at an end stay separate if their style differs', () => {
    const out = roundTrip([curve([[0, 0], [2, 0]]), curve([[2, 0], [4, 1]], { lw: 1.6 })]);
    assert.equal(parseTikzToData(out).curves.length, 2);
});

test('picture options, the bounding box and line width keywords are read', () => {
    const d = parseTikzToData(`\\begin{tikzpicture}[scale=0.5, xscale=2, yscale=-1]
    \\useasboundingbox (-1,-2) rectangle (3,4);
    \\draw[very thick] (0, 0) to (1, 1);
\\end{tikzpicture}`);
    assert.equal(d.scale, 0.5); assert.equal(d.xscale, 2); assert.equal(d.yscale, -1);
    assert.deepEqual(pxToTikz(d.bbox.p1.x, d.bbox.p1.y), { x: -1, y: -2 });
    assert.deepEqual(pxToTikz(d.bbox.p2.x, d.bbox.p2.y), { x: 3, y: 4 });
    assert.equal(d.curves[0].lineWidth, 1.2);
});

test('the importer names what it cannot read', () => {
    const problems = findUnsupported(`\\begin{tikzpicture}[rotate=30]
    \\draw (0,0) circle (1);
    \\fill (1,1) rectangle (2,2);
    \\draw (0,0) -- (1,0) -- (1,1);
    \\draw (0,0) to[bend left] (1,1);
    \\draw (a) to (b);
\\end{tikzpicture}`);
    for (const p of ['picture option "rotate=30"', 'circle', '\\fill', 'straight segments (--), which would become one smooth curve',
        'option "bend left"', 'coordinates that are not plain numbers']) {
        assert.ok(problems.includes(p), `"${p}" missing in ${JSON.stringify(problems)}`);
    }
    assert.deepEqual(findUnsupported('\\begin{tikzpicture}\n    \\draw[red, dashed] (0, 0) to[curve through={(1, 1)}] (2, 0);\n\\end{tikzpicture}'), []);
    assert.deepEqual(findUnsupported('% \\draw (0,0) circle (1);'), []); // comments do not count
});

test('a \\draw that is no curve is skipped, without leaving a stray point', () => {
    const d = parseTikzToData('\\draw (0, 0) to (3, 1);\n\\draw (1, 1) circle (1);\n\\draw[fill] (4, 4);');
    assert.deepEqual(d.curves.map(tikzPts), [[[0, 0], [3, 1]]]);
    // A text without any curve still gives one empty curve to draw into
    assert.deepEqual(parseTikzToData('\\draw (1, 1) circle (1);').curves.map(c => c.pts.length), [0]);
});

test('dots, ticks and labels survive the round trip', () => {
    const c = curve([[0, 0], [2, 1], [4, 0]]);
    mark(c, 'dot', [1, 0.6], { label: '$x$' });
    mark(c, 'tick', [3, 0.6], { label: '$y$', labelAngle: 270, labelSize: 'small', labelDist: 2 });
    mark(c, 'label', [2, 1], { label: '$C$', labelAngle: 90, labelOpts: 'red' });
    const out = roundTrip([c]);
    const marks = parseTikzToData(out).curves[0].marks;
    assert.deepEqual(marks.map(m => [m.type, m.label]), [['dot', '$x$'], ['tick', '$y$'], ['label', '$C$']]);
    assert.equal(marks[1].labelSize, 'small');
    assert.equal(marks[1].labelDist, 2);
    assert.equal(marks[2].labelOpts, 'red');
});

test('a numbered series of ticks is one marking again after import', () => {
    const c = curve([[0, 0], [4, 0]]);
    mark(c, 'tick', [0.5, 0], { to: [3.5, 0], count: 4, label: '$p_#$', indexStart: 0, labelAngle: 270 });
    const out = roundTrip([c]);
    assert.deepEqual(out.match(/\{\$p_\d\$\}/g), ['{$p_0$}', '{$p_1$}', '{$p_2$}', '{$p_3$}']);
    assert.deepEqual(out.match(/at \([\d.]+, 0\)/g), ['at (0.5, 0)', 'at (1.5, 0)', 'at (2.5, 0)', 'at (3.5, 0)']);
    const [m] = parseTikzToData(out).curves[0].marks;
    assert.equal(m.count, 4); assert.equal(m.label, '$p_#$'); assert.equal(m.indexStart, 0);
});

test('node markings keep their link to the other branch', () => {
    const a = curve([[0, 0], [2, 2]]), b = curve([[0, 2], [2, 0]]);
    markNodes([a, b], { label: '$q$' });
    const out = roundTrip([a, b]);
    assert.ok(out.includes('\\node[hobby dot, label={[hobby label]90:{$q$}}] at (1, 1) {};'), out);
    const back = parseTikzToData(out).curves;
    const m = back[0].marks[0];
    assert.ok(m.node, 'the dot is recognised as a node marking');
    assert.equal(m.node.ci, 1);
});

test('free text, braces and the atlas survive the round trip', () => {
    const anns = [text(1, 2, '$\\cdots$', 'small'), text(3, 2, '$\\vdots$'), brace([0, -1], [4, -1], '$n$'),
        atlas(0, 3, [{ lw: 1.6, text: '$g=1$' }, { lw: 2.4, text: '$g=2$' }])];
    const out = roundTrip([curve([[0, 0], [4, 0]])], anns);
    const back = parseTikzToData(out).annotations;
    assert.deepEqual(back.map(a => a.type), ['text', 'text', 'brace', 'atlas']);
    assert.equal(back[0].text, '$\\cdots$'); assert.equal(back[0].labelSize, 'small');
    assert.equal(back[2].label, '$n$');
    assert.deepEqual(back[3].rows, [{ lw: 1.6, text: '$g=1$' }, { lw: 2.4, text: '$g=2$' }]);
    // A brace is a plain path, so the document needs no decorations library
    assert.ok(!out.includes('decorate'));
});

test('a label with # in the library export does not break \\newcommand', () => {
    const c = curve([[0, 0], [4, 0]]);
    mark(c, 'dot', [1, 0], { to: [3, 0], count: 2, label: '$p_#$' });
    const out = tikz([c]);
    const comment = out.split('\n').find(l => l.includes('% hobby mark'));
    assert.ok(comment && !comment.includes('#'), comment);
});
