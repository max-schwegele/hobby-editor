/**
 * examples.js
 * The example gallery of the README: a few invented pictures of semistable curves with markings,
 * built with the editor's own modules, so that they look exactly as if they had been drawn by hand.
 *
 *   node tools/examples.js     writes examples/gallery.tex and the gallery section of README.md
 *
 * The permalinks point to the public editor (PUBLIC_URL). Run "npm run screenshots" for the pictures.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { tikzToPx, tikzToPxObj } from '../js/geometry.js';
import { buildGeometry, projectToCurve, newMark, findNodes, nodeLink, pointAt } from '../js/marks.js';
import { newText, newBrace, newAtlas } from '../js/annotations.js';
import { cloneCurves, moveCurves, mirrorAtY } from '../js/selection.js';
import { generateTikzString } from '../js/tikz-parser.js';
import { boxForMode } from '../js/bbox.js';
import { DEFAULTS } from '../js/defaults.js';

export const PUBLIC_URL = 'https://max-schwegele.github.io/hobby-editor/';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// --- Building blocks, in TikZ coordinates (cm) ---

const point = (x, y) => ({ ...tikzToPx(x, y), outAngle: null, inAngle: null, syncAngles: false, connected: false, split: false });

export function curve(points, { lw = DEFAULTS.lineWidth, closed = false, quick = false, options = '' } = {}) {
    return { pts: points.map(([x, y]) => point(x, y)), isQuick: quick, isClosed: closed, lineWidth: lw, options, marks: [] };
}

const paramAt = (c, [x, y]) => projectToCurve(buildGeometry(c), tikzToPx(x, y)).u;

// A dot, tick or label at the point of the curve closest to `at`; with `to`, a series up to there
export function mark(c, type, at, { to = null, count = 1, ...extra } = {}) {
    const m = newMark(type, paramAt(c, at));
    if (to) { m.u2 = paramAt(c, to); m.count = count; }
    Object.assign(m, extra);
    c.marks.push(m);
    return m;
}

// Marks every crossing of the picture, numbered from left to right like "Mark all" of the Node tool
export function markNodes(curves, { type = 'dot', label = '', start = 1 } = {}) {
    const geos = curves.map(c => buildGeometry(c));
    findNodes(curves, geos)
        .sort((p, q) => (p.x - q.x) || (p.y - q.y))
        .forEach((n, k) => {
            const m = newMark(type, n.a.u);
            m.node = nodeLink(n.b.ci, n.b.u, n);
            m.label = label;
            m.indexStart = start + k;
            curves[n.a.ci].marks.push(m);
        });
}

const at = (x, y) => tikzToPxObj(x, y);
export const text = (x, y, t, labelSize = null) => ({ ...newText(at(x, y).x, at(x, y).y, t), labelSize });
export const brace = ([x0, y0], [x1, y1], label, labelSize = 'small') => {
    const a = at(x0, y0), b = at(x1, y1);
    return { ...newBrace(a.x, a.y, b.x, b.y), label, labelSize };
};
export const atlas = (x, y, rows) => newAtlas(at(x, y).x, at(x, y).y, rows);

export function picture(name, curves, annotations = [], settings = {}) {
    return {
        name, curves, annotations, bbox: null, bboxMode: 'auto',
        scale: 1, xscale: 1, yscale: 1,
        dotSize: DEFAULTS.marks.dotSize, tickLength: DEFAULTS.marks.tickLength, labelSize: DEFAULTS.marks.labelSize,
        latex: '', ...settings
    };
}

// --- The pictures ---

// A genus 1 component (thick) with two rational tails, each carrying two marked points: a point of M_{1,4}-bar
function stableCurve() {
    const e = curve([[0, 0], [2, 0.3], [4, -0.2], [6, 0.1]], { lw: 1.6 });
    const t1 = curve([[0.9, -0.9], [1.3, 0.4], [1.2, 2.2]]);
    const t2 = curve([[4.9, -0.9], [4.6, 0.4], [4.8, 2.2]]);
    mark(t1, 'tick', [1.3, 1.1], { to: [1.25, 1.9], count: 2, label: '$p_#$', indexStart: 1, labelAngle: 180 });
    mark(t2, 'tick', [4.65, 1.1], { to: [4.75, 1.9], count: 2, label: '$p_#$', indexStart: 3, labelAngle: 0 });
    markNodes([e, t1, t2]);
    return picture('stable-curve', [e, t1, t2], [atlas(2.3, 1.9, [{ lw: 1.6, text: '$g=1$' }])]);
}

// An irreducible rational curve with one node: the boundary point of M_{1,1}-bar
function nodalCubic() {
    const c = curve([[0, -0.4], [2.2, 1.0], [3.2, 0.5], [2.4, -0.2], [0, 1.4]]);
    mark(c, 'tick', [3.2, 0.5], { label: '$p$', labelAngle: 0 });
    markNodes([c], { label: '$q$' });
    return picture('nodal-cubic', [c]);
}

// A comb: a genus 2 spine with n rational teeth, two marked points on each tooth (built with Duplicate and Move)
function comb() {
    const spine = curve([[0, 0], [3.5, 0.15], [7, 0]], { lw: 2.4 });
    const tooth = curve([[0.8, -0.6], [1.0, 0.8], [0.8, 2.0]]);
    mark(tooth, 'tick', [1.0, 0.9], { to: [0.85, 1.75], count: 2, label: '$p_{1,#}$', indexStart: 1, labelAngle: 180, labelSize: 'small' });
    const curves = [spine, tooth];
    [1.6, 3.2].forEach(dx => { const [copy] = cloneCurves(curves, [1], curves.length); curves.push(copy); moveCurves(curves, [curves.length - 1], dx, 0); });
    const [last] = cloneCurves(curves, [1], curves.length); curves.push(last); moveCurves(curves, [curves.length - 1], 5.4, 0);
    // Each tooth gets its own index
    ['$p_{2,#}$', '$p_{3,#}$', '$p_{n,#}$'].forEach((l, k) => { curves[k + 2].marks[0].label = l; });
    markNodes(curves);
    return picture('comb', curves, [
        text(5.2, 1.2, '$\\cdots$'),
        brace([6.5, -0.9], [0.5, -0.9], '$n$ teeth'),
        atlas(4.3, 2.6, [{ lw: 2.4, text: '$g=2$' }])
    ]);
}

// A smooth curve of genus 2 degenerating to two elliptic curves meeting in a node
function degeneration() {
    const smooth = curve([[0, 0], [1.2, 0.6], [2.4, 0], [3.6, 0.5]], { lw: 2.4 });
    const arrow = curve([[4.3, 0.25], [5.7, 0.25]], { options: 'dashed, ->' });
    const e1 = curve([[6.4, -0.6], [7.6, 0.6], [8.6, 1.2]], { lw: 1.6 });
    const e2 = curve([[6.4, 1.1], [7.6, 0.0], [8.6, -0.6]], { lw: 1.6 });
    markNodes([smooth, arrow, e1, e2], { label: '$q$' });
    e1.marks[0].labelAngle = 90; // above, rather than in one of the two equally wide gaps
    return picture('degeneration', [smooth, arrow, e1, e2], [
        text(5.0, 0.65, '$t \\to 0$', 'small'),
        atlas(0.2, -1.1, [{ lw: 2.4, text: '$g=2$' }, { lw: 1.6, text: '$g=1$' }])
    ]);
}

// Two rational curves meeting in two nodes (a "banana" curve of genus 1), drawn once and completed with Mirror
function banana() {
    const top = curve([[0, 0.1], [1.5, 1.2], [3, 0.1]]);
    const curves = [top];
    const [bottom] = cloneCurves(curves, [0], 1); curves.push(bottom); mirrorAtY(curves, [1], 0.5);
    mark(top, 'dot', [1.5, 1.2], { label: '$p_1$', labelAngle: 90 });
    mark(bottom, 'dot', [1.5, -0.2], { label: '$p_2$', labelAngle: 270 });
    markNodes(curves, { label: '$q_#$' });
    // Both gaps at a node of this symmetric picture are equally wide, so the labels are placed by hand
    curves.forEach(c => c.marks.filter(m => m.node).forEach(m => { m.labelAngle = m.node.x < tikzToPx(1.5, 0).x ? 180 : 0; }));
    return picture('banana', curves);
}

export function buildGallery() {
    const library = [stableCurve(), nodalCubic(), comb(), banana(), degeneration()];
    // Auto-Box for every picture, as the editor computes it on export
    library.forEach(tab => {
        const b = boxForMode(tab, 'auto', library, 0);
        tab.bbox = b ? { p1: tikzToPxObj(b.minX, b.minY), p2: tikzToPxObj(b.maxX, b.maxY) } : null;
    });
    return library;
}

// --- Output in the editor's own formats ---

// The same link as the editor's link button (deflate-raw, URL-safe Base64)
export function permalink(library, index = 0, base = PUBLIC_URL) {
    const json = JSON.stringify({ l: library, i: index });
    const b64 = zlib.deflateRawSync(Buffer.from(json)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return `${base}#p=${b64}`;
}

export function pictureTikz(tab, optStr = '') {
    return generateTikzString(tab.curves, tab.bbox, optStr, { s: tab.scale, xs: tab.xscale, ys: tab.yscale },
        { dotSize: tab.dotSize, tickLength: tab.tickLength, labelSize: tab.labelSize }, tab.annotations, tab.bboxMode === 'manual');
}

// The same file as "Export library" of the editor
export function libraryTex(library, link) {
    let out = `% --- Automatically generated by the Hobby Curve Editor ---\n`;
    out += `% Needs \\usepackage{tikz} and \\usetikzlibrary{hobby} in the preamble of your document.\n`;
    out += `% Permalink: ${link}\n\n`;
    out += `% Wrapper command (supports optional TikZ parameters)\n`;
    out += `\\providecommand{\\HobbyCurve}[2][]{%\n    \\csname curve:#2\\endcsname[#1]%\n}\n\n`;
    library.forEach(tab => {
        out += `\\expandafter\\newcommand\\csname curve:${tab.name}\\endcsname[1][]{%\n`;
        out += pictureTikz(tab, '#1') + `%\n}\n\n`;
    });
    return out;
}

// --- The gallery of the README ---

// What each picture shows, and which features of the editor it uses
const CAPTIONS = {
    'stable-curve': ['A stable curve of genus 1 with four marked points',
        'Line width for the genus, with a key (Atlas); nodes marked as dots in one click; a numbered series of ticks <code>$p_#$</code>.'],
    'nodal-cubic': ['A nodal cubic with a marked point',
        'The crossing of the curve with itself is found as a node, and its label goes into the widest gap between the branches.'],
    'comb': ['A comb: a genus 2 spine with <i>n</i> rational teeth',
        'One tooth drawn and copied with Duplicate and Move; a brace with a label and free text <code>$\\cdots$</code>.'],
    'degeneration': ['A genus 2 curve degenerating to two elliptic curves',
        'A line style for a curve (<code>dashed, -&gt;</code>) and free text.'],
    'banana': ['Two rational curves meeting in two nodes',
        'One arc drawn and completed with Mirror; nodes numbered from left to right with <code>$q_#$</code>.']
};

const README_START = '<!-- gallery:start (written by tools/examples.js) -->';
const README_END = '<!-- gallery:end -->';

// Width of a PNG in px, from its header
const pngWidth = (file) => fs.readFileSync(file).readUInt32BE(16);

// All pictures are shown at the same scale (README px per px of the 250 dpi render), so that labels have
// the same size everywhere; the widest picture of a half row then just fills its cell
const GALLERY_SCALE = 0.55;

export function galleryMarkdown(library) {
    const cell = (tab, span = 1) => {
        const [title, text] = CAPTIONS[tab.name] || [tab.name, ''];
        const png = path.join(ROOT, 'img', 'gallery', `${tab.name}.png`);
        const width = fs.existsSync(png) ? ` width="${Math.round(pngWidth(png) * GALLERY_SCALE)}"` : '';
        return `<td${span > 1 ? ` colspan="${span}"` : ' width="50%"'} valign="top">` +
            `<p align="center"><a href="${permalink([tab])}"><img src="img/gallery/${tab.name}.png"${width} alt="${title.replace(/<[^>]+>/g, '')}"></a></p>` +
            `<b>${title}</b><br>${text}<br><a href="${permalink([tab])}">Open in the editor</a></td>`;
    };
    const rows = [];
    for (let i = 0; i < library.length; i += 2) {
        const pair = library.slice(i, i + 2);
        rows.push(`<tr>\n${pair.length === 2 ? pair.map(t => cell(t)).join('\n') : cell(pair[0], 2)}\n</tr>`);
    }
    return [README_START, '<table>', ...rows, '</table>', '',
        `All five pictures as one library: [open in the editor](${permalink(library)}) or [examples/gallery.tex](examples/gallery.tex), ` +
        'to use as <code>\\HobbyCurve{comb}</code> and so on.', README_END].join('\n');
}

// Replaces the gallery section of the README (between its two markers)
export function updateReadme(library) {
    const file = path.join(ROOT, 'README.md');
    const text = fs.readFileSync(file, 'utf8');
    const a = text.indexOf(README_START), b = text.indexOf(README_END);
    if (a === -1 || b === -1) throw new Error('README.md has no gallery markers');
    fs.writeFileSync(file, text.slice(0, a) + galleryMarkdown(library) + text.slice(b + README_END.length));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const library = buildGallery();
    fs.writeFileSync(path.join(ROOT, 'examples', 'gallery.tex'), libraryTex(library, permalink(library)));
    updateReadme(library);
    console.log('Wrote examples/gallery.tex and the gallery of README.md');
}
