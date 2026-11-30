/**
 * defaults.js
 * Start-up settings: natural size (1 unit = 1 cm), slightly thick lines, and markings/labels
 * sized for figures of a few centimetres.
 */
export const DEFAULTS = {
    tool: 'edit',                 // start with the curve tool: a fresh page is empty
    scale: 1, xscale: 1, yscale: 1,
    lineWidth: 0.8,               // pt, for new curves (= TikZ "thick"; TikZ's own default 0.4pt looks faint)
    snap: true, snapStep: 0.5,    // half-centimetre grid; hold Ctrl to place a point freely
    bboxMode: 'auto', bboxPad: 0,
    // Visible region of a fresh canvas, in TikZ units
    // (the left part is covered by the library sidebar, hence the extra room on the left)
    view: { minX: -5, minY: -3, maxX: 13, maxY: 7 },
    // Sizes refer to a curve of the default line width; on thicker curves markings grow with the line
    marks: { dotSize: 3.5, tickLength: 6, labelSize: 'normalsize' }
};
