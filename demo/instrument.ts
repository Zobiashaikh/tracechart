// Demo and test-page only (never imported by core): counts what is still ACTIVE in the page,
// so destroy() can be shown to leave nothing behind. Install it before the chart is created.

export interface ActiveCounts {
  listeners: number;
  timers: number;
  intervals: number;
  frames: number;
  observers: number;
}

interface Probe {
  counts(): ActiveCounts;
  /** The untouched browser functions, for the proof's own waiting. */
  raw: { setTimeout: typeof setTimeout; requestAnimationFrame: typeof requestAnimationFrame };
}

let installed: Probe | null = null;

export function installInstrument(): Probe {
  if (installed) return installed;
  const raw = {
    add: EventTarget.prototype.addEventListener,
    remove: EventTarget.prototype.removeEventListener,
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
    setInterval: window.setInterval.bind(window),
    clearInterval: window.clearInterval.bind(window),
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    ResizeObserver: window.ResizeObserver,
  };

  type Entry = { type: string; listener: EventListenerOrEventListenerObject; capture: boolean };
  const listeners = new WeakMap<EventTarget, Entry[]>();
  let listenerCount = 0;
  const timers = new Set<number>();
  const intervals = new Set<number>();
  const frames = new Set<number>();
  const observing = new Set<ResizeObserver>();

  const captureOf = (options?: boolean | EventListenerOptions) => (typeof options === 'boolean' ? options : !!options?.capture);
  const forget = (target: EventTarget, type: string, listener: EventListenerOrEventListenerObject, capture: boolean) => {
    const list = listeners.get(target);
    const index = list?.findIndex((e) => e.type === type && e.listener === listener && e.capture === capture) ?? -1;
    if (list && index >= 0) {
      list.splice(index, 1);
      listenerCount--;
    }
  };

  EventTarget.prototype.addEventListener = function (type, listener, options) {
    raw.add.call(this, type, listener, options);
    if (!listener) return;
    const opts = typeof options === 'object' ? options : undefined;
    if (opts?.once || opts?.signal?.aborted) return; // removes itself; not tracked
    const capture = captureOf(options);
    const list = listeners.get(this) ?? [];
    if (list.some((e) => e.type === type && e.listener === listener && e.capture === capture)) return; // browsers ignore duplicates
    list.push({ type, listener, capture });
    listeners.set(this, list);
    listenerCount++;
    // AbortSignal-based removal counts as removal.
    opts?.signal && raw.add.call(opts.signal, 'abort', () => forget(this, type, listener, capture), { once: true });
  };
  EventTarget.prototype.removeEventListener = function (type, listener, options) {
    raw.remove.call(this, type, listener, options);
    if (listener) forget(this, type, listener, captureOf(options));
  };

  window.setTimeout = ((handler: TimerHandler, ms?: number, ...args: unknown[]) => {
    const id: number = raw.setTimeout(() => {
      timers.delete(id);
      if (typeof handler === 'function') handler(...args);
    }, ms);
    timers.add(id);
    return id;
  }) as typeof setTimeout;
  window.clearTimeout = ((id?: number) => {
    if (id !== undefined) timers.delete(id);
    raw.clearTimeout(id);
  }) as typeof clearTimeout;
  window.setInterval = ((handler: TimerHandler, ms?: number, ...args: unknown[]) => {
    const id: number = raw.setInterval(() => typeof handler === 'function' && handler(...args), ms);
    intervals.add(id);
    return id;
  }) as typeof setInterval;
  window.clearInterval = ((id?: number) => {
    if (id !== undefined) intervals.delete(id);
    raw.clearInterval(id);
  }) as typeof clearInterval;
  window.requestAnimationFrame = (callback) => {
    const id = raw.requestAnimationFrame((time) => {
      frames.delete(id);
      callback(time);
    });
    frames.add(id);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    frames.delete(id);
    raw.cancelAnimationFrame(id);
  };
  window.ResizeObserver = class extends raw.ResizeObserver {
    observe(target: Element, options?: ResizeObserverOptions) {
      observing.add(this);
      super.observe(target, options);
    }
    disconnect() {
      observing.delete(this);
      super.disconnect();
    }
  };

  installed = {
    counts: () => ({
      listeners: listenerCount,
      timers: timers.size,
      intervals: intervals.size,
      frames: frames.size,
      observers: observing.size,
    }),
    raw: { setTimeout: raw.setTimeout as typeof setTimeout, requestAnimationFrame: raw.requestAnimationFrame },
  };
  return installed;
}
