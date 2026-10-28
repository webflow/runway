// The loop itself, which `RunwayScroll` (src/runway.ts) and `RunwayEngine`
// (src/engine.ts) each wrap. Not an entry: nothing outside this package
// imports it, so its shape can change with theirs. Three seams are all that
// set the two apart:
//
// - the clock: the browser's animation frames, or a host's own loop that
//   ticks the core when it asked for a frame (`Clock`);
// - the lap: the core's own runway element sized in screens, the body it
//   draws, or a host's element sized in px to the lap the host sets
//   (`LapSource`);
// - freeze: while a hold is out, nothing is written to the scroller, and its
//   offset is put back when the last hold is released (`freeze`).

import { LAP_VH, LOOPS, lapsFor, nearestCopyDelta, recenterDelta, slackFor, wrap } from './loop';
import type { Frame, Glide, Scroller } from './runway';

/** The pacing, resolved: `Infinity` where it is off. In loop-vh, which is px where the lap is the host's. */
export interface Pace {
	ease: number;
	maxVhPerS: number;
	backlogVh: number;
}

/** A pacing option as given, or off. Not positive is off too: nothing follows at a rate of 0. */
export const paceOf = (value: number | undefined) =>
	value !== undefined && value > 0 ? value : Infinity;

/**
 * Where the frames come from. `request` asks for one frame, at whose
 * timestamp (on `performance.now()`'s clock) `tick` is to be called, and
 * hands back a handle that is never 0; `cancel` takes the frame asked for back.
 */
export interface Clock {
	request(tick: (now: number) => void): number;
	cancel(handle: number): void;
}

/** The browser's animation frames: what `RunwayScroll` runs on. */
export const animationFrames: Clock = {
	request: (tick) => requestAnimationFrame(tick),
	cancel: (handle) => cancelAnimationFrame(handle)
};

/**
 * What the lap is, and what gives the scroller its range. `screens`: eight
 * screens, and a runway element of the core's own, sized in CSS. `content`:
 * the body's own scroll range, the body pinned and drawn, and the root sized
 * in px. `element`: a lap the host sets (`setPeriod`), and the host's own
 * element sized in px; `period` is the first, or 0 for none yet.
 */
export type LapSource =
	| { kind: 'screens' }
	| { kind: 'content'; content: HTMLElement }
	| { kind: 'element'; element: HTMLElement; period: number };

export interface CoreOptions {
	scroller: Scroller;
	lap: LapSource;
	clock: Clock;
	pace: Pace;
	frame?: (frame: Frame) => void;
}

/**
 * No scroll event for this long, once a finger has been down, is rest. A coast
 * has no gaps in it: events arrive every frame until it ends, so a quiet
 * stretch this long can only mean it has.
 */
const COAST_REST_MS = 150;
/**
 * No scroll event for this long, with no finger involved, is rest. A wheel, a
 * trackpad or a key moves the page in steps, and a step nothing has followed
 * for a few frames has landed: there is no momentum a write could end. Longer
 * than a stalled frame, so a stuttering stream is not read as landed. It is
 * also the gap between two notches of a chunky wheel, which is why a steady
 * roll is re-centered between them rather than at the runway's end.
 */
const STEP_REST_MS = 50;
/** Below this the follower snaps instead of asymptoting. */
const SNAP_EPSILON = 0.4;
/** A period change smaller than this is drift, not a resize. */
const PERIOD_EPSILON_PX = 2;
/**
 * A screen whose width moved by no more than this, in px, changed only in
 * height: a scrollbar coming or going, or a rounding, is not a turn.
 */
const SAME_WIDTH_PX = 24;
/** Outer fraction of a lap at each end of the runway where a moving page is folded. */
const BOUNDARY_MARGIN = 0.1;
/**
 * Room the boundary fold keeps at each end, in the stream's biggest
 * single-frame step, so the next notch or the next frame of a fling is never
 * clamped and never loses travel.
 */
const STEP_HEADROOM = 2;
/**
 * A backward rate, in laps per second, that no gesture reaches: kept up for
 * more than a lap, the browser is carrying the page to its top (the iOS
 * status-bar tap). Measured on the wall clock, never on the clamped tick, or
 * a fling across a stalled frame reads as a jump.
 */
const CARRIED_LAPS_PER_S = 10;
/**
 * A rate, in loop-vh per second, that no fling reaches, for a step bigger than
 * a screen: the browser moved the page to show something, which is how Chrome's
 * find-in-page reveals a match in a page the loop draws. Twenty screens a
 * second, and again on the wall clock. Set low on purpose, because the two
 * mistakes are not the same size: a jump taken for a fling is dropped by the
 * backlog and the match is never shown, while a fling taken for a jump is one
 * frame that was not paced.
 */
const JUMP_VH_PER_S = 2000;
/** Ticks longer than this report this, so a background tab cannot explode the ease. */
const MAX_DT = 1 / 20;
/**
 * How far back the velocity looks, on the wall clock. Long enough to span the
 * gaps in a stream (the frames a display draws between two scroll events, a
 * chunky wheel's notches, a stalled frame), short enough to follow a flick.
 */
const VELOCITY_MS = 100;
/**
 * A resize is quiet for this long before the runway is re-measured. The runway
 * is sized in `lvh`, so a phone's URL bar does not touch it; this is for the
 * turns and the window drags, which arrive in a burst and end with the size
 * that matters.
 */
const RESIZE_QUIET_MS = 150;

const damp = (a: number, b: number, lambda: number, dt: number) =>
	b + (a - b) * Math.exp(-lambda * dt);

/** A glide's default easing: slow away, slow to land. */
const easeInOut = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2);

/** One way to read and write the offset, whichever kind of scroller holds it. */
interface Offset {
	read(): number;
	/**
	 * Always instant. Both `scrollTop = y` and `scrollTo(x, y)` honor the
	 * computed `scroll-behavior`, so on a host page that sets it to `smooth`
	 * every fold would animate across a whole lap instead of cutting through
	 * it, and a fold you can watch is not an invisible one.
	 */
	write(y: number): void;
	/**
	 * The furthest the scroller will go: where a scroll is clamped, and so the
	 * runway's real bottom, a screen short of its last pixel. Read only when a
	 * fold is due, since `scrollHeight` can force a layout.
	 */
	max(): number;
	/** How wide the screen the scroller shows is, in px. Read only when the lap is. */
	width(): number;
	/** Where `scroll` and touch events arrive. */
	target: EventTarget;
}

