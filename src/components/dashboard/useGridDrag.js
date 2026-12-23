'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

// How long a finger rests on a card before it picks it up, and how far it may move meanwhile.
const HOLD_MS = 350;
const SLOP = 8;
// Near the top or bottom of the screen the page scrolls by itself, clear of the bars there.
const EDGE = 100;
const SCROLL_STEP = 9;

const moveTo = (list, id, overId) => {
  const next = list.filter((item) => item !== id);
  next.splice(list.indexOf(overId), 0, id);
  return next;
};

/**
 * Drags the cards of a grid into another order, by finger, mouse or arrow keys. The card follows
 * the pointer and takes the place of the card it is over, the others making room at once.
 *
 * A mouse drags from anywhere on a card. A finger drags at once from the handle, or anywhere after
 * resting on the card a moment, so that a quick swipe still scrolls the page.
 *
 * Spread `itemProps(id)` on each card (the grid's children, in order) and `handleProps(id)` on its
 * handle.
 */
export function useGridDrag(order, setOrder) {
  const [draggedId, setDraggedId] = useState(null);
  // { id, el, grabX, grabY, x, y, shiftX, shiftY, lastOver } while one is dragged.
  const drag = useRef(null);
  // { id, el, x, y, timer, pointerId } while a finger rests on a card.
  const press = useRef(null);
  const frame = useRef(0);

  // The card under the pointer, at its place in the grid.
  const place = () => {
    const now = drag.current;
    if (!now) return;
    const box = now.el.getBoundingClientRect();
    const left = box.left - now.shiftX;
    const top = box.top - now.shiftY;
    now.shiftX = now.x - now.grabX - left;
    now.shiftY = now.y - now.grabY - top;
    now.el.style.transform = `translate(${now.shiftX}px, ${now.shiftY}px)`;
  };

  // Takes the place of the card under the pointer.
  const swap = () => {
    const now = drag.current;
    if (!now) return;
    const cards = [...now.el.parentElement.children];
    const over = cards.find((card) => {
      if (card === now.el) return false;
      const box = card.getBoundingClientRect();
      return now.x >= box.left && now.x <= box.right && now.y >= box.top && now.y <= box.bottom;
    });
    const overId = over?.dataset.dragId;
    // Once swapped, not again until the pointer has left that card.
    if (!overId || overId === now.lastOver) {
      if (!overId) now.lastOver = null;
      return;
    }
    now.lastOver = overId;
    setOrder((all) => moveTo(all, now.id, overId));
  };

  // After a swap the card is somewhere else in the grid: still under the pointer.
  useLayoutEffect(place, [order]);

  const scrollNearEdges = () => {
    const now = drag.current;
    if (!now) return;
    const step = now.y < EDGE ? -SCROLL_STEP : now.y > window.innerHeight - EDGE ? SCROLL_STEP : 0;
    if (step) {
      window.scrollBy(0, step);
      place();
      swap();
    }
    frame.current = requestAnimationFrame(scrollNearEdges);
  };

  const begin = (el, id, x, y, pointerId) => {
    const box = el.getBoundingClientRect();
    drag.current = { id, el, grabX: x - box.left, grabY: y - box.top, x, y, shiftX: 0, shiftY: 0, lastOver: null };
    try {
      el.setPointerCapture?.(pointerId);
    } catch {
      // The pointer may be gone already.
    }
    setDraggedId(id);
    navigator.vibrate?.(10);
    frame.current = requestAnimationFrame(scrollNearEdges);
  };

  const cancelPress = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };

  const end = () => {
    cancelPress();
    cancelAnimationFrame(frame.current);
    const now = drag.current;
    if (!now) return;
    now.el.style.transform = '';
    drag.current = null;
    setDraggedId(null);
  };

  // While a card is held, the page must not scroll under the finger.
  useEffect(() => {
    const stop = (event) => {
      if (drag.current) event.preventDefault();
    };
    document.addEventListener('touchmove', stop, { passive: false });
    return () => {
      document.removeEventListener('touchmove', stop);
      cancelAnimationFrame(frame.current);
      if (press.current) clearTimeout(press.current.timer);
    };
  }, []);

  const onPointerDown = (event, id) => {
    if (event.button !== 0 || drag.current) return;
    const el = event.currentTarget;
    const onHandle = event.target.closest('[data-drag-handle]');
    const onButton = !onHandle && event.target.closest('button');
    if (onButton) return;
    const { clientX: x, clientY: y, pointerId } = event;
    if (onHandle || event.pointerType === 'mouse') {
      begin(el, id, x, y, pointerId);
      return;
    }
    cancelPress();
    press.current = { id, el, x, y, pointerId, timer: setTimeout(() => {
      const held = press.current;
      press.current = null;
      if (held) begin(held.el, held.id, held.x, held.y, held.pointerId);
    }, HOLD_MS) };
  };

  const onPointerMove = (event) => {
    const { clientX: x, clientY: y } = event;
    if (press.current && Math.hypot(x - press.current.x, y - press.current.y) > SLOP) cancelPress();
    // The finger keeps resting: where it is when the card is picked up.
    if (press.current) Object.assign(press.current, { x, y });
    const now = drag.current;
    if (!now) return;
    now.x = x;
    now.y = y;
    place();
    swap();
  };

  return {
    draggedId,
    itemProps: (id) => ({
      'data-drag-id': id,
      onPointerDown: (event) => onPointerDown(event, id),
      onPointerMove,
      onPointerUp: end,
      onPointerCancel: end,
      onContextMenu: (event) => {
        if (press.current || drag.current) event.preventDefault();
      },
    }),
    handleProps: (id) => ({
      'data-drag-handle': '',
      onKeyDown: (event) => {
        const index = order.indexOf(id);
        const to = index + ({ ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key] || 0);
        if (to === index || to < 0 || to >= order.length) return;
        event.preventDefault();
        const handle = event.currentTarget;
        setOrder(moveTo(order, id, order[to]));
        requestAnimationFrame(() => handle.focus());
      },
    }),
  };
}
