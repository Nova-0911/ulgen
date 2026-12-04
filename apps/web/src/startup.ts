// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The startup gate on the main thread: heavy optional work (the Pine addon, restored
 * scripts) waits until the first chart has painted and the thread is idle, so a reload
 * paints as fast with saved scripts as without. If no chart paints (offline), the gate
 * opens after a few seconds anyway.
 */

const GATE_TIMEOUT_MS = 5_000;

let open: () => void = () => {};
const painted = new Promise<void>((resolve) => {
  open = resolve;
});

/** Called once the first candles are on screen. */
export function markFirstPaint(): void {
  open();
}

let gate: Promise<void> | undefined;

/** Resolves after the first paint (or the timeout), once the main thread is idle. */
export function afterFirstPaint(): Promise<void> {
  gate ??= Promise.race([painted, new Promise<void>((r) => setTimeout(r, GATE_TIMEOUT_MS))]).then(
    () =>
      new Promise<void>((r) => {
        if (typeof requestIdleCallback === 'function') requestIdleCallback(() => r(), { timeout: 1_000 });
        else setTimeout(r, 100);
      }),
  );
  return gate;
}