function offsetOf(scroller: Scroller): Offset {
	if ('scrollTop' in scroller) {
		const element = scroller;
		return {
			read: () => element.scrollTop,
			write: (y) => element.scrollTo({ top: y, behavior: 'instant' }),
			max: () => element.scrollHeight - element.clientHeight,
			width: () => element.clientWidth,
			target: element
		};
	}
	const win = scroller;
	return {
		read: () => win.scrollY,
		write: (y) => win.scrollTo({ top: y, behavior: 'instant' }),
		max: () => {
			const doc = win.document;
			const content = doc.scrollingElement ?? doc.documentElement;
			return content.scrollHeight - doc.documentElement.clientHeight;
		},
		width: () => win.document?.documentElement?.clientWidth ?? NaN,
		target: win
	};
}

/**
 * The empty element the browser actually scrolls: `laps` copies of the lap,
 * in the flow of whatever holds the offset. Sized in CSS rather than pinned in
 * px from JS, so nothing has to re-pin it: `lvh` is the viewport at its
 * largest, so a phone's URL bar sliding away cannot change the lap under a
 * finger, and a percentage of a scrolling box is that box's own screen.
 * Zero-width and inert, so a flex or grid parent has nothing to lay out.
 */
function buildRunway(scroller: Scroller, host: HTMLElement, laps: number): HTMLElement {
	const screens = laps * LAP_VH;
	// Two declarations, the fallback first: a browser without `lvh` keeps `vh`.
	const height =
		'scrollTop' in scroller ? `height:${screens}%` : `height:${screens}vh;height:${screens}lvh`;
	const element = (host.ownerDocument ?? document).createElement('div');
	element.setAttribute('aria-hidden', 'true');
	element.setAttribute('data-runway', '');
	element.style.cssText = `width:0;margin:0;padding:0;border:0;flex:0 0 auto;pointer-events:none;${height}`;
	host.append(element);
	return element;
}

/** Where the runway goes: the scrolling box itself, or the document's body. */
function hostOf(scroller: Scroller): HTMLElement {
	if ('scrollTop' in scroller) return scroller;
	const body = scroller.document?.body;
	if (!body) throw new Error('RunwayScroll: no document body yet');
	return body;
}

/** The window a resize arrives on, where there is one. */
function viewOf(scroller: Scroller): Window | null {
	return 'scrollTop' in scroller ? (scroller.ownerDocument?.defaultView ?? null) : scroller;
}

/**
 * The box the loop draws, or none. Only the body, and only in the window: the
 * body needs no markup, and a box that loops can draw itself from `frame`.
 * Thrown here, before a single style is touched.
 */
export function contentOf(
	scroller: Scroller,
	content: HTMLElement | undefined
): HTMLElement | null {
	if (!content) return null;
	const doc = 'scrollTop' in scroller ? null : scroller.document;
	// Standards mode, because in quirks mode the body's `scrollTop` is the
	// viewport's, and drawing the page would scroll the runway.
	if (!doc || content !== doc.body || doc.compatMode !== 'CSS1Compat') {
		throw new Error('RunwayScroll: `content` is `document.body`, in the window, in standards mode');
	}
	return content;
}

/** An inline declaration as it was before the loop owned it. */
type Saved = [element: HTMLElement, property: string, value: string, priority: string];

/**
 * Own an inline declaration and remember what was there. Important, because a
 * stylesheet can be too (a scroll lock that sets `position: relative
 * !important` on a locked body is a common one), and the only thing that
 * outranks an important rule is an important inline declaration. Each value in
 * turn: one the browser does not know is ignored, so the last it knows wins.
 */
function own(saved: Saved[], element: HTMLElement, property: string, ...values: string[]): void {
	const style = element.style;
	saved.push([
		element,
		property,
		style.getPropertyValue(property),
		style.getPropertyPriority(property)
	]);
	for (const value of values) style.setProperty(property, value, 'important');
}

/** Put every owned declaration back, or take it away where there was none. */
function disown(saved: Saved[]): void {
	for (const [element, property, value, priority] of saved.reverse()) {
		if (value) element.style.setProperty(property, value, priority);
		else element.style.removeProperty(property);
	}
}

/**
 * WebKit: Safari, and every browser on iOS. Known by the vendor each engine
 * gives as its own, as the HTML standard has it.
 */
function webKit(view: Window | null): boolean {
	return view?.navigator?.vendor === 'Apple Computer, Inc.';
}

/** A touch screen: the main pointer is a finger. */
function coarse(view: Window | null): boolean {
	return view?.matchMedia?.('(pointer: coarse)').matches === true;
}

/**
 * Pin the body to the screen, so that scrolling it is the only way it moves.
 * Fixed in WebKit, sticky everywhere else. A fixed body is placed against the
 * screen, so a write to the window's offset moves nothing that is drawn. A
 * sticky body is placed against the offset, and after a write iOS draws it a
 * frame late, where the old offset put it, whole laps off the screen: for one
 * frame there is no page, only what is fixed. WebKit's find-in-page shows a
 * match by scrolling the body itself, so it needs nothing of the window.
 * Chrome's scrolls only what the visitor could, and its walk up from a match
 * ends at a fixed box but passes through a sticky one: it scrolls the window
 * by the distance to the match, and the loop draws the match into view.
 * Longhands only, since a shorthand cannot be read back to be restored. The
 * root gets an overflow of its own, or the body's `hidden` would become the
 * viewport's and the page would not scroll at all; its height is only saved
 * here, and set when the lap is known.
 */
function pin(content: HTMLElement, fixed: boolean): Saved[] {
	const saved: Saved[] = [];
	const root = content.ownerDocument.documentElement;
	own(saved, root, 'height');
	own(saved, root, 'overflow-x', 'auto');
	own(saved, root, 'overflow-y', 'auto');
	own(saved, content, 'position', fixed ? 'fixed' : 'sticky');
	own(saved, content, 'top', '0');
	if (fixed) {
		// Out of the flow, it is only as wide as the screen if it is told to be.
		own(saved, content, 'left', '0');
		own(saved, content, 'right', '0');
	}
	// The viewport at its largest, as the runway is: a URL bar cannot move the lap.
	own(saved, content, 'height', '100vh', '100lvh');
	own(saved, content, 'min-height', '0');
	own(saved, content, 'max-height', 'none');
	own(saved, content, 'margin-top', '0');
	own(saved, content, 'margin-bottom', '0');
	own(saved, content, 'overflow-x', 'hidden');
	own(saved, content, 'overflow-y', 'hidden');
	// Or the browser moves the body to keep its place when something above the
	// screen grows, and that would be adopted: a write in the middle of a coast.
	own(saved, content, 'overflow-anchor', 'none');
	return saved;
}

/**
 * The loop: a runway a million px tall in whole laps, every offset folded onto
 * one lap, writes to the scroller only at rest or at the runway's ends, and a
 * follower the page draws from. See the module's header for the seams.
 */
