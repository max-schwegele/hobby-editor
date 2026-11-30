/**
 * touch.js
 * Touch input for the canvas. Two fingers always pan and zoom, one finger does what the current tool does.
 *
 * The tools only know single presses, so a first finger is held back for a moment: if a second finger follows,
 * it was a pinch and the tools never hear about it. If the second finger comes later, whatever the first finger
 * started is taken back. Everything else is passed on to the tools as an ordinary pointer event.
 */
const TAP_DELAY_MS = 90, MOVE_TOLERANCE_PX = 8, LONG_PRESS_MS = 500;

export function initTouch(svg, { snapshot, restore, pinch, longPress }) {
    const fingers = new Map();
    let pending = null, before = null, longTimer = null, gesture = null, replaying = false, start = null;

    const isTouch = (e) => e.pointerType === 'touch' && !replaying;
    const clearLong = () => { clearTimeout(longTimer); longTimer = null; };
    const centre = () => {
        const [a, b] = [...fingers.values()];
        return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, dist: Math.max(Math.hypot(a.x - b.x, a.y - b.y), 1) };
    };

    // Delivers a press to the tools, as if the browser had sent it
    function replay(target, id, x, y, altKey = false) {
        replaying = true;
        const to = target && target.isConnected ? target : svg;
        to.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, composed: true, pointerId: id,
            pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, button: 0, buttons: 1, altKey }));
        replaying = false;
    }

    function flush() {
        if (!pending) return;
        const p = pending;
        pending = null;
        clearTimeout(p.timer);
        before = snapshot();
        replay(p.target, p.id, p.x, p.y);
    }

    svg.addEventListener('pointerdown', (e) => {
        if (!isTouch(e)) return;
        e.stopImmediatePropagation();
        try { svg.setPointerCapture(e.pointerId); } catch (err) {} // the canvas is redrawn under the finger
        fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (fingers.size === 1) {
            before = null;
            start = { x: e.clientX, y: e.clientY };
            pending = { target: e.target, id: e.pointerId, x: e.clientX, y: e.clientY };
            pending.timer = setTimeout(flush, TAP_DELAY_MS);
            const id = e.pointerId, x = e.clientX, y = e.clientY;
            longTimer = setTimeout(() => {
                if (fingers.size === 1 && fingers.has(id) && !gesture) longPress(x, y, (target, alt) => replay(target, id, x, y, alt));
            }, LONG_PRESS_MS);
        } else if (fingers.size === 2) {
            clearLong();
            if (pending) { clearTimeout(pending.timer); pending = null; }
            else if (before) { restore(before); before = null; }
            gesture = centre();
        }
    }, true);

    svg.addEventListener('pointermove', (e) => {
        if (!isTouch(e) || !fingers.has(e.pointerId)) return;
        const f = fingers.get(e.pointerId);
        f.x = e.clientX; f.y = e.clientY;
        if (gesture) {
            e.stopImmediatePropagation();
            if (fingers.size >= 2) {
                const now = centre();
                pinch(gesture, now);
                gesture = now;
            }
            return;
        }
        if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > MOVE_TOLERANCE_PX) { clearLong(); flush(); }
    }, true);

    const release = (e) => {
        if (!isTouch(e) || !fingers.has(e.pointerId)) return;
        fingers.delete(e.pointerId);
        clearLong();
        if (gesture) {
            e.stopImmediatePropagation(); // the remaining finger stays part of the gesture until it is lifted too
            if (fingers.size === 0) gesture = null;
            return;
        }
        flush(); // a quick tap has not reached the tools yet
    };
    svg.addEventListener('pointerup', release, true);
    svg.addEventListener('pointercancel', release, true);
}
