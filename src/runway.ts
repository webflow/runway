import { Core, animationFrames, contentOf, paceOf } from './core';

/** What `frame` is called with, on each frame. */
export interface Frame {
	/** Loop coordinate: loop-vh along one lap, `0 <= t < lapVh`, and 800 unless the loop draws the page. */
	t: number;
	/**
	 * Loop-vh per second, signed: how far `t` has moved over the last 100 ms of
	 * wall clock, the short way round. A cut is not movement, and nor is a step
	 * the browser took to show something. 0 once nothing has moved for that
	 * long, which the last frame before the loop stops always is.
	 */
	velocity: number;
	/** Seconds since the last frame, at most 1/20; after a still spell, the last frame's. */
	dt: number;
}

/** What holds the offset: the window, or an element that scrolls. */
export type Scroller = Window | HTMLElement;

/** How `scrollTo` gets there: a cut, unless it is given a duration. */
export interface Glide {
	/** Seconds. Left out, or not positive, it cuts. */
	duration?: number;
	/** Progress through the time (0 to 1) to progress along the way. Default: slow away, slow to land. */
	easing?: (progress: number) => number;
	/** Called on the frame it lands, after `frame`. Not if a scroll, a finger or another `scrollTo` took over first. */
	onComplete?: () => void;
}

export interface RunwayOptions {
	/**
	 * Called on every animation frame while the loop moves or settles, after the
	 * coordinate is worked out. Not while it is still: the last call before it
	 * stops has a velocity of 0, and the next comes with whatever moves it again.
	 */
	frame?: (frame: Frame) => void;
	/** What scrolls. Default the window; an element must have a definite height. */
	scroller?: Scroller;
	/**
	 * Let the loop draw the page: `document.body`, and nothing else. The body is
	 * pinned to the screen, the lap is its own scroll range instead of eight
	 * screens, and every frame it is scrolled to `tPx`. Nothing is transformed,
	 * so `sticky`, `fixed`, find-in-page, focus and anchors work as they do on
	 * any page, and the price is a repaint for every frame that scrolls: a
	 * browser only composites a scroll the visitor could have made. Left out,
	 * the page is yours to draw from `frame`, where a transform costs no paint.
	 */
	content?: HTMLElement;
	/**
	 * Follower damping: how fast `t` closes on the offset. Off by default
	 * (`Infinity`, or anything not positive): `t` is the offset itself, folded.
	 */
	ease?: number;
	/**
	 * Momentum ceiling, in loop-vh per second. Bites on a coast, never under a
	 * finger; without `ease` it is a plain rate limit. Off by default.
	 */
	maxVhPerS?: number;
	/**
	 * How far ahead of the screen a coast may commit, in loop-vh. What is
	 * beyond it is dropped, never queued. Off by default: all of it.
	 */
	backlogVh?: number;
}

/**
 * A page, or a box, that loops while the browser still scrolls it. Constructing
 * it starts it: it gives whatever scrolls a runway a million px tall, in whole
 * laps (an empty element in the window's body, or in the `scroller`), folds the offset onto
 * one lap, and calls `frame` with `t`, the place along the lap in loop-vh (100
 * to a screen, 800 to a lap), on every frame while the loop moves or settles.
 * When nothing moves, it puts the scroller back in the middle of the runway by
 * whole laps, which changes nothing on screen.
 *
 * Draw the page from `frame`, or hand it the body as `content`: then it pins
 * the body and scrolls it to the loop's place itself, there is no runway
 * element (the root is given the height), and the lap is the body's own scroll
 * range, `lapVh` loop-vh long. Either way, end the lap on a copy of its first
 * screen, so the seam is a cut. The scroller's offset (`scrollY`, in the
 * window) is the runway's, never the page's: read `t`.
 */
export class RunwayScroll {
	readonly #core: Core;

	/**
	 * Starts the loop: puts the runway in (or pins `content`), measures the lap
	 * and, once the lap has a length, folds whatever offset the page arrived at
	 * into the middle of the runway, so a scroll the browser restored lands on
	 * the same place along the lap. A body it draws is scrolled to the loop's
	 * place before this returns, so the page is never painted at the top of a
	 * lap it is not at; `frame` is first called on the next animation frame.
	 * Construct it once the DOM exists, one per scroller. Throws, before it
	 * touches a style, if the window has no body yet, or if `content` is
	 * anything but `document.body`, with the window as the scroller, in a
	 * document in standards mode.
	 */
	constructor(options: RunwayOptions = {}) {
		const scroller = options.scroller ?? window;
		const content = contentOf(scroller, options.content);
		this.#core = new Core({
			scroller,
			lap: content ? { kind: 'content', content } : { kind: 'screens' },
			clock: animationFrames,
			pace: {
				ease: paceOf(options.ease),
				maxVhPerS: paceOf(options.maxVhPerS),
				backlogVh: paceOf(options.backlogVh)
			},
			frame: options.frame
		});
	}

	/**
	 * Stops the loop for good: cancels its frame and its timer, removes every
	 * listener and observer it added and the runway it put in, and puts back
	 * every style it set. A body it drew is an ordinary page again, scrolled to
	 * the place the loop was at. A glide under way stops without calling its
	 * `onComplete`. On a site that swaps pages in place, call it as the page
	 * leaves.
	 */
	destroy(): void {
		this.#core.destroy();
	}

	/** Loop coordinate in loop-vh: `0 <= t < lapVh`. */
	get t(): number {
		return this.#core.t;
	}
	/** The follower's place along the lap, in px: `0 <= tPx < period`. */
	get tPx(): number {
		return this.#core.tPx;
	}
	/** The scroller's own offset, unfolded. Walks the runway; `t` does not. */
	get rawScroll(): number {
		return this.#core.rawScroll;
	}
	/** One lap of the runway, in px, and what `tPx` runs to: eight screens, or the content's scroll range. */
	get period(): number {
		return this.#core.period;
	}
	/** Copies of the lap in the runway: as many as make it a million px, never fewer than four, always even. */
	get laps(): number {
		return this.#core.laps;
	}
	/** One lap in loop-vh, and what `t` runs to: 800, unless the loop draws the page and the lap is the page's. */
	get lapVh(): number {
		return this.#core.lapVh;
	}
	/**
	 * A finger is down on the scroller: from `touchstart` until the `touchend`
	 * or `touchcancel` that leaves no finger down. A touch's `pointercancel`,
	 * which a browser sends as the page starts to pan, does not end it. While it
	 * is true, no pacing applies: the page moves with the finger.
	 */
	get touching(): boolean {
		return this.#core.touching;
	}

	/**
	 * To a loop coordinate, the short way round. A cut, with the follower
	 * snapped, unless it is given a `duration`: then a glide, which moves the
	 * follower and nothing else. The scroller is put under it at rest, as a
	 * backlog's gap is, so no write can end a coast while it moves. A scroll or
	 * a finger takes over from a glide wherever it has got to.
	 */
	scrollTo(tVh: number, glide?: Glide): void {
		this.#core.scrollTo(tVh, glide);
	}

	/** `scrollTo`, for a place along the lap given in px. */
	scrollToPx(px: number, glide?: Glide): void {
		this.#core.scrollToPx(px, glide);
	}
}
