// Real files: the example libraries, the README gallery and links that are already out in the world
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseTikzToData, generateTikzString, findUnsupported } from '../../js/tikz-parser.js';
import { ROOT } from '../helpers/server.js';
import { libraryPictures, decodePermalink, PUBLIC_LINKS, EXAMPLE_FILES } from '../helpers/files.js';
import { buildGallery, libraryTex, permalink, pictureTikz } from '../../tools/examples.js';

const exportOf = (d) => generateTikzString(d.curves, d.bbox, '', { s: d.scale, xs: d.xscale, ys: d.yscale },
    { dotSize: d.dotSize, tickLength: d.tickLength, labelSize: d.labelSize }, d.annotations, false);


test('every picture of every example library is read completely and exported unchanged', () => {
    let pictures = 0;
    for (const file of EXAMPLE_FILES) {
        for (const { name, tikz } of libraryPictures(fs.readFileSync(path.join(ROOT, 'examples', file), 'utf8'))) {
            pictures++;
            assert.deepEqual(findUnsupported(tikz), [], `${file}: ${name}`);
            const once = exportOf(parseTikzToData(tikz));
            assert.equal(exportOf(parseTikzToData(once)), once, `${file}: ${name} changes on a second import`);
        }
    }
    assert.ok(pictures >= 5, `only ${pictures} pictures found`);
});

test('examples/gallery.tex is up to date with tools/examples.js', () => {
    const library = buildGallery();
    const expected = libraryTex(library, permalink(library));
    const actual = fs.readFileSync(path.join(ROOT, 'examples', 'gallery.tex'), 'utf8');
    assert.ok(actual === expected, 'run "npm run screenshots" (or node tools/examples.js) to regenerate the gallery');
});

test('the permalinks of the README open the gallery pictures', () => {
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    const library = buildGallery();
    library.forEach(tab => {
        const link = permalink([tab]);
        assert.ok(readme.includes(link), `README has no up-to-date link for "${tab.name}"`);
        const { l } = decodePermalink(link);
        assert.equal(pictureTikz(l[0]), pictureTikz(tab));
    });
    // Links to the private repository's site do not belong in the README
    assert.ok(!readme.includes('hobby-editor-private'), 'README links to the private repository');
    assert.ok(!/localhost|127\.0\.0\.1/.test(readme.replace(/open `http:\/\/localhost:8000`/, '')), 'README links to localhost');
});

test('links shared from the public editor before markings existed still give the same pictures', () => {
    assert.ok(PUBLIC_LINKS.length >= 3);
    for (const { name, url } of PUBLIC_LINKS) {
        const { l } = decodePermalink(url);
        assert.ok(l.length > 0, name);
        for (const tab of l) {
            // Old tabs have no markings, annotations or marking style
            const tikz = generateTikzString(tab.curves, tab.bbox, '', { s: tab.scale, xs: tab.xscale, ys: tab.yscale },
                { dotSize: tab.dotSize || 3.5, tickLength: tab.tickLength || 6, labelSize: tab.labelSize || 'normalsize' }, tab.annotations || [], false);
            assert.deepEqual(findUnsupported(tikz), [], `${name}: ${tab.name}`);
            const drawn = tab.curves.filter(c => c.pts.length >= 2).length;
            assert.equal(parseTikzToData(tikz).curves.filter(c => c.pts.length >= 2).length, drawn, `${name}: ${tab.name}`);
            // The old version stored the TikZ it showed: the curves themselves must not have changed
            if (tab.latex) {
                const draws = (t) => (t.match(/\\draw[^;]*;/g) || []).map(s => s.replace(/(-?\d+\.\d+)/g, n => String(parseFloat(n))));
                assert.deepEqual(draws(tikz), draws(tab.latex), `${name}: ${tab.name}`);
            }
        }
    }
});
