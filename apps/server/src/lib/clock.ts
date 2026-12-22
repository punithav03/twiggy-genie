/**
 * Single source of "now" for order logic, so tests can move time forward
 * instead of waiting. Production code must use clock.now(), not new Date().
 */
export const clock = {
  now: (): Date => new Date(),
};
