import { describe, expect, it } from 'vitest';
import { onTap } from '../src/ui/tap';

/** A button stand-in: the DOM is not loaded in the tests. */
class FakeButton extends EventTarget {
  disabled = false;
}

function setup(): { el: FakeButton; runs: () => number } {
  const el = new FakeButton();
  let count = 0;
  onTap(el as unknown as HTMLElement, () => count++);
  return { el, runs: () => count };
}

function fire(el: EventTarget, type: string, props: Record<string, unknown> = {}): Event {
  const e = new Event(type, { cancelable: true });
  Object.assign(e, props);
  el.dispatchEvent(e);
  return e;
}

const touch = { pointerId: 7, pointerType: 'touch', button: 0 };
const mouse = { pointerId: 1, pointerType: 'mouse', button: 0 };

describe('onTap', () => {
  it('runs once for a touch tap and cancels the click of the tap', () => {
    const { el, runs } = setup();
    fire(el, 'pointerdown', touch);
    fire(el, 'pointerup', touch);
    expect(runs()).toBe(1);
    expect(fire(el, 'touchend').defaultPrevented).toBe(true);
    // A click that comes anyway does not run the handler a second time.
    fire(el, 'click');
    expect(runs()).toBe(1);
  });

  it('runs once for a mouse press and its click', () => {
    const { el, runs } = setup();
    fire(el, 'pointerdown', mouse);
    fire(el, 'pointerup', mouse);
    const click = fire(el, 'click');
    expect(runs()).toBe(1);
    expect(click.defaultPrevented).toBe(true);
  });

  it('runs for a click without a press (Enter or Space on the button)', () => {
    const { el, runs } = setup();
    fire(el, 'click');
    expect(runs()).toBe(1);
  });

  it('does not run when the mouse leaves the button before the release', () => {
    const { el, runs } = setup();
    fire(el, 'pointerdown', mouse);
    fire(el, 'pointerleave', mouse);
    fire(el, 'pointerup', mouse);
    expect(runs()).toBe(0);
  });

  it('does not run for a release without a press on the button, or after a cancel', () => {
    const { el, runs } = setup();
    fire(el, 'pointerup', touch);
    fire(el, 'pointerdown', touch);
    fire(el, 'pointercancel', touch);
    fire(el, 'pointerup', touch);
    expect(runs()).toBe(0);
  });

  it('does not run on a disabled button', () => {
    const { el, runs } = setup();
    el.disabled = true;
    fire(el, 'pointerdown', touch);
    fire(el, 'pointerup', touch);
    fire(el, 'click');
    expect(runs()).toBe(0);
  });
});