export class Core {
	#o: Pace;
	readonly #offset: Offset;
	readonly #clock: Clock;
	readonly #frame: ((frame: Frame) => void) | undefined;
	readonly #lap: LapSource['kind'];
	/**
	 * The element that gives the scroller its range: the core's own, sized in
	 * screens, or the host's, sized in px. None where the loop draws the page,
	 * and `html` does.
	 */
	readonly #runway: HTMLElement | null;
	/** The box the loop draws, where it was given one. */
	readonly #content: HTMLElement | null;
	readonly #view: Window | null;
	/** Every listener is added with its signal, so `destroy` takes them all away at once. */
	readonly #listening = new AbortController();
	#observer: ResizeObserver | null = null;
	#saved: Saved[] = [];

	/** One screen of the content, in px. */
	#screen = 0;
	/** The offset the page arrived at, read before the pin could clamp it; spent on landing. */
	#arrived: number | null = null;
	/** The place last asked of the content. */
	#drawn = NaN;
	/** The place the content then said it was at. */
	#written = 0;

	#period = 0;
	#pendingPeriod: number | null = null;
	/**
	 * Where the lap is screens, how wide the screen was that the lap was taken
	 * on, and the one waiting for rest: what tells a turn from a toolbar.
	 */
	#width = NaN;
	#pendingWidth = NaN;
	/**
	 * Copies of the lap in the runway. Counted once where the runway is sized
	 * in screens, from the screen it starts on; where the loop draws the page,
	 * whenever the root is given its height, which is only ever a safe moment.
	 */
	#laps = LOOPS;
	/** One lap in loop-vh. Stored, not worked out from the period: 800 has to stay 800. */
	#lapVh = LAP_VH;
	#raw = 0;
	#lastRaw = 0;
	#lead = 0;
	#current = 0;

	#landed = false;
	/** The page has come to rest at least once since it was made. */
	#rested = false;
	/**
	 * The offset the browser restored on a reload, for as long as the visitor
	 * has not moved the page since. It was folded by the lap the last visit ended
	 * on, so it is what a new lap is folded against: see `#applyPendingPeriod`.
	 */
	#restored: number | null = null;
	#relandTarget: number | null = null;
	#relandFrom = 0;
	#touching = false;
	/** A finger has been down since the last rest: what is moving may be a coast. */
	#touched = false;
	/** The biggest single-frame move since the last rest, in px: a notch, or a fling's fastest frame. */
	#step = 0;
	/**
	 * The browser is carrying the page to its top (the iOS status-bar tap):
	 * until it gets there, or a finger, a step forward or rest says otherwise.
	 */
	#carried = false;
	/** Backward travel, in px, at a rate no gesture reaches, unbroken: what proves a carry. */
	#carriedPx = 0;
	/** Shown again, moved while hidden: the step the next frame finds is the browser's. */
	#shown = false;

