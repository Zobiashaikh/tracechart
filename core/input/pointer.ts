export interface InputActions {
  /** Drag distance in CSS pixels. */
  pan(deltaX: number): void;
  /** factor > 1 zooms out, around position x. */
  zoom(factor: number, x: number): void;
  pointer(position: { x: number; y: number } | null): void;
}

/** Turns mouse and touch events into view actions. Returns a function that removes every listener. */
export function attachInput(element: HTMLElement, actions: InputActions): () => void {
  const listeners = new AbortController();
  const { signal } = listeners;
  const pointers = new Map<number, { x: number; y: number }>();

  const position = (event: MouseEvent) => {
    const box = element.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const spread = () => {
    const [a, b] = [...pointers.values()];
    return { distance: Math.hypot(a.x - b.x, a.y - b.y), middle: (a.x + b.x) / 2 };
  };
  const release = (event: PointerEvent) => {
    pointers.delete(event.pointerId);
    if (event.pointerType !== 'mouse') actions.pointer(null);
  };

  element.style.touchAction = 'none';

  element.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0) return;
      element.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, position(event));
    },
    { signal },
  );
  element.addEventListener(
    'pointermove',
    (event) => {
      const now = position(event);
      const before = pointers.get(event.pointerId);
      if (before && pointers.size === 2) {
        const old = spread();
        pointers.set(event.pointerId, now);
        const next = spread();
        if (old.distance > 0 && next.distance > 0) actions.zoom(old.distance / next.distance, next.middle);
        actions.pan(next.middle - old.middle);
      } else if (before) {
        pointers.set(event.pointerId, now);
        actions.pan(now.x - before.x);
      }
      actions.pointer(now);
    },
    { signal },
  );
  element.addEventListener('pointerup', release, { signal });
  element.addEventListener('pointercancel', release, { signal });
  element.addEventListener('pointerleave', () => actions.pointer(null), { signal });
  element.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      const pixels = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
      actions.zoom(Math.exp(pixels * 0.0015), position(event).x);
    },
    { signal, passive: false },
  );

  return () => listeners.abort();
}
