import { Core, paceOf, type Clock } from './core';
import type { Glide, Scroller } from './runway';

export { RUNWAY_PX } from './loop';
export type { Glide, Scroller } from './runway';

export interface EngineOptions {
	/**
	 * The page's own element, in the scroller's flow: an empty block with no
	 * height of its own is enough. The engine sizes it to `laps * period` px, as
	 * an inline style, only at rest, and puts its height back on `destroy`.
	 */
	runway: HTMLElement;
	/** One lap, in px. 0 for no lap yet: the engine lands on the first positive `setPeriod`. */
	period: number;
	/** What scrolls. Default the window. */
	scroller?: Scroller;
	/**
	 * Follower damping: how fast `tPx` closes on the offset. Off by default
	 * (`Infinity`, or anything not positive): `tPx` is the offset itself, folded.
	 */
	ease?: number;
	/** Momentum ceiling, in px per second. Bites on a coast, never under a finger. Off unless positive. */
	maxPxPerS?: number;
	/** How far ahead of the screen a coast may commit, in px; the rest is dropped. Off unless positive. */
	backlogPx?: number;
	/**
	 * Called whenever the engine needs a frame, from inside `tick` too, for the
	 * one after. Ask the page's own loop for one, and call `tick` on it. The
	 * engine never asks the browser for a frame itself.
	 */
	requestFrame?: () => void;
}

/**
 * The loop for a page that runs its own frame loop and sets its own lap: a
 * canvas, a WebGL scene. The same runway, fold, rest, pacing and glides as
 * `RunwayScroll`, in px only, on the host's frames and the host's element:
 * the host calls `tick` from its loop when the engine has asked for a frame,
 * draws from `tPx`, and says how long a lap is with `setPeriod`.
 */
export class RunwayEngine {
	readonly #core: Core;
	/** The core's frame, asked for and not yet ticked. */
	#due: ((now: number) => void) | null = null;
	#requestFrame: (() => void) | undefined;
	#moved = 0;

	/**
	 * Starts the engine: listens to the scroller, saves the runway element's
	 * height and, if `period` is positive, sizes the runway and folds whatever
	 * offset the page arrived at into its middle. Construct it once the element
	 * is in the document, one per scroller.
	 */
	constructor(options: EngineOptions) {
		this.#requestFrame = options.requestFrame;
		const clock: Clock = {
			request: (tick) => {
				this.#due = tick;
				this.#requestFrame?.();
				return 1;
			},
			cancel: () => {
				this.#due = null;
			}
		};
		this.#core = new Core({
			scroller: options.scroller ?? window,
			lap: { kind: 'element', element: options.runway, period: options.period },
			clock,
			pace: {
				ease: paceOf(options.ease),
				maxVhPerS: paceOf(options.maxPxPerS),
				backlogVh: paceOf(options.backlogPx)
			}
		});
	}

	/**
	 * One frame, at the host's frame timestamp (`requestAnimationFrame`'s, on
	 * `performance.now()`'s clock). Call it before drawing from `tPx`. A tick the
	 * engine did not ask for does nothing, and its `movedPx` is 0.
	 */
	tick(now: number): void {
		const due = this.#due;
		this.#due = null;
		if (!due) {
			this.#moved = 0;
			return;
		}
		due(now);
		this.#moved = this.#core.moved;
	}

	/**
	 * A new lap, in px. Within 2 px of the one it has, it is drift, and taken at
	 * once with nothing written. Anything else waits for rest, never under a
	 * finger, mid-coast or while frozen, and then keeps the place as a fraction
	 * of the lap and sizes the runway to it; the latest one asked for wins.
	 */
	setPeriod(px: number): void {
		this.#core.setPeriod(px);
	}

	/**
	 * Momentum ceiling, in px per second; not positive is off, and reads as
	 * `Infinity`. Read on every frame, so a new value retunes a coast under way.
	 * Never applied under a finger, to a glide, a cut or a carry.
	 */
	get maxPxPerS(): number {
		return this.#core.pace.maxVhPerS;
	}
	set maxPxPerS(px: number) {
		this.#core.pace = { ...this.#core.pace, maxVhPerS: paceOf(px) };
	}
	/**
	 * How far ahead of the screen a coast may commit, in px; not positive is
	 * off, and reads as `Infinity`. Read on every frame, as `maxPxPerS` is.
	 */
	get backlogPx(): number {
		return this.#core.pace.backlogVh;
	}
	set backlogPx(px: number) {
		this.#core.pace = { ...this.#core.pace, backlogVh: paceOf(px) };
	}

	/**
	 * To a place along the lap, in px, the short way round: a cut, with the
	 * follower snapped and the scroller written at once, unless it is given a
	 * `duration`; then a glide, which moves the follower and nothing else until
	 * it lands and the page rests. A scroll or a finger takes over from a glide.
	 */
	scrollToPx(px: number, glide?: Glide): void {
		this.#core.goToPx(px, glide);
	}

	/**
	 * Hold the scroller, for an overlay that owns the page for a while. Until
	 * every hold is released, scroll events are ignored and nothing is written
	 * (no rest, no fold, no landing finished, no new lap, no cut at the top),
	 * and the follower settles onto the lead. On the last release, the scroller
	 * is put back where it was held, if it has moved, and the engine reads it
	 * again. A cut while held moves where it is put back. Hands back the
	 * release, which counts once however often it is called; `destroy` releases
	 * whatever is still held.
	 */
	freeze(): () => void {
		return this.#core.freeze();
	}

	/**
	 * Stops the engine for good: drops the frame it asked for, removes its
	 * listeners, puts the runway element's height back, and puts back a
	 * scroller still held. It asks for no frame after this.
	 */
	destroy(): void {
		this.#requestFrame = undefined;
		this.#core.destroy();
	}

	/** The follower's place along the lap, in px: `0 <= tPx < period`. Draw from this. */
	get tPx(): number {
		return this.#core.tPx;
	}
	/** Where the page will rest, along the lap in px: a glide's destination during a glide. */
	get leadPx(): number {
		return this.#core.leadPx;
	}
	/** The follower's signed move on the last tick, in px. 0 across a cut, a fold, a landing and a carry. */
	get movedPx(): number {
		return this.#moved;
	}
	/** The scroller's own offset, unfolded. Walks the runway; `tPx` does not. */
	get rawScroll(): number {
		return this.#core.rawScroll;
	}
	/** One lap, in px: the last applied, 0 before the first. */
	get period(): number {
		return this.#core.period;
	}
	/** Copies of the lap in the runway: as many as make it `RUNWAY_PX`, never fewer than four, always even. */
	get laps(): number {
		return this.#core.laps;
	}
	/** A finger is down on the scroller, until the last one lifts. No pacing applies while it is. */
	get touching(): boolean {
		return this.#core.touching;
	}
	/** The follower is on the lead: nothing left to ease, pace or glide. */
	get settled(): boolean {
		return this.#core.settled;
	}
	/** A glide is on its way. */
	get gliding(): boolean {
		return this.#core.gliding;
	}
	/**
	 * The browser is carrying the page to its top (the iOS status-bar tap):
	 * the page holds where it is, and cuts to the start of the lap when it gets
	 * there. A host can cover the cut while this is true.
	 */
	get carrying(): boolean {
		return this.#core.carrying;
	}
	/** Landed, with no landing the runway was too short to take still to finish. */
	get landed(): boolean {
		return this.#core.landed;
	}
}
