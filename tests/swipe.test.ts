import { afterEach, describe, expect, it, vi } from 'vitest';
import { savedSteering, saveSteering, steeringLabel } from '../src/input/Steering';
import { SwipeSteer, SWIPE_DEAD_ZONE, SWIPE_LEASH } from '../src/input/SwipeSteer';

function length(s: SwipeSteer): number {
  return Math.sqrt(s.x * s.x + s.y * s.y);
}

function angle(s: SwipeSteer): number {
  return Math.atan2(s.y, s.x);
}

describe('SwipeSteer', () => {
  it('uses a dead zone that is smaller than the leash', () => {
    expect(SWIPE_DEAD_ZONE).toBeGreaterThan(0);
    expect(SWIPE_DEAD_ZONE).toBeLessThan(SWIPE_LEASH);
  });

  it('has no direction before the first swipe, and a tap does not give one', () => {
    const s = new SwipeSteer();
    expect(s.steering).toBe(false);
    s.press(200, 150);
    expect(s.touching).toBe(true);
    s.release();
    expect(s.steering).toBe(false);
    expect(s.x).toBe(0);
    expect(s.y).toBe(0);
  });

  it('ignores a move without a finger down', () => {
    const s = new SwipeSteer();
    s.move(300, 100);
    expect(s.steering).toBe(false);
  });

  it('does not steer inside the dead zone, then steers at full strength', () => {
    const s = new SwipeSteer(32, 10);
    s.press(100, 100);
    s.move(106, 100);
    expect(s.steering).toBe(false);
    s.move(112, 100);
    expect(s.x).toBeCloseTo(1);
    expect(s.y).toBeCloseTo(0);
    expect(length(s)).toBeCloseTo(1);
  });

  it('uses only the movement of the finger, not where it touches', () => {
    const a = new SwipeSteer();
    const b = new SwipeSteer();
    a.press(50, 300);
    a.move(50, 280);
    b.press(700, 40);
    b.move(700, 20);
    expect(a.x).toBeCloseTo(b.x);
    expect(a.y).toBeCloseTo(b.y);
    // Up on the screen is negative y.
    expect(a.y).toBeCloseTo(-1);
  });

  it('gives each direction of the finger: right, left, up, down and diagonal', () => {
    const cases = [
      { dx: 20, dy: 0 },
      { dx: -20, dy: 0 },
      { dx: 0, dy: -20 },
      { dx: 0, dy: 20 },
      { dx: 15, dy: 15 },
    ];
    for (const { dx, dy } of cases) {
      const s = new SwipeSteer();
      s.press(400, 200);
      s.move(400 + dx, 200 + dy);
      const len = Math.sqrt(dx * dx + dy * dy);
      expect(s.x).toBeCloseTo(dx / len);
      expect(s.y).toBeCloseTo(dy / len);
    }
  });

  it('keeps the anchor still while the finger is inside the leash', () => {
    const s = new SwipeSteer(32, 10);
    s.press(100, 100);
    s.move(120, 100);
    s.move(110, 120);
    expect(s.anchorX).toBe(100);
    expect(s.anchorY).toBe(100);
    // The direction follows the finger around the anchor.
    expect(s.x).toBeCloseTo(10 / Math.sqrt(500));
    expect(s.y).toBeCloseTo(20 / Math.sqrt(500));
  });

  it('pulls the anchor behind the finger past the leash', () => {
    const s = new SwipeSteer(32, 10);
    s.press(100, 100);
    s.move(200, 100);
    expect(s.anchorX).toBeCloseTo(168);
    expect(s.anchorY).toBeCloseTo(100);
    s.move(200, 300);
    const dx = 200 - s.anchorX;
    const dy = 300 - s.anchorY;
    expect(Math.sqrt(dx * dx + dy * dy)).toBeCloseTo(32);
    expect(s.x).toBeCloseTo(dx / 32);
    expect(s.y).toBeCloseTo(dy / 32);
  });

  it('keeps the direction when the finger stops', () => {
    const s = new SwipeSteer();
    s.press(100, 100);
    s.move(160, 130);
    const x = s.x;
    const y = s.y;
    // The same position again (a finger that rests sends small or no moves).
    s.move(160, 130);
    expect(s.x).toBe(x);
    expect(s.y).toBe(y);
  });

  it('turns smoothly when a drag curves', () => {
    const s = new SwipeSteer(32, 10);
    s.press(100, 200);
    for (let x = 100; x <= 200; x += 2) s.move(x, 200);
    expect(angle(s)).toBeCloseTo(0);
    // Now the finger goes up: the direction turns step by step, without a jump.
    let last = angle(s);
    let maxStep = 0;
    for (let y = 200; y >= 100; y -= 2) {
      s.move(200, y);
      const a = angle(s);
      expect(a).toBeLessThanOrEqual(last + 1e-9);
      maxStep = Math.max(maxStep, last - a);
      last = a;
    }
    expect(maxStep).toBeLessThan(0.2);
    // After a long drag up, the direction is almost straight up.
    expect(angle(s)).toBeLessThan(-Math.PI / 2 + 0.15);
  });

  it('keeps the last direction while the finger goes back across the anchor', () => {
    const s = new SwipeSteer(32, 10);
    s.press(100, 100);
    s.move(200, 100);
    // Anchor at 168. Back to 160: the finger is 8 px left of the anchor, in the dead zone.
    s.move(175, 100);
    s.move(160, 100);
    expect(s.x).toBeCloseTo(1);
    // 10 px or more past the anchor: the direction turns around.
    s.move(150, 100);
    expect(s.x).toBeCloseTo(-1);
  });

  it('keeps the direction after the finger lifts', () => {
    const s = new SwipeSteer();
    s.press(100, 100);
    s.move(100, 160);
    s.release();
    expect(s.touching).toBe(false);
    expect(s.steering).toBe(true);
    expect(s.y).toBeCloseTo(1);
  });

  it('starts a new touch with the last direction until the finger leaves the dead zone', () => {
    const s = new SwipeSteer(32, 10);
    s.press(100, 100);
    s.move(160, 100);
    s.release();
    s.press(500, 300);
    expect(s.x).toBeCloseTo(1);
    s.move(500, 295);
    expect(s.x).toBeCloseTo(1);
    expect(s.y).toBeCloseTo(0);
    s.move(500, 285);
    expect(s.x).toBeCloseTo(0);
    expect(s.y).toBeCloseTo(-1);
  });

  it('forgets the direction at reset', () => {
    const s = new SwipeSteer();
    s.press(100, 100);
    s.move(150, 100);
    s.reset();
    expect(s.steering).toBe(false);
    expect(s.touching).toBe(false);
    // A move after the reset does nothing until a new touch.
    s.move(300, 100);
    expect(s.steering).toBe(false);
  });
});

describe('Steering setting', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function fakeStorage(): Map<string, string> {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    });
    return data;
  }

  it('is the joystick when nothing is saved', () => {
    fakeStorage();
    expect(savedSteering()).toBe('joystick');
  });

  it('saves and loads swipe under massball.controls', () => {
    const data = fakeStorage();
    saveSteering('swipe');
    expect(data.get('massball.controls')).toBe('swipe');
    expect(savedSteering()).toBe('swipe');
    saveSteering('joystick');
    expect(savedSteering()).toBe('joystick');
  });

  it('is the joystick for an unknown value or blocked storage', () => {
    const data = fakeStorage();
    data.set('massball.controls', 'tilt');
    expect(savedSteering()).toBe('joystick');
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(savedSteering()).toBe('joystick');
    expect(() => saveSteering('swipe')).not.toThrow();
  });

  it('has a label for each choice', () => {
    expect(steeringLabel('joystick')).toBe('Joystick');
    expect(steeringLabel('swipe')).toBe('Swipe');
  });
});
