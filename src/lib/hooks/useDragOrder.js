'use client';

import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';

const EDGE = 40;
const SCROLL_STEP = 10;

const moved = (list, from, to) => {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

/**
 * Lets the items of a list be dragged into another order by finger, mouse or arrow keys. A finger
 * drags only by the handle, so that the list can still be scrolled.
 *
 * The items stay in place while one is dragged and are only shifted, as moving the item itself
 * would end the drag. Spread `rowProps(index)` on each item and `handleProps(index)` on its handle.
 */
export function useDragOrder(order, setOrder) {
  // { from, to, offset, height } while one is dragged.
  const [drag, setDrag] = useState(null);
  const start = useRef(null);

  const onPointerDown = (event, index) => {
    const handle = event.target.closest('[data-drag-handle]');
    if (event.button !== 0 || (!handle && (event.pointerType !== 'mouse' || event.target.closest('button')))) {
      return;
    }
    const row = event.currentTarget;
    // The list's box when it scrolls itself, else the page (a list on a page, like the Watchlist)
    const box = row.parentElement.parentElement;
    const scroller =
      box.scrollHeight > box.clientHeight ? box : document.scrollingElement || document.documentElement;
    const boxes = [...row.parentElement.children].map((item) => item.getBoundingClientRect());
    start.current = {
      y: event.clientY,
      scroller,
      scrollTop: scroller.scrollTop,
      middles: boxes.map((box) => box.top + box.height / 2),
    };
    row.setPointerCapture?.(event.pointerId);
    setDrag({ from: index, to: index, offset: 0, height: boxes[index].height });
  };

  const onPointerMove = (event) => {
    if (!drag || !start.current) return;
    const { y, scroller, scrollTop, middles } = start.current;
    const page = scroller === document.scrollingElement || scroller === document.documentElement;
    const view = page ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
    if (event.clientY < view.top + EDGE) scroller.scrollTop -= SCROLL_STEP;
    else if (event.clientY > view.bottom - EDGE) scroller.scrollTop += SCROLL_STEP;

    const offset = event.clientY - y + scroller.scrollTop - scrollTop;
    const middle = middles[drag.from] + offset;
    const above = middles.filter((other, i) => i !== drag.from && other < middle).length;
    setDrag({ ...drag, offset, to: above });
  };

  const finish = (isDropped) => {
    if (!drag) return;
    start.current = null;
    setDrag(null);
    if (isDropped && drag.to !== drag.from) setOrder(moved(order, drag.from, drag.to));
  };

  const shiftOf = (index) => {
    if (!drag) return 0;
    const { from, to, offset, height } = drag;
    if (index === from) return offset;
    if (index > from && index <= to) return -height;
    if (index < from && index >= to) return height;
    return 0;
  };

  return {
    draggedIndex: drag?.from ?? null,
    rowProps: (index) => ({
      style: drag ? { transform: `translateY(${shiftOf(index)}px)` } : undefined,
      onPointerDown: (event) => onPointerDown(event, index),
      onPointerMove,
      onPointerUp: () => finish(true),
      onPointerCancel: () => finish(false),
    }),
    handleProps: (index) => ({
      'data-drag-handle': '',
      onKeyDown: (event) => {
        const to = index + ({ ArrowUp: -1, ArrowDown: 1 }[event.key] || 0);
        if (to === index || to < 0 || to >= order.length) return;
        event.preventDefault();
        const list = event.currentTarget.closest('li').parentElement;
        flushSync(() => setOrder(moved(order, index, to)));
        list.children[to].querySelector('[data-drag-handle]').focus();
      },
    }),
  };
}
