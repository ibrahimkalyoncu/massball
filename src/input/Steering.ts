/**
 * How a touch screen steers (the Controls switch): the floating joystick for
 * the left thumb, or swipe steering anywhere on the screen (TouchSwipe).
 * Desktop keys and mouse work the same with both.
 */
export type Steering = 'joystick' | 'swipe';

// The storage key keeps the old name (Massball), like the other saved choices.
const STEERING_KEY = 'massball.controls';

/** The saved choice. Joystick is the default: players keep the control they know. */
export function savedSteering(): Steering {
  try {
    return localStorage.getItem(STEERING_KEY) === 'swipe' ? 'swipe' : 'joystick';
  } catch {
    return 'joystick';
  }
}

export function saveSteering(steering: Steering): void {
  try {
    localStorage.setItem(STEERING_KEY, steering);
  } catch {
    // Private mode: the choice lasts until the page closes.
  }
}

/** The name on the Controls switch. */
export function steeringLabel(steering: Steering): string {
  return steering === 'swipe' ? 'Swipe' : 'Joystick';
}
