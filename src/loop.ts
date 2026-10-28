/**
 * Pure arithmetic for the looping scroll: the part that must be exactly right
 * and is easiest to get subtly wrong, so it lives apart from the DOM.
 *
 * The runway is `lapsFor(period)` copies of one period tall and the visitor
 * lives in the middle of it. Every offset maps onto the loop by `wrap`, so the
 * page draws the same picture a whole period up or down; the only job left is
 * to put the visitor back near the middle, silently, before they can run out
 * of runway in either direction.
 */

/**
 * The fewest copies of the lap in the runway. Even on purpose: the re-center
 * band is centered on a seam, and with an even count that seam is the runway's
 * exact middle. See `recenterDelta`.
 */
export const LOOPS = 4;

/**
 * How long a runway is made, in px. Long, because the visitor must not reach
 * either end before the page comes to rest: a write to the scroller is the
 * only way back to the middle, and it ends an iOS coast, so a runway that runs
 * out under a run of quick flicks stops the page dead. Half of this each way
 * is well past what a minute of flicking covers without a pause. Short enough
 * that an offset this far down still has a sixteenth of a px of precision in
 * the float a compositor keeps it in, and that every engine lays it out.
 */
export const RUNWAY_PX = 1_000_000;

/**
 * Copies of a lap `period` px long in its runway: enough for `RUNWAY_PX`,
 * never fewer than `LOOPS`, and always even.
 */
export function lapsFor(period: number): number {
	if (!(period > 0) || !Number.isFinite(period)) return LOOPS;
	return Math.max(LOOPS, 2 * Math.ceil(RUNWAY_PX / (2 * period)));
}

/**
 * One lap in loop-vh, where 100 is one screen. Fixed, so the coordinate the
 * page draws from means the same thing everywhere: eight screens of scrolling
 * to a lap, and `0 <= t < 800`. The one lap that is not this is a page the loop
 * draws itself, whose lap is as long as the page is.
 */
export const LAP_VH = 800;

/** Fold `x` onto `[0, period)`. */
export function wrap(x: number, period: number): number {
	if (!(period > 0) || !Number.isFinite(x)) return 0;
	const r = x % period;
	return r < 0 ? r + period : r;
}

/**
 * How far the offset may drift from the runway's middle, in px, before rest
 * puts it back: a quarter of the runway less half a lap, and never less than
 * half a lap, which is what four laps give. A runway with room to spare spends
 * it rather than write at every rest: after a write, iOS draws anything sticky
 * a frame late, where the old offset put it, and a loop in a box is drawn on a
 * sticky layer.
 */
export function slackFor(period: number, laps: number): number {
	return Math.max(period / 2, (laps / 4) * period - period / 2);
}

/**
 * The correction that puts `raw` back within half a period of the runway's
 * middle, the seam `Math.floor(loops / 2)` periods down, once it is more than
 * `slack` px from it (half a period unless given), or 0. Always whole periods,
 * so adding it to the offset leaves `wrap(raw, period)` unchanged. 0 when
 * `period` is not positive or `raw` is not finite.
 */
export function recenterDelta(
	raw: number,
	period: number,
	loops: number = LOOPS,
	slack: number = period / 2
): number {
	if (!(period > 0) || !Number.isFinite(raw)) return 0;
	const middle = Math.floor(loops / 2) * period;
	const drift = raw - middle;
	if (Math.abs(drift) <= Math.max(slack, period / 2)) return 0;
	return -Math.round(drift / period) * period;
}

/**
 * Shortest signed travel from one loop coordinate to another. On a loop every
 * destination exists in both directions, so the longest a jump ever has to be
 * is half a period.
 */
export function nearestCopyDelta(from: number, to: number, period: number): number {
	const d = wrap(to - from, period);
	return d > period / 2 ? d - period : d;
}
