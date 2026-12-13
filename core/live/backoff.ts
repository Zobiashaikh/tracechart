export const BACKOFF_START_MS = 1000;
export const BACKOFF_CAP_MS = 30_000;
const JITTER = 0.3;

/** Wait before retry number `attempt` (0, 1, 2...): doubles, capped, minus up to 30% at random. */
export function backoffDelay(attempt: number, random: () => number = Math.random): number {
  const full = Math.min(BACKOFF_CAP_MS, BACKOFF_START_MS * 2 ** Math.min(Math.max(attempt, 0), 20));
  return Math.round(full * (1 - JITTER * random()));
}
