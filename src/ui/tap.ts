/** A click that comes this long after a press that ran the handler belongs to that press. */
const CLICK_AFTER_PRESS_MS = 1000;

/**
 * Runs `handler` when a press on `el` ends (finger lifted, mouse button
 * released over the button).
 *
 * Phones can drop the `click` of a tap, for example while the game draws
 * behind the menu or while the keyboard closes. The pointer events always
 * arrive, so the handler runs on `pointerup`. The browser `click` of a touch
 * is canceled at `touchend`: it would hit the screen that opens under the
 * finger. A click without a press (Enter or Space on a focused button) still
 * runs the handler.
 */
export function onTap(el: HTMLElement, handler: () => void): void {
  let pointer: number | null = null;
  let pressedAt = -Infinity;
  const disabled = (): boolean => (el as { disabled?: boolean }).disabled === true;

  el.addEventListener('pointerdown', (e) => {
    if (e.button === 0) pointer = e.pointerId;
  });
  el.addEventListener('pointercancel', (e) => {
    if (e.pointerId === pointer) pointer = null;
  });
  // A mouse that leaves the button before the release cancels the press.
  el.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'mouse' && e.pointerId === pointer) pointer = null;
  });
  el.addEventListener('pointerup', (e) => {
    if (e.pointerId !== pointer) return;
    pointer = null;
    if (disabled()) return;
    pressedAt = performance.now();
    handler();
  });
  el.addEventListener(
    'touchend',
    (e) => {
      if (e.cancelable) e.preventDefault();
    },
    { passive: false },
  );
  el.addEventListener('click', (e) => {
    if (performance.now() - pressedAt < CLICK_AFTER_PRESS_MS) {
      e.preventDefault();
      return;
    }
    if (!disabled()) handler();
  });
}