	#lastScrollAt = 0;
	#lastTickAt = 0;
	#lastFrameAt = 0;
	/** The last frame's length, in seconds: what the first frame after a sleep is taken to be. */
	#frameDt = 1 / 60;
	/** How far the follower has moved, in loop-vh, laps unfolded: what the velocity is taken from. */
	#travel = 0;
	/** Wall-clock times and the travel at each, oldest first, back to just before the velocity's window. */
	#trail: number[] = [];
	/**
	 * A `scrollTo` on its way: the lead is where it lands, and the follower is
	 * `distance` short of it, less the eased share of the time gone. `start` is
	 * set by its first frame.
	 */
	#glide: {
		distance: number;
		ms: number;
		easing: (progress: number) => number;
		start: number;
		onComplete: (() => void) | undefined;
	} | null = null;
	#raf = 0;
	/** Nothing is left to do, so no frame is asked for until a scroll, a finger, a resize or a cut. */
	#asleep = false;
	/** Rest has been proven, and acted on, since the page last moved. */
	#settled = false;
	#resizeTimer: ReturnType<typeof setTimeout> | undefined;
	/** Holds of `freeze` still out. */
	#frozen = 0;
	/** Where the scroller is put back when the last hold is released. */
	#frozenAt = 0;
	/** The follower's move on the last frame, in px: 0 across a cut, a fold, a re-land or a jump. */
	#moved = 0;

	/**
	 * Starts the loop: puts the runway in (pins the content, or saves the host
	 * element's height), measures the lap and, once the lap has a length, folds
	 * whatever offset the page arrived at into the middle of the runway. A body
	 * it draws is scrolled to the loop's place before this returns. Throws,
	 * before it touches a style, if the window has no body yet and the lap is
	 * screens; `contentOf` is the caller's, for the same reason.
	 */
	constructor({ scroller, lap, clock, pace, frame }: CoreOptions) {
		this.#o = pace;
		this.#clock = clock;
		this.#frame = frame;
		this.#lap = lap.kind;
		this.#content = lap.kind === 'content' ? lap.content : null;
		this.#offset = offsetOf(scroller);
		this.#view = viewOf(scroller);
		if (this.#content) {
			// Read before the pin. Pinning folds the document down to one screen
			// until the lap is known, and the browser would clamp a restored
			// offset to the top of that.
			this.#arrived = this.#offset.read();
			this.#saved = pin(this.#content, webKit(this.#view));
			this.#runway = null;
		} else if (lap.kind === 'element') {
			// The host's own, in its flow: saved here, sized when the lap is known.
			this.#runway = lap.element;
			own(this.#saved, lap.element, 'height');
		} else {
			// A lap of eight screens of whatever the runway is a percentage of.
			const screen =
				'scrollTop' in scroller
					? scroller.clientHeight
					: (scroller.document?.documentElement?.clientHeight ?? 0);
			this.#laps = lapsFor((screen * LAP_VH) / 100);
			this.#runway = buildRunway(scroller, hostOf(scroller), this.#laps);
		}

		// After the runway is in, so the first read is of the page that will be.
		this.#raw = this.#lastRaw = this.#lead = this.#current = this.#offset.read();
		this.#lastScrollAt = this.#lastTickAt = performance.now();
		// Read the offset on the event, where layout is already settled for the
		// frame, not inside the tick, where it would force a synchronous layout.
		const target = this.#offset.target;
		const on = { passive: true, signal: this.#listening.signal };
		target.addEventListener('scroll', this.#onScroll, on);
		target.addEventListener('touchstart', this.#onTouchStart, on);
		target.addEventListener('touchend', this.#onTouchEnd, on);
		target.addEventListener('touchcancel', this.#onTouchEnd, on);
		target.addEventListener('pointercancel', this.#onPointerCancel, on);
		this.#content?.addEventListener('scroll', this.#onContentScroll, on);

		// The runway's own height is the measurement; a resize listener is only
		// there for the browsers and the frames a ResizeObserver never reaches.
		if (typeof ResizeObserver !== 'undefined') {
			if (this.#content) {
				// The body's own box never changes size; what it holds does. Layout
				// is settled inside the callback, so reading the range there is
				// free, and nothing is written from it, so it cannot loop.
				this.#observer = new ResizeObserver(this.#measureContent);
				for (const child of Array.from(this.#content.children)) this.#observer.observe(child);
			} else if (this.#lap === 'screens' && this.#runway) {
				this.#observer = new ResizeObserver((entries) => {
					const height = entries[entries.length - 1]?.contentRect.height;
					if (height !== undefined) this.#measure(height / this.#laps);
				});
				this.#observer.observe(this.#runway);
			}
		}
		// A host's lap is the host's to set.
		if (this.#lap !== 'element') this.#view?.addEventListener('resize', this.#onResize, on);
		// A page shown again, from the back/forward cache or a hidden tab, may have
		// been scrolled while nothing was listening.
		this.#view?.addEventListener('pageshow', this.#onShow, on);
		this.#view?.addEventListener('visibilitychange', this.#onShow, on);
		if (this.#content) this.#measureContent();
		else if (lap.kind === 'element') this.#measure(lap.period);
		else if (this.#runway) this.#measure(this.#runway.getBoundingClientRect().height / this.#laps);
		// Before the first paint, so the page never shows the top of a lap it is not at.
		this.#draw();
		this.#wake();
	}

	/**
	 * Stops the loop for good: cancels its frame and its timer, removes every
	 * listener and observer it added and the runway it put in, and puts back
	 * every style it set. A body it drew is an ordinary page again, scrolled to
	 * the place the loop was at. A hold still out is released as it would have
	 * been. A glide under way stops without calling its `onComplete`.
	 */
	destroy(): void {
		// Where the lap is, read before anything that holds it is taken away.
		const place = this.#content && this.#period > 0 ? this.tPx : null;
		// While the runway is still there to put it back on.
		if (this.#frozen > 0) this.#restore();
		this.#frozen = 0;
		this.#glide = null;
		this.#clock.cancel(this.#raf);
		clearTimeout(this.#resizeTimer);
		this.#observer?.disconnect();
		this.#listening.abort();
		// Only the runway it made: a host's element is the host's, its height put back below.
		if (this.#lap === 'screens') this.#runway?.remove();
		disown(this.#saved);
		// A page again, and one lap long: leave it showing what the loop was.
		if (place !== null) this.#offset.write(place);
	}

	/** Loop coordinate in loop-vh: `0 <= t < lapVh`. */
	get t(): number {
		return this.#tAt(this.#current);
	}
	/** The follower's place along the lap, in px: `0 <= tPx < period`. */
	get tPx(): number {
		return wrap(this.#current, this.#period);
	}
	/** Where the page will rest, along the lap in px: a glide's destination during a glide. */
	get leadPx(): number {
		return wrap(this.#lead, this.#period);
	}
	/** The follower's move on the last frame, in px, signed. */
	get moved(): number {
		return this.#moved;
	}
	get rawScroll(): number {
		return this.#raw;
	}
	get period(): number {
		return this.#period;
	}
	get laps(): number {
		return this.#laps;
	}
	get lapVh(): number {
		return this.#lapVh;
	}
	get touching(): boolean {
		return this.#touching;
	}
	/** The follower is on the lead. */
	get settled(): boolean {
		return this.#current === this.#lead;
	}
	get gliding(): boolean {
		return this.#glide !== null;
	}
	get carrying(): boolean {
		return this.#carried;
	}
	/** Landed, and no clamped landing left to finish. */
	get landed(): boolean {
		return this.#landed && this.#relandTarget === null;
	}
	/** The pacing, read on every frame: a new one retunes whatever is moving. */
	get pace(): Pace {
		return this.#o;
	}
	set pace(pace: Pace) {
		this.#o = pace;
	}

	/** A new lap, in px, from a host that sets its own: as a measurement would land. */
	setPeriod(period: number): void {
		this.#measure(period);
	}

	/**
	 * Hold the scroller: until the last hold is released, scroll events are
	 * ignored and nothing is written, and the follower settles onto the lead.
	 * Released, the scroller is put back where it was held, if it has moved.
	 * Each release counts once, however often it is called.
	 */
	freeze(): () => void {
		if (this.#frozen++ === 0) {
			// The offset as it is now, whether or not its scroll event has come:
			// once held, that event is ignored.
			this.#frozenAt = this.#offset.read();
			if (this.#frozenAt !== this.#raw) {
				this.#raw = this.#frozenAt;
				this.#wake();
			}
		}
		let held = true;
		return () => {
			if (!held) return;
			held = false;
			if (--this.#frozen === 0) this.#thaw();
		};
	}

	/** The scroller put back where the hold took it, if it has moved since. */
	#restore(): void {
		if (this.#offset.read() !== this.#frozenAt) this.#offset.write(this.#frozenAt);
	}

	/** The last hold released: the scroller put back, read again, and anything waiting woken. */
	#thaw(): void {
		const held = this.#raw;
		this.#restore();
		this.#raw = this.#offset.read();
		// Putting it back is not the page moving.
		this.#lastRaw += this.#raw - held;
		this.#settled = false;
		// A first lap that came while it was held lands now.
		if (!this.#landed && this.#pendingPeriod !== null) {
			const period = this.#pendingPeriod;
			this.#pendingPeriod = null;
			this.#measure(period);
		}
		this.#wake();
	}

	/**
	 * To a loop coordinate, the short way round. A cut, with the follower
	 * snapped, unless it is given a `duration`: then a glide, which moves the
	 * follower and nothing else. The scroller is put under it at rest, as a
	 * backlog's gap is, so no write can end a coast while it moves. A scroll or
	 * a finger takes over from a glide wherever it has got to.
	 */
	scrollTo(tVh: number, glide: Glide = {}): void {
		if (this.#period > 0) this.#go((wrap(tVh, this.#lapVh) / this.#lapVh) * this.#period, glide);
	}

	/** `scrollTo`, for a place along the lap given in px. */
	scrollToPx(px: number, glide?: Glide): void {
		if (this.#period > 0) this.scrollTo((px / this.#period) * this.#lapVh, glide);
	}

	/** `scrollToPx`, with no loop-vh between: for a lap that is the host's. */
	goToPx(px: number, glide: Glide = {}): void {
		if (this.#period > 0) this.#go(wrap(px, this.#period), glide);
	}

	/** A cut or a glide to `target`, in px along the lap. */
	#go(target: number, glide: Glide): void {
		this.#stopGlide();
		this.#relandTarget = null;
		this.#restored = null;
		const duration = glide.duration ?? 0;
		if (duration > 0) {
			// From where the page is drawn, not from wherever the lead was going.
			const distance = nearestCopyDelta(wrap(this.#current, this.#period), target, this.#period);
			this.#lead = this.#current + distance;
			this.#glide = {
				distance,
				ms: duration * 1000,
				easing: glide.easing ?? easeInOut,
				start: NaN,
				onComplete: glide.onComplete
			};
			this.#settled = false;
			this.#wake();
			return;
		}
		const here = wrap(this.#lead, this.#period);
		const gap = this.#raw - this.#lead;
		const to = this.#raw + nearestCopyDelta(here, target, this.#period);
		const next = to + this.#recenter(to);
		// Held, the write is the release's to make: the cut moves where it puts the scroller back.
		if (this.#frozen) this.#raw = this.#frozenAt = next;
		else {
			this.#offset.write(next);
			this.#raw = this.#offset.read();
		}
		this.#lastRaw = this.#raw;
		this.#lead = this.#raw - gap;
		this.#current = this.#lead;
		// Now, not next frame: a caller can cut somewhere and measure it in one go.
		this.#draw();
		// And a frame to say so, if the loop was still.
		this.#wake();
	}

	/** A glide taken over stops where it has got to, and does not say it landed. */
	#stopGlide(): void {
		if (!this.#glide) return;
		this.#glide = null;
		this.#lead = this.#current;
	}

	#onScroll = () => {
		// Held, whatever moves the scroller is put back on release.
		if (this.#frozen) return;
		const raw = this.#offset.read();
		// The echo of a write this made itself, already credited: nothing moved.
		if (raw === this.#raw) return;
		this.#raw = raw;
		this.#lastScrollAt = performance.now();
		this.#settled = false;
		this.#wake();
	};
	#onTouchStart = () => {
		this.#touching = true;
		this.#touched = true;
		this.#restored = null;
		// A finger stops whatever the browser was doing with the page, a carry too.
		this.#carried = false;
		this.#carriedPx = 0;
		this.#settled = false;
		this.#wake();
	};
	/** Only once the last finger has lifted: a `touchend` with others still down is no lift. */
	#onTouchEnd = (event?: Event) => {
		const touches = (event as TouchEvent | undefined)?.touches;
		if (touches && touches.length > 0) return;
		this.#touching = false;
		this.#settled = false;
		this.#wake();
	};
	/**
	 * A browser cancels a touch's pointer the moment the page starts to pan,
	 * with the finger still down, so only a touch event says it has lifted.
	 */
	#onPointerCancel = (event: Event) => {
		if ((event as PointerEvent).pointerType !== 'touch') this.#onTouchEnd();
	};
	/**
	 * Shown again, from the back/forward cache or a hidden tab: read the offset
	 * as a scroll would, in case it moved while hidden. If it did, that was the
	 * browser and not a fling, so the next frame takes it whole and snaps to it,
	 * as it does a jump to show something. Against the last frame's offset, not
	 * the last scroll event's, which may have come while no frame could.
	 */
	#onShow = () => {
		if (this.#frozen || this.#view?.document?.visibilityState === 'hidden') return;
		if (this.#offset.read() !== this.#lastRaw) this.#shown = true;
		this.#onScroll();
	};

	/**
	 * Ask for a frame, if none is coming. From sleep, the first frame is timed as
	 * if frames had never stopped, one frame after the last: its `dt` is the last
	 * frame's, and the wall-clock rates (a jump, a carry to the top) are taken
	 * over a frame. Whatever moved the page while it slept said so at once, so
	 * a step that arrives now happened now; only a stalled thread could have
	 * held one back, and then a fling reads as a jump, which costs one frame
	 * left unpaced, never a match that is not shown.
	 */
	#wake(): void {
		if (this.#asleep) {
			this.#asleep = false;
			this.#lastFrameAt = 0;
			this.#lastTickAt = performance.now() - 1000 / 60;
		}
		if (!this.#raf) this.#raf = this.#clock.request(this.#tick);
	}

	/**
	 * Nothing left to do: landed, no finger down, nothing waiting to land or be
	 * measured again, no glide on its way, the follower on the lead, and rest
	 * proven and acted on since the page last moved. Held, only the follower
	 * and a glide move, so nothing else is waited for.
	 */
	#still(): boolean {
		const followed = this.#glide === null && this.#current === this.#lead;
		if (this.#frozen) return followed;
		return (
			this.#landed &&
			this.#settled &&
			!this.#touching &&
			this.#relandTarget === null &&
			this.#pendingPeriod === null &&
			followed
		);
	}

	/**
	 * The browser scrolled the content itself: a focus, an anchor,
	 * `scrollIntoView`, Safari's find-in-page. Go where it went, the short way
	 * round. Anything within a pixel of the last draw is that draw coming back.
	 * Under a finger, going there would be a write under it, so the content is
	 * taken back instead: the draw is forgotten, and the next frame makes it again.
	 */
	#onContentScroll = () => {
		const content = this.#content;
		if (!content || !(this.#period > 0)) return;
		const actual = content.scrollTop;
		if (Math.abs(actual - this.#written) <= 1) return;
		if (this.#touching) this.#drawn = NaN;
		else this.scrollToPx(actual);
	};

	/**
	 * A resize arrives as a burst and it is the size at the end of it that
	 * matters, so the re-measure waits for the burst to stop. Nothing here is
	 * urgent: until it runs, the lap is simply the size it was.
	 */
	#onResize = () => {
		clearTimeout(this.#resizeTimer);
		this.#resizeTimer = setTimeout(() => {
			if (this.#content) this.#measureContent();
			else if (this.#lap === 'screens' && this.#runway)
				this.#measure(this.#runway.getBoundingClientRect().height / this.#laps);
		}, RESIZE_QUIET_MS);
	};

	/**
	 * The lap of a page the loop draws: the content's own scroll range, so a
	 * pixel of scrolling is a pixel of page and the browser's own arithmetic
	 * (the distance to a match, to an anchor) comes out right. It ends on a
	 * repeat of its first screen, so the range is the lap and not a screen more.
	 */
	#measureContent = () => {
		const content = this.#content;
		if (!content) return;
		this.#screen = content.clientHeight;
		this.#measure(content.scrollHeight - this.#screen);
	};

	/**
	 * The runway sized in px, where it is not sized in screens: the root, where
	 * the loop draws the page, or the host's element. As many laps as make it
	 * `RUNWAY_PX`, counted again here, since this is the only time it changes.
	 */
	#size(period: number): void {
		const runway = this.#content?.ownerDocument.documentElement ?? this.#runway;
		this.#laps = lapsFor(period);
		// Explicit, because nothing in the root gives it a height: the body is
		// out of the flow, or a screen tall and sticky, which cannot leave the
		// root's box. And a site's `html { height: 100% }` would make it a screen.
		runway?.style.setProperty('height', `${this.#laps * period}px`, 'important');
	}

	/**
	 * The lap, and with it how many loop-vh it is: 800 for screens, the
	 * content's length in screens, and the lap in px where it is the host's.
	 */
	#takePeriod(period: number): void {
		this.#period = period;
		if (this.#content && this.#screen > 0) this.#lapVh = (period / this.#screen) * 100;
		else if (this.#lap === 'element') this.#lapVh = period;
	}

	#measure(period: number): void {
		if (!(period > 0)) return;
		const width = this.#lap === 'screens' ? this.#offset.width() : NaN;
		if (this.#period > 0 && Math.abs(period - this.#period) > PERIOD_EPSILON_PX) {
			// On a touch screen, a lap of screens whose screen changed only in
			// height is the browser's own doing: an in-app browser's toolbar, or a
			// soft keyboard, which come and go as the page is read. It keeps the
			// lap it has. A turn changes the width, and is taken. A lap of content
			// is the content's, and a host's the host's, whatever the screen did.
			if (
				this.#lap === 'screens' &&
				coarse(this.#view) &&
				Math.abs(width - this.#width) <= SAME_WIDTH_PX
			) {
				this.#pendingPeriod = null;
				return;
			}
			// A resize. The write it earns is left for rest to apply, like every
			// other: under a finger or in a coast, a write ends iOS momentum. A lap
			// of content changes whenever an image lands, and a lap of `lvh`
			// whenever an in-app browser resizes its view for a toolbar of its own,
			// mid-coast as often as not.
			this.#pendingPeriod = period;
			this.#pendingWidth = width;
			this.#settled = false;
			this.#wake();
			return;
		}
		if (!this.#landed && this.#frozen) {
			// Landing writes, and a held scroller is written on release: it lands then.
			this.#pendingPeriod = period;
			return;
		}
		this.#pendingPeriod = null;
		this.#width = width;
		if (!this.#landed && this.#lap === 'element') {
			// The offset as it is now, before the runway is sized: the host's
			// element may have scrolled, or been restored to, before it had a lap.
			this.#arrived = this.#offset.read();
			this.#raw = this.#lastRaw = this.#lead = this.#current = this.#arrived;
		}
		if (!this.#landed && this.#lap !== 'screens') {
			// The runway first, or the landing below is clamped to a document too
			// short for it; then the offset the page arrived at, if that cost it.
			this.#size(period);
			if (this.#arrived !== null && this.#offset.read() !== this.#arrived) {
				this.#offset.write(this.#arrived);
				this.#raw = this.#lastRaw = this.#lead = this.#current = this.#offset.read();
			}
			this.#arrived = null;
		}
		this.#takePeriod(period);
		if (!this.#landed) {
			// Landing: fold whatever the offset is, rather than jumping to a fixed
			// one. The browser may have restored scroll, and that means something.
			this.#landed = true;
			const arrived = this.#offset.read();
			const intent = recenterDelta(arrived, period, this.#laps);
			const achieved = this.#shift(intent);
			// A runway not yet at full height clamps the write, and a clamped fold
			// moves the folded coordinate. Remember where it meant to go.
			if (Math.abs(achieved - intent) > 1) {
				this.#relandTarget = arrived + intent;
				this.#relandFrom = this.#raw;
			}
			this.#wake();
		}
	}

	#applyPendingPeriod(): void {
		if (this.#pendingPeriod === null || this.#touching) return;
		const period = this.#pendingPeriod;
		this.#pendingPeriod = null;
		const place = wrap(this.#lead, this.#period);
		const gap = this.#raw - this.#lead;
		// A lap of screens, or a host's, keeps the fraction of it. A lap of content
		// keeps the pixel: what changed is usually below the screen, and the page
		// must not move because of it. A lap that shrank past the place lands on
		// its seam, which is the picture at 0. Unless the page is where a reload
		// restored it and has not been moved since: then the pixel it is at came
		// from folding that offset by a lap the page only had until its fonts
		// arrived, and the offset, folded by the lap there is now, is where the
		// visit left off.
		const along = !this.#content
			? (place / this.#period) * period
			: this.#restored !== null
				? wrap(this.#restored, period)
				: Math.min(place, period);
		const before = this.#raw;
		// The runway changes with the lap, here and nowhere else, so neither
		// ever moves under a finger or in the middle of a coast.
		if (this.#lap !== 'screens') this.#size(period);
		this.#takePeriod(period);
		this.#width = this.#pendingWidth;
		// The copy of that place nearest the offset, so the write is as short as
		// it can be, or none at all, and back towards the middle only as rest
		// would take it there.
		const to = before + nearestCopyDelta(before, along + gap, period);
		const next = to + this.#recenter(to);
		if (next !== this.#offset.read()) this.#offset.write(next);
		this.#raw = this.#offset.read();
		this.#lastRaw = this.#raw;
		this.#lead = this.#raw - gap;
		this.#current = this.#lead;
	}

	/** What rest puts an offset back by: whole laps, once it has drifted past the slack. */
	#recenter(raw: number): number {
		return recenterDelta(raw, this.#period, this.#laps, slackFor(this.#period, this.#laps));
	}

	/**
	 * Move the scroller by `delta` and credit every reader with what the write
	 * achieved, so a fold is never mistaken for a scroll and never leaves a
	 * velocity behind.
	 */
	#shift(delta: number): number {
		if (!delta) return 0;
		const before = this.#offset.read();
		this.#offset.write(before + delta);
		this.#raw = this.#offset.read();
		const achieved = this.#raw - before;
		this.#lastRaw += achieved;
		this.#lead += achieved;
		this.#current += achieved;
		return achieved;
	}

	/**
	 * Put the scroller's offset onto the follower's, so travel the backlog
	 * dropped is dropped from the page too. Otherwise it sits in the offset and
	 * a reload lands the visitor somewhere they never scrolled.
	 */
	#closeGap(): void {
		const gap = this.#raw - this.#lead;
		if (Math.abs(gap) <= 1) return;
		this.#offset.write(this.#raw - gap);
		this.#raw = this.#offset.read();
		this.#lastRaw = this.#raw;
	}

	/**
	 * Whether the browser is carrying the page to its top: a backward rate no
	 * gesture reaches, kept up for more than a lap, or reaching the runway's
	 * first lap. A single step that fast is the browser showing something (a
	 * find, an anchor), and no carry. Not before the page has first rested,
	 * where a step that big is a reload restoring its offset, not under a
	 * finger, and not the step a page shown again finds. A step forward ends
	 * one. Hands back the wall-clock seconds it measured over, or 0 for none.
	 */
	#noteCarried(now: number, shown: boolean): number {
		const seconds = (now - this.#lastTickAt) / 1000;
		this.#lastTickAt = now;
		if (!(seconds > 0) || !(this.#period > 0)) return 0;
		if (shown) {
			this.#carriedPx = 0;
			return seconds;
		}
		const step = this.#raw - this.#lastRaw;
		if (step > 0) this.#carried = false;
		if (step / seconds < -CARRIED_LAPS_PER_S * this.#period) {
			this.#carriedPx -= step;
			const far = this.#carriedPx > this.#period || this.#raw < this.#period;
			if (far && this.#rested && !this.#touching) this.#carried = true;
		} else this.#carriedPx = 0;
		return seconds;
	}

	/** At the runway's top *because the browser put us there*, with no finger down. */
	#toppedOut(): boolean {
		return (
			this.#landed &&
			this.#raw <= 0 &&
			this.#carried &&
			this.#relandTarget === null &&
			!this.#touching &&
			!this.#frozen
		);
	}

	/**
	 * Fold without waiting for rest, at a boundary: only once the page reaches
	 * the runway's end, which is late on purpose. A drag is no exception. iOS
	 * ends a pan the moment the offset is written under it, and the coast its
	 * release would have thrown with it, so a drag folded through mid-runway
	 * stopped dead once a lap; at the end the write is the lesser loss, as the
	 * scroller would clamp the page there anyway. And if the write ends a
	 * coast, most of it has been spent. The end is where the scroller clamps,
	 * a screen short of the runway's last pixel, and it counts as reached while
	 * there is still room for the stream's biggest step, so a wheel notch or
	 * the fastest frame of a fling is never clamped and never loses travel.
	 */
	#foldEarly(): void {
		if (!this.#landed || !(this.#period > 0) || this.#relandTarget !== null) return;
		// Held, nothing is written, even here: the scroller is put back on release.
		if (this.#frozen) return;
		// A page the browser is carrying to its top belongs to `#toppedOut`: a
		// write would end the browser's scroll short of it.
		if (this.#carried) return;
		const delta = recenterDelta(this.#raw, this.#period, this.#laps);
		if (!delta) return;
		const margin = Math.max(this.#period * BOUNDARY_MARGIN, this.#step * STEP_HEADROOM);
		if (this.#raw < margin || this.#raw > this.#offset.max() - margin) this.#shift(delta);
	}

	#tick = (now: number) => {
		this.#raf = 0;
		this.#moved = 0;
		// The first frame, or the first since a sleep: nothing was moving before it.
		const fresh = !this.#lastFrameAt;
		const dt = fresh ? this.#frameDt : Math.min((now - this.#lastFrameAt) / 1000, MAX_DT);
		this.#lastFrameAt = now;
		this.#frameDt = dt;
		// No lap yet: nothing to do until a measurement lands one, which wakes it.
		if (!(this.#period > 0)) {
			this.#asleep = true;
			return;
		}

		// Taken first, on the wall clock, before anything acts on it.
		const shown = this.#shown;
		this.#shown = false;
		const seconds = this.#noteCarried(now, shown);

		// The browser carried the page to its own top (the iOS status-bar tap):
		// cut to the start of the lap, which is the picture offset 0 already
		// promised. The page was held on the way, so what lies between it and
		// the offset is the browser's travel, not a backlog: the cut drops it.
		if (this.#toppedOut()) {
			this.#carried = false;
			this.#carriedPx = 0;
			this.#lead = this.#raw;
			this.scrollTo(0);
		}

		// Finish a landing the runway was too short to take; abandon it the
		// moment the page moves off the clamped offset, because that is the
		// visitor scrolling.
		if (this.#relandTarget !== null && !this.#touching && !this.#frozen) {
			if (Math.abs(this.#raw - this.#relandFrom) > 1) this.#relandTarget = null;
			else {
				this.#shift(this.#relandTarget - this.#raw);
				if (Math.abs(this.#relandTarget - this.#raw) <= 1) this.#relandTarget = null;
				else this.#relandFrom = this.#raw;
			}
		}

		// Rest: the only moment for the gap-close, a parked resize, and the
		// re-center. Nothing on screen changes, because the page draws from the
		// folded coordinate either way. What proves it depends on what moved
		// the page: a coast has no gaps in it, so a finger's stream must go
		// quiet for longer than a wheel's, whose steps have landed as they stop.
		if (
			this.#landed &&
			!this.#frozen &&
			this.#relandTarget === null &&
			!this.#touching &&
			this.#current === this.#lead &&
			now - this.#lastScrollAt > (this.#touched ? COAST_REST_MS : STEP_REST_MS)
		) {
			this.#carried = false;
			this.#carriedPx = 0;
			this.#touched = false;
			this.#step = 0;
			this.#rested = true;
			this.#applyPendingPeriod();
			this.#closeGap();
			this.#shift(this.#recenter(this.#raw));
			this.#settled = true;
		}

		// Whole laps between the page and the follower are folded out; they move
		// nothing on screen.
		const folded = Math.round((this.#raw - this.#lead) / this.#period) * this.#period;
		if (folded) {
			this.#lead += folded;
			this.#current += folded;
		}

		const pxPerVh = this.#period / this.#lapVh;
		// Pacing never applies under a finger: a drag moves the page with it.
		const paced = !this.#touching;

		// Offer the lead everything the page moved, then bound the backlog where
		// one is set: what is beyond it is dropped, never queued. Not zero, so a
		// chunky wheel notch (one ~120px jump) still lands in full over a few
		// frames.
		const delta = this.#raw - this.#lastRaw;
		this.#lastRaw = this.#raw;
		// A scroll or a finger takes over from a glide, wherever it has got to.
		if (delta || this.#touching) this.#stopGlide();
		// While the browser carries the page to its top, the page holds where it
		// is, and the cut takes it to the start of the lap. Swept through, the
		// travel would be laps of page in a few frames, and it is the browser's:
		// not the stream's biggest step, not paced, and not velocity.
		const carried = this.#carried;
		if (!carried) {
			this.#step = Math.max(this.#step, Math.abs(delta));
			this.#lead += delta;
		}
		// A step no gesture makes, in a page the loop draws: the browser moved the
		// window to show something, and that is not a fling to be paced. The
		// backlog would drop most of it and the gap-close would then put the page
		// back, so a match found would never be shown. Bigger than a screen, so a
		// wheel's notch is never one, however short the frame it landed in.
		const big = !carried && this.#content !== null && paced && Math.abs(delta) > this.#screen;
		// In a page that has never rested and no finger has touched, it needs no
		// rate to know it by: nothing the visitor did can be that big yet. It is a
		// reload, and the browser restoring the offset the last visit ended on. And
		// there is often no rate to be had, because it arrives on the page's first
		// frame, which is stamped no later than the page was made.
		const restoring = big && !this.#rested && !this.#touched;
		// What moved while the page was hidden is the browser's too: taken whole,
		// snapped to, and no velocity, rather than swept across.
		const jumped =
			(shown && !carried) ||
			restoring ||
			(big && seconds > 0 && Math.abs(delta) / seconds > JUMP_VH_PER_S * pxPerVh);
		// That offset was folded by the lap the page had then, not the one it was
		// made on a moment ago, before its fonts arrived: fold it by the wrong one
		// and the visitor lands two lap-differences from where they were. So it is
		// remembered, as what a new lap is folded against until the visitor moves
		// the page themselves. And the lap is asked for here, this once, since no
		// observer may have had the chance to say it changed: if it has, it is
		// taken now, with the offset left exactly where the browser put it. A jump
		// is no coast, so that is safe, and the first picture drawn is the right one.
		if (restoring) {
			// Not whole laps of the lap it is read against, if that has changed:
			// the follower lands on the offset itself, folded by the lap below.
			this.#lead -= folded;
			this.#current -= folded;
			this.#restored = this.#raw;
			this.#measureContent();
			if (this.#pendingPeriod !== null) {
				this.#size(this.#pendingPeriod);
				this.#takePeriod(this.#pendingPeriod);
				this.#pendingPeriod = null;
			}
		} else if (delta) this.#restored = null;
		if (paced && !jumped && delta && this.#o.backlogVh !== Infinity) {
			const limit = this.#o.backlogVh * pxPerVh;
			const backlog = this.#lead - this.#current;
			if (backlog > limit) this.#lead = this.#current + limit;
			else if (backlog < -limit) this.#lead = this.#current - limit;
		}

		// After the lead, so `#step` is current and the follower below cannot
		// tell a whole-lap shift happened.
		this.#foldEarly();

		// The follower: the lead itself unless it is eased, then no further than
		// the ceiling allows. Ordinary scrolling never reaches a ceiling; it
		// turns the tail of a fling into a rate the eye can follow. A glide takes
		// the follower there itself, on the wall clock, paced by nothing else.
		const previous = this.#current;
		const glide = this.#glide;
		let landed: (() => void) | undefined;
		if (glide) {
			// From a frame before its first, so that its first frame moves.
			if (Number.isNaN(glide.start)) glide.start = now - dt * 1000;
			const progress = Math.min(1, (now - glide.start) / glide.ms);
			this.#current = this.#lead - glide.distance * (1 - glide.easing(progress));
			if (progress === 1) {
				this.#current = this.#lead;
				this.#glide = null;
				landed = glide.onComplete;
			}
		} else {
			const gap = this.#lead - this.#current;
			this.#current =
				jumped || this.#o.ease === Infinity || Math.abs(gap) < SNAP_EPSILON
					? this.#lead
					: damp(this.#current, this.#lead, this.#o.ease, dt);
			if (paced && !jumped && this.#o.maxVhPerS !== Infinity) {
				const step = this.#current - previous;
				const max = this.#o.maxVhPerS * pxPerVh * dt;
				if (Math.abs(step) > max) this.#current = previous + Math.sign(step) * max;
			}
		}

		const t = this.#tAt(this.#current);
		// A jump is the browser showing something, not the page being moved.
		const moved = jumped ? 0 : nearestCopyDelta(this.#tAt(previous), t, this.#lapVh);
		this.#moved = moved * pxPerVh;
		const velocity = this.#velocity(now, moved, fresh, dt);
		// Before the callback, so it is handed a page already at `t`, and nothing
		// it changes can make the scroll below lay the page out again.
		this.#draw();

		// Frames only while there is something to do, and until the velocity has
		// come to 0. What moves the page again (a scroll, a finger, a resize, a
		// cut) wakes it. Settled before the page hears of this frame, so a
		// callback that throws cannot stop the loop, and one that destroys it
		// takes the next frame away with it.
		if (!this.#still() || velocity !== 0) this.#wake();
		else if (!this.#raf) this.#asleep = true;
		this.#frame?.({ t, velocity, dt });
		landed?.();
	};

	/**
	 * How fast the follower moves, in loop-vh per second: its travel over the
	 * last `VELOCITY_MS` of wall clock, not this frame's move over this frame's
	 * clamped length. So a frame with no scroll event in it does not read as a
	 * stop, a notch does not read as a spike, and the frame after a stall reads
	 * the rate across the stall. `fresh` is a first frame, or the first after a
	 * sleep: the page was where it is until a frame ago.
	 */
	#velocity(now: number, moved: number, fresh: boolean, dt: number): number {
		const trail = this.#trail;
		if (fresh) {
			trail.length = 0;
			trail.push(now - dt * 1000, this.#travel);
		}
		this.#travel += moved;
		trail.push(now, this.#travel);
		const from = now - VELOCITY_MS;
		// One sample at or before the window opened, to measure from, and all since.
		while (trail.length > 4 && trail[2] <= from) trail.splice(0, 2);
		const [at, was, next, then] = trail;
		// The travel as the window opened: between the samples either side of it,
		// or where the oldest one found it, if even that is inside the window.
		const past = at < from ? was + ((then - was) * (from - at)) / (next - at) : was;
		return ((this.#travel - past) / VELOCITY_MS) * 1000;
	}

	/**
	 * Put the content where the loop is. Asked only when the place changes, and
	 * what is remembered is what the content says it did, not what it was asked:
	 * a draw that a stale lap clamped would otherwise read back as the browser's
	 * own scroll, and be adopted, every frame. Layout is settled the moment
	 * after a scroll, so that read is free, and so is measuring the lap again:
	 * the one check that sees what a `ResizeObserver` on the children cannot.
	 */
	#draw(): void {
		const content = this.#content;
		if (!content || !(this.#period > 0)) return;
		const place = wrap(this.#current, this.#period);
		if (place === this.#drawn) return;
		this.#drawn = place;
		content.scrollTo({ top: place, behavior: 'instant' });
		this.#written = content.scrollTop;
		this.#measureContent();
	}

	#tAt(px: number): number {
		return (wrap(px, this.#period) / this.#period) * this.#lapVh;
	}
}
