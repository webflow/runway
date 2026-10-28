import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAP_VH, lapsFor, recenterDelta, slackFor } from './loop';
import { RunwayScroll, type RunwayOptions } from './runway';

/** Inline declarations, with their priorities, and a word to whoever lays the page out. */
class FakeStyle {
	#declared = new Map<string, { value: string; priority: string }>();
	/** Told of every change, `''` for a declaration taken away: where a fake does what layout would. */
	onset: ((property: string, value: string) => void) | undefined;
	get size() {
		return this.#declared.size;
	}
	getPropertyValue(property: string) {
		return this.#declared.get(property)?.value ?? '';
	}
	getPropertyPriority(property: string) {
		return this.#declared.get(property)?.priority ?? '';
	}
	setProperty(property: string, value: string, priority = '') {
		this.#declared.set(property, { value, priority });
		this.onset?.(property, value);
	}
	removeProperty(property: string) {
		this.#declared.delete(property);
		this.onset?.(property, '');
	}
}

/** A scrolling box: clamps writes as a browser would, and announces nothing on its own. */
class FakeBox {
	#top = 0;
	scrollHeight = 0;
	/** A box's lap is eight of its screens. */
	clientHeight = LAP / 8;
	clientWidth = 400;
	style = new FakeStyle();
	/** WebKit keeps a scroll offset in whole pixels, and cuts the rest off. */
	whole = false;
	#listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
	get scrollTop() {
		return this.#top;
	}
	set scrollTop(y: number) {
		const top = Math.max(0, Math.min(y, this.scrollHeight - this.clientHeight));
		this.#top = this.whole ? Math.trunc(top) : top;
	}
	/** The engine's only write path: the options form, so `scroll-behavior` cannot bite. */
	scrollTo(options: ScrollToOptions) {
		if (options.top !== undefined) this.scrollTop = options.top;
	}
	/** As a browser does: a listener added with a `signal` is taken away when it aborts. */
	addEventListener(
		type: string,
		fn: EventListenerOrEventListenerObject | null,
		options?: boolean | AddEventListenerOptions
	) {
		const signal = typeof options === 'object' ? options.signal : undefined;
		if (!fn || signal?.aborted) return;
		if (!this.#listeners.has(type)) this.#listeners.set(type, new Set());
		this.#listeners.get(type)!.add(fn);
		signal?.addEventListener('abort', () => this.removeEventListener(type, fn));
	}
	removeEventListener(type: string, fn: EventListenerOrEventListenerObject | null) {
		if (fn) this.#listeners.get(type)?.delete(fn);
	}
	/** How many listeners are on it, of any type. */
	get listening() {
		let n = 0;
		for (const fns of this.#listeners.values()) n += fns.size;
		return n;
	}
	dispatchEvent(event: Event): boolean {
		for (const fn of this.#listeners.get(event.type) ?? [])
			typeof fn === 'function' ? fn(event) : fn.handleEvent(event);
		return true;
	}
	/** The engine inserts its runway here; the box's own height is set by hand. */
	append() {}
	/** The browser moved the box: the offset changes, then a scroll event says so. */
	scroll(y: number) {
		this.scrollTop = y;
		this.dispatchEvent(new Event('scroll'));
	}
}

/** A body: a lap and a screen of content, a screen high, holding two things that can change size. */
class FakeContent extends FakeBox {
	children: unknown[] = [{}, {}];
	ownerDocument: unknown = null;
	constructor() {
		super();
		this.scrollHeight = LAP + SCREEN;
		this.clientHeight = SCREEN;
	}
}

/**
 * A window that scrolls: `scrollY`, `scrollTo`, a document to measure the
 * bottom from, and no `scrollTop` to be mistaken for a box. The document is
 * one object, the same whenever it is asked for, because a body is known by
 * being that document's. Its height is what the declarations on the root and
 * the body make it, as layout would: a body given a height of its own folds
 * the document down to a screen, a root given one in px is that tall, and
 * with neither the document is as tall as what the body holds.
 */
class FakeWindow {
	#box = new FakeBox();
	/** Chrome's, unless a test makes it WebKit's. */
	navigator = { vendor: 'Google Inc.' };
	/** A mouse's, unless a test makes it a phone's. */
	pointer: 'fine' | 'coarse' = 'fine';
	matchMedia(query: string) {
		return { matches: query === `(pointer: ${this.pointer})` };
	}
	readonly document: {
		documentElement: FakeBox;
		body: FakeContent;
		compatMode: string;
		createElement(tag: string): unknown;
	};
	constructor() {
		const body = new FakeContent();
		this.#box.clientHeight = SCREEN;
		this.document = {
			documentElement: this.#box,
			body,
			compatMode: 'CSS1Compat',
			// The one document the suite has elements from: the stub of the global.
			createElement: (tag) => document.createElement(tag)
		};
		body.ownerDocument = this.document;
		const lay = (height: number) => {
			this.#box.scrollHeight = height;
			// A document that got shorter takes the offset with it.
			this.#box.scrollTop = this.#box.scrollTop;
		};
		body.style.onset = (property, value) => {
			if (property === 'height' && value) lay(SCREEN);
		};
		this.#box.style.onset = (property, value) => {
			if (property !== 'height') return;
			const px = /^(\d+(?:\.\d+)?)px$/.exec(value);
			lay(px ? Number(px[1]) : body.scrollHeight);
		};
	}
	get scrollY() {
		return this.#box.scrollTop;
	}
	set scrollHeight(h: number) {
		this.#box.scrollHeight = h;
	}
	/** The browser moved the window: not through `scrollTo`, which is the engine's way in. */
	scroll(y: number) {
		this.#box.scroll(y);
	}
	scrollTo(options: ScrollToOptions) {
		this.#box.scrollTo(options);
	}
	addEventListener(
		type: string,
		fn: EventListenerOrEventListenerObject | null,
		options?: boolean | AddEventListenerOptions
	) {
		this.#box.addEventListener(type, fn, options);
	}
	removeEventListener(type: string, fn: EventListenerOrEventListenerObject | null) {
		this.#box.removeEventListener(type, fn);
	}
	get listening() {
		return this.#box.listening;
	}
	dispatchEvent(event: Event) {
		return this.#box.dispatchEvent(event);
	}
}

const LAP = 4000;
const SCREEN = 800;
/** Copies of the lap in a box's runway, and in a body's whose lap is `LAP`. */
const LAPS = lapsFor(LAP);
/** The runway's middle, for a lap `period` long. */
const mid = (period: number) => Math.floor(lapsFor(period) / 2) * period;
const MIDDLE = mid(LAP);
/** How far a box's offset drifts from the middle before rest puts it back. */
const SLACK = slackFor(LAP, LAPS);
/** The lap is always `LAP_VH` loop-vh, so a loop-vh is this many pixels. */
const PX_PER_VH = LAP / LAP_VH;
/** The runway is exactly `LAPS` laps, so the scroller stops a screen short of its last pixel. */
const MAX = LAP * LAPS - LAP / 8;
/** The pacing a site opts into; nothing is paced unless a test says so. */
const PACED = { ease: 9, maxVhPerS: 500, backlogVh: 200 };

let queue: FrameRequestCallback[] = [];
/** What each handle `requestAnimationFrame` gave out asked for, so it can be cancelled. */
let handles = new Map<number, FrameRequestCallback>();
let now = 0;

/** Run the queued animation frames, `ms` apart on a clock the engine also reads. */
function frames(n = 1, ms = 16) {
	for (let i = 0; i < n; i++) {
		now += ms;
		const q = queue;
		queue = [];
		for (const cb of q) cb(now);
	}
}

/**
 * Scroll events every frame, `step` px each, `delta` px in all: a drag or a
 * coast, never a jump. Relative, because a fold can move the box a whole lap
 * mid-walk and an absolute target would then never be reached.
 */
function walk(box: FakeBox, delta: number, step = 50) {
	const n = Math.ceil(Math.abs(delta) / step);
	for (let i = 0; i < n; i++) {
		box.scroll(box.scrollTop + delta / n);
		frames(1);
	}
}

/** A wheel notch: one jump, one scroll event, then `gap` ms with nothing at all. */
function notch(box: FakeBox, px: number, gap = 100) {
	box.scroll(box.scrollTop + px);
	frames(Math.round(gap / 16));
}

const onLap = (px: number) => ((px % LAP) + LAP) % LAP;

/** The box moved to `y` a half-lap step a frame, then left to rest there. */
function outTo(box: FakeBox, y: number) {
	walk(box, y - box.scrollTop, LAP / 2);
	frames(60);
}

function boot<T extends FakeBox | FakeWindow = FakeBox>(
	over: Partial<RunwayOptions> = {},
	box: T = new FakeBox() as T
): { engine: RunwayScroll; box: T } {
	box.scrollHeight = LAP * LAPS;
	const engine = new RunwayScroll({ scroller: box as unknown as HTMLElement, ...over });
	frames(1);
	return { engine, box };
}

/** Every element the engine has made, in order: one runway per engine. */
interface FakeElement {
	style: { cssText: string };
	attributes: Record<string, string>;
	removed: boolean;
}
let made: FakeElement[] = [];

/** The only DOM the engine asks for: an element to be the runway. */
function fakeDocument() {
	return {
		createElement: () => {
			const element: FakeElement = { style: { cssText: '' }, attributes: {}, removed: false };
			made.push(element);
			return {
				...element,
				setAttribute: (name: string, value: string) => (element.attributes[name] = value),
				// As tall as the laps the engine declared, each a lap long.
				getBoundingClientRect: () => ({
					height: LAP * (Number(/height:(\d+)/.exec(element.style.cssText)?.[1] ?? 0) / LAP_VH)
				}),
				remove: () => (element.removed = true)
			};
		}
	};
}

beforeEach(() => {
	queue = [];
	now = 1000;
	made = [];
	vi.stubGlobal('document', fakeDocument());
	handles = new Map();
	vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
		queue.push(cb);
		handles.set(handles.size + 1, cb);
		return handles.size;
	});
	vi.stubGlobal('cancelAnimationFrame', (handle: number) => {
		const cb = handles.get(handle);
		queue = queue.filter((queued) => queued !== cb);
	});
	vi.spyOn(performance, 'now').mockImplementation(() => now);
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('the runway', () => {
	it('inserts one, four laps tall, and takes it away again', () => {
		const { engine } = boot();
		expect(made).toHaveLength(1);
		const [runway] = made;
		expect(runway.attributes['aria-hidden']).toBe('true');
		// A box's screen is the box, so its lap is a percentage of it.
		expect(runway.style.cssText).toContain(`height:${LAPS * LAP_VH}%`);
		// Nothing for a flex or grid parent to lay out, and nothing to click.
		expect(runway.style.cssText).toContain('width:0');
		expect(runway.style.cssText).toContain('pointer-events:none');
		expect(runway.removed).toBe(false);
		engine.destroy();
		expect(runway.removed).toBe(true);
	});

	it('measures the window against the viewport at its largest', () => {
		const win = new FakeWindow();
		boot({ scroller: win as unknown as Window }, win);
		const [runway] = made;
		// `lvh` last, so it wins where it is understood and `vh` covers where it is not.
		expect(runway.style.cssText).toContain(
			`height:${lapsFor(8 * SCREEN) * LAP_VH}vh;height:${lapsFor(8 * SCREEN) * LAP_VH}lvh`
		);
	});

	it('stops driving the page once it is destroyed', () => {
		const { engine, box } = boot();
		expect(box.listening).toBeGreaterThan(0);
		engine.destroy();
		expect(box.listening).toBe(0);
		box.scroll(MIDDLE + 300);
		frames(5);
		expect(engine.tPx).toBe(0);
	});
});

describe('the frame callback', () => {
	it('reports the loop coordinate in loop-vh, on each frame the page moves', () => {
		const seen: Array<{ t: number; velocity: number; dt: number }> = [];
		const { box } = boot({ frame: (f) => seen.push(f) });
		expect(seen.length).toBeGreaterThan(0);
		expect(seen.at(-1)!.t).toBe(0);
		box.scroll(MIDDLE + LAP / 4);
		frames(1);
		expect(seen.at(-1)!.t).toBeCloseTo(LAP_VH / 4, 6);
		// A quarter of a lap, in a window of 100 ms that was still before it.
		expect(seen.at(-1)!.velocity).toBeCloseTo(LAP_VH / 4 / 0.1, 6);
	});

	it('keeps the loop going when it throws', () => {
		let broken = false;
		const { engine, box } = boot({
			frame: () => {
				if (broken) throw new Error('the page broke');
			}
		});
		broken = true;
		box.scroll(MIDDLE + 400);
		expect(() => frames(1)).toThrow('the page broke');
		// The next frame was asked for before the page was called.
		expect(queue).toHaveLength(1);
		broken = false;
		frames(20);
		expect(engine.tPx).toBe(400);
		expect(queue).toHaveLength(0);
	});

	it('leaves no frame behind when it destroys the loop', () => {
		let engine: RunwayScroll | null = null;
		const { box, engine: made } = boot({
			frame: ({ t }) => {
				if (t > 0) engine?.destroy();
			}
		});
		engine = made;
		box.scroll(MIDDLE + 400);
		frames(1);
		expect(queue).toHaveLength(0);
	});
});

describe('velocity', () => {
	it('is the rate over the last 100 ms, so a frame with no scroll in it is no stop', () => {
		const seen: number[] = [];
		const { box } = boot({ frame: (f) => seen.push(f.velocity) });
		// A display drawing 120 frames a second, and a scroll event every other one.
		for (let i = 0; i < 40; i++) {
			if (i % 2 === 0) box.scroll(box.scrollTop + 20);
			frames(1, 8);
		}
		// 20px every 16 ms is 250 loop-vh a second, on the frames between too.
		for (const velocity of seen.slice(-12)) expect(Math.abs(velocity - 250)).toBeLessThan(35);
	});

	it("reads the rate across a stalled frame, not that frame's clamped share of it", () => {
		const seen: number[] = [];
		const { box } = boot({ frame: (f) => seen.push(f.velocity) });
		// 50px every 16 ms: 625 loop-vh a second.
		for (let i = 0; i < 10; i++) {
			box.scroll(box.scrollTop + 50);
			frames(1);
		}
		expect(seen.at(-1)).toBeCloseTo(625, 6);
		// The thread stalls for 300 ms while the page goes on at the same rate, and
		// the frame that ends the stall brings its scroll event with it.
		now += 300;
		box.scroll(box.scrollTop + 50 * (300 / 16));
		frames(1, 0);
		expect(seen.at(-1)).toBeCloseTo(625, 6);
	});

	it('does not count a cut, or a step the browser took to show something', () => {
		const seen: number[] = [];
		const { engine, win } = bootContent({ ...PACED, frame: (f) => seen.push(f.velocity) });
		engine.scrollTo(200);
		frames(1);
		expect(seen.at(-1)).toBe(0);
		frames(30);
		// A find, a minute later: taken whole, and not as movement.
		now += 60_000;
		scrollWindow(win, win.scrollY + 3000);
		frames(1);
		// 1600px, and 3000 on round a lap of 4000.
		expect(engine.tPx).toBeCloseTo(600, 6);
		expect(seen.at(-1)).toBe(0);
	});

	it('comes to 0 on the last frame before the loop stops, and not a frame sooner', () => {
		const seen: number[] = [];
		const { box } = boot({ ease: 3, frame: (f) => seen.push(f.velocity) });
		walk(box, 800);
		frames(300);
		expect(queue).toHaveLength(0);
		expect(seen.at(-1)).toBe(0);
		expect(seen.at(-2)).toBeGreaterThan(0);
	});
});

describe('landing', () => {
	it('folds a cold load into the middle of the runway, at the start of the lap', () => {
		const { engine, box } = boot();
		expect(box.scrollTop).toBe(MIDDLE);
		expect(engine.tPx).toBe(0);
		expect(engine.t).toBe(0);
	});

	it('keeps a restored offset, folded rather than reset', () => {
		const box = new FakeBox();
		box.scrollHeight = LAP * LAPS;
		box.scrollTop = 0.3 * LAP;
		const { engine } = boot({}, box);
		expect(box.scrollTop).toBe(MIDDLE + 0.3 * LAP);
		expect(engine.tPx).toBeCloseTo(0.3 * LAP, 6);
	});

	it('drives the window the same way as a box', () => {
		const win = new FakeWindow();
		// Its laps are counted from its screen, eight to a lap.
		const laps = lapsFor(8 * SCREEN);
		const middle = (laps / 2) * LAP;
		const max = laps * LAP - SCREEN;
		win.scrollHeight = laps * LAP;
		const engine = new RunwayScroll({ scroller: win as unknown as Window });
		frames(1);
		expect(engine.laps).toBe(laps);
		expect(win.scrollY).toBe(middle);
		expect(engine.tPx).toBe(0);
		win.scrollTo({ top: middle + 300 });
		win.dispatchEvent(new Event('scroll'));
		frames(1);
		expect(engine.tPx).toBe(300);
		// Its bottom is read from the document: a screen short of the runway.
		win.scrollTo({ top: max - 100 });
		win.dispatchEvent(new Event('scroll'));
		frames(1);
		expect(win.scrollY).toBe(max - 100 + recenterDelta(max - 100, LAP, laps));
		expect(engine.tPx).toBe(onLap(max - 100));
	});

	/** A box restored to `y` whose runway is not laid out yet: it scrolls `laps` laps, no more. */
	function bootShort(y: number, laps: number) {
		const box = new FakeBox();
		box.scrollHeight = laps * LAP + box.clientHeight;
		box.scrollTop = y;
		const engine = new RunwayScroll({ scroller: box as unknown as HTMLElement });
		return { engine, box };
	}

	it('credits a landing the runway is too short to take with what the write achieved', () => {
		const { engine, box } = bootShort(0.3 * LAP, 2.5);
		// The fold to the middle was clamped at the box's bottom, and every reader
		// was given where the box went, not where the fold asked it to go.
		expect(box.scrollTop).toBe(2.5 * LAP);
		expect(engine.rawScroll).toBe(2.5 * LAP);
		expect(engine.tPx).toBeCloseTo(onLap(2.5 * LAP), 6);
		// Still short: it keeps asking, and writes nothing more.
		frames(5);
		expect(box.scrollTop).toBe(2.5 * LAP);
		expect(queue).toHaveLength(1);
	});

	it('finishes that landing once the runway has its height', () => {
		const { engine, box } = bootShort(0.3 * LAP, 2.5);
		frames(2);
		box.scrollHeight = LAP * LAPS;
		frames(1);
		expect(box.scrollTop).toBe(MIDDLE + 0.3 * LAP);
		expect(engine.tPx).toBeCloseTo(0.3 * LAP, 6);
		// Paid in full: nothing more is owed, and the page comes to rest.
		const writes = vi.spyOn(box, 'scrollTo');
		frames(60);
		expect(writes).not.toHaveBeenCalled();
		expect(queue).toHaveLength(0);
	});

	it('abandons that landing the moment the page moves', () => {
		const { engine, box } = bootShort(0.3 * LAP, 2.5);
		const writes = vi.spyOn(box, 'scrollTo');
		// The visitor scrolls, and the runway is laid out, before the next frame.
		box.scroll(2.5 * LAP - 300);
		box.scrollHeight = LAP * LAPS;
		frames(1);
		// No yank to where the landing meant to go: where the visitor is, is the place.
		expect(writes).not.toHaveBeenCalled();
		expect(engine.tPx).toBeCloseTo(onLap(2.5 * LAP - 300), 6);
		// And rest re-centers it by whole laps, as any other.
		frames(60);
		expect(Math.abs(box.scrollTop - MIDDLE)).toBeLessThanOrEqual(LAP / 2);
		expect(onLap(box.scrollTop)).toBeCloseTo(onLap(2.5 * LAP - 300), 6);
		expect(engine.tPx).toBeCloseTo(onLap(2.5 * LAP - 300), 6);
	});
});

describe('the write path', () => {
	it('writes only through scrollTo, and only instantly', () => {
		const box = new FakeBox();
		const writes = vi.spyOn(box, 'scrollTo');
		const { engine } = boot({}, box);
		// A landing fold, then a coast and the fold it earns at rest.
		walk(box, 1.3 * LAP);
		frames(60);
		engine.scrollTo(0);
		// A `scrollTop = y` anywhere in the engine would leave this empty.
		expect(writes).toHaveBeenCalled();
		for (const [options] of writes.mock.calls) {
			// `behavior: 'auto'` would defer to the page's `scroll-behavior`, and a
			// fold that animates across a lap is a fold you can see.
			expect(options.behavior).toBe('instant');
		}
	});
});

describe('native by default', () => {
	it('draws exactly what the browser scrolled, in the frame it happened', () => {
		const { engine, box } = boot();
		box.scroll(MIDDLE + 3000);
		frames(1);
		expect(engine.tPx).toBe(3000);
		// A chunky wheel notch lands whole: nothing eases it and nothing caps it.
		box.scroll(box.scrollTop + 120);
		frames(1);
		expect(engine.tPx).toBe(3120);
	});

	it('treats a pacing option that is not positive as off', () => {
		const { engine, box } = boot({ ease: 0, maxVhPerS: 0, backlogVh: 0 });
		box.scroll(MIDDLE + 3000);
		frames(1);
		expect(engine.tPx).toBe(3000);
	});
});

describe('the fold', () => {
	it('leaves an offset inside the slack where it is at rest, and writes nothing', () => {
		const { engine, box } = boot();
		const writes = vi.spyOn(box, 'scrollTo');
		walk(box, 1.3 * LAP);
		frames(60);
		expect(writes).not.toHaveBeenCalled();
		expect(box.scrollTop).toBeCloseTo(MIDDLE + 1.3 * LAP, 6);
		expect(engine.tPx).toBeCloseTo(0.3 * LAP, 6);
	});

	it('waits for rest past the slack, then moves whole laps and leaves the lap coordinate alone', () => {
		const { engine, box } = boot();
		outTo(box, MIDDLE + SLACK - 0.7 * LAP);
		expect(box.scrollTop).toBeCloseTo(MIDDLE + SLACK - 0.7 * LAP, 6);
		walk(box, 1.3 * LAP);
		// Scroll events every frame: no rest, so nothing has been written.
		expect(box.scrollTop).toBeCloseTo(MIDDLE + SLACK + 0.6 * LAP, 6);
		frames(60);
		// Back within half a lap of the middle, by as many laps as it takes.
		expect(Math.abs(box.scrollTop - MIDDLE)).toBeLessThanOrEqual(LAP / 2);
		expect(onLap(box.scrollTop)).toBeCloseTo(onLap(SLACK + 0.6 * LAP), 6);
		expect(engine.tPx).toBeCloseTo(onLap(SLACK + 0.6 * LAP), 6);
	});

	it('never corrects for merely crossing the seam', () => {
		const { box } = boot();
		walk(box, 0.4 * LAP);
		frames(60);
		expect(box.scrollTop).toBe(MIDDLE + 0.4 * LAP);
		walk(box, -0.8 * LAP);
		frames(60);
		expect(box.scrollTop).toBe(MIDDLE - 0.4 * LAP);
	});

	it('never writes under a finger in the middle of the runway, which would end an iOS pan', () => {
		const { engine, box } = boot();
		outTo(box, MIDDLE + SLACK - 0.3 * LAP);
		box.dispatchEvent(new Event('touchstart'));
		walk(box, 0.6 * LAP, 200);
		frames(120);
		// Past the slack, finger still down: nothing written.
		expect(box.scrollTop).toBeCloseTo(MIDDLE + SLACK + 0.3 * LAP, 6);
		expect(engine.touching).toBe(true);
		expect(engine.tPx).toBeCloseTo(onLap(SLACK + 0.3 * LAP), 6);
		// Lifted and quiet: rest folds it.
		box.dispatchEvent(new Event('touchend'));
		frames(120);
		expect(Math.abs(box.scrollTop - MIDDLE)).toBeLessThanOrEqual(LAP / 2);
		expect(engine.tPx).toBeCloseTo(onLap(SLACK + 0.3 * LAP), 6);
	});

	it('credits the follower with what a re-center the scroller clamped achieved', () => {
		const seen: number[] = [];
		const { engine, box } = boot({ frame: (f) => seen.push(f.velocity) });
		// Up past the slack, never resting on the way.
		walk(box, -(SLACK + 0.3 * LAP), LAP / 2);
		const walked = seen.length;
		const out = box.scrollTop;
		// The box is cut short of the middle before the page rests: the
		// re-center can only go part of the way.
		const max = out + 12.5 * LAP;
		box.scrollHeight = max + box.clientHeight;
		frames(60);
		expect(box.scrollTop).toBe(max);
		expect(engine.rawScroll).toBe(max);
		// The follower went where the box went, not where the fold asked it to,
		// and in the frame the write was made: no later frame reads the rest of
		// the way as the page moving on. The walk was up, so all that is left of
		// it is a velocity coming back to 0 from below.
		expect(engine.tPx).toBeCloseTo(onLap(max), 6);
		for (const velocity of seen.slice(walked)) expect(velocity).toBeLessThanOrEqual(0);
		// So once the box has its height back, the next step reads as the step it is.
		box.scrollHeight = LAP * LAPS;
		box.scroll(max - 100);
		frames(1);
		expect(engine.tPx).toBeCloseTo(onLap(max - 100), 6);
	});
});

describe('rest', () => {
	it('comes between the notches of a wheel, so a steady roll is re-centered there', () => {
		const { engine, box } = boot();
		outTo(box, MIDDLE + SLACK - LAP);
		let t = onLap(SLACK - LAP);
		// Two laps down, past the slack, and four back up, 120px a notch, 100ms
		// apart: never the long quiet a coast needs to prove it has ended.
		for (const px of [...Array<number>(66).fill(120), ...Array<number>(133).fill(-120)]) {
			notch(box, px);
			t = onLap(t + px);
			expect(engine.tPx).toBeCloseTo(t, 6);
			// Folded between notches, so never more than a notch past the slack.
			expect(Math.abs(box.scrollTop - MIDDLE)).toBeLessThanOrEqual(SLACK + 120);
		}
	});

	it('takes the long quiet once a finger has been down, since a coast has no gaps', () => {
		const { box } = boot();
		outTo(box, MIDDLE + SLACK);
		box.dispatchEvent(new Event('touchstart'));
		walk(box, 0.4 * LAP);
		box.dispatchEvent(new Event('touchend'));
		// The coast: events every frame, past the slack, nowhere near an end.
		walk(box, 0.2 * LAP);
		const coasted = box.scrollTop;
		// A wheel's quiet has passed; a coast's has not.
		frames(4);
		expect(box.scrollTop).toBe(coasted);
		frames(7);
		expect(box.scrollTop).toBe(coasted + recenterDelta(coasted, LAP, LAPS, SLACK));
		expect(box.scrollTop).not.toBe(coasted);
	});
});

describe('sleep', () => {
	it('asks for no frames once it has come to rest, and the last frame is still', () => {
		const seen: Array<{ t: number; velocity: number }> = [];
		const { box } = boot({ frame: (f) => seen.push(f) });
		walk(box, 600);
		frames(20);
		expect(queue).toHaveLength(0);
		expect(seen.at(-1)!.velocity).toBe(0);
		const calls = seen.length;
		frames(60);
		expect(seen).toHaveLength(calls);
	});

	it('wakes for a scroll, and times its first frame as the last one was', () => {
		const seen: Array<{ t: number; velocity: number; dt: number }> = [];
		const { box } = boot({ frame: (f) => seen.push(f) });
		frames(20);
		expect(queue).toHaveLength(0);
		now += 5000;
		box.scroll(box.scrollTop + 80);
		expect(queue).toHaveLength(1);
		frames(1);
		expect(seen.at(-1)!.t).toBeCloseTo(80 / PX_PER_VH, 6);
		expect(seen.at(-1)!.dt).toBeCloseTo(0.016, 6);
		// Still until a frame ago, then the step: over the window, not the frame.
		expect(seen.at(-1)!.velocity).toBeCloseTo(80 / PX_PER_VH / 0.1, 6);
	});

	it('is not woken by the echo of its own write', () => {
		const { box } = boot();
		// Past the slack, so rest moves the box back by whole laps.
		outTo(box, MIDDLE + SLACK);
		walk(box, 0.6 * LAP);
		frames(20);
		expect(Math.abs(box.scrollTop - MIDDLE)).toBeLessThanOrEqual(LAP / 2);
		expect(queue).toHaveLength(0);
		// That write's scroll event, arriving after it: nothing moved.
		box.dispatchEvent(new Event('scroll'));
		expect(queue).toHaveLength(0);
	});

	it('wakes for a cut, and reports it', () => {
		const seen: Array<{ t: number }> = [];
		const { engine } = boot({ frame: (f) => seen.push(f) });
		frames(20);
		expect(queue).toHaveLength(0);
		engine.scrollTo(200);
		expect(queue).toHaveLength(1);
		frames(1);
		expect(seen.at(-1)!.t).toBeCloseTo(200, 6);
		frames(20);
		expect(queue).toHaveLength(0);
	});

	it('ticks while a finger is down, and sleeps once it has lifted and the page is still', () => {
		const { box } = boot();
		frames(20);
		box.dispatchEvent(new Event('touchstart'));
		expect(queue).toHaveLength(1);
		walk(box, 300);
		frames(30);
		expect(queue).toHaveLength(1);
		box.dispatchEvent(new Event('touchend'));
		frames(20);
		expect(queue).toHaveLength(0);
	});
});

describe('a finger', () => {
	it('is still down when the browser cancels its pointer to pan', () => {
		const { engine, box } = boot();
		box.dispatchEvent(new Event('touchstart'));
		// What a browser sends as a drag becomes a pan: the finger has not lifted.
		box.dispatchEvent(Object.assign(new Event('pointercancel'), { pointerType: 'touch' }));
		expect(engine.touching).toBe(true);
		box.dispatchEvent(new Event('touchend'));
		expect(engine.touching).toBe(false);
	});

	it('keeps the page unwritten while it holds still, however long', () => {
		const { box } = boot();
		box.dispatchEvent(new Event('touchstart'));
		box.dispatchEvent(Object.assign(new Event('pointercancel'), { pointerType: 'touch' }));
		// Off the band, then held: rest would re-center it, a finger mustn't be.
		walk(box, 0.6 * LAP);
		const held = box.scrollTop;
		frames(30);
		expect(box.scrollTop).toBe(held);
	});

	it('is down until the last of two has lifted', () => {
		const { engine, box } = boot();
		outTo(box, MIDDLE + SLACK - 0.3 * LAP);
		const lift = (left: number) =>
			box.dispatchEvent(Object.assign(new Event('touchend'), { touches: Array(left).fill({}) }));
		box.dispatchEvent(new Event('touchstart'));
		box.dispatchEvent(new Event('touchstart'));
		// Past the slack under two fingers, and one lifts: rest would re-center
		// it, and a finger is still down.
		walk(box, 0.6 * LAP);
		const writes = vi.spyOn(box, 'scrollTo');
		lift(1);
		expect(engine.touching).toBe(true);
		frames(30);
		expect(writes).not.toHaveBeenCalled();
		lift(0);
		expect(engine.touching).toBe(false);
		frames(30);
		expect(writes).toHaveBeenCalled();
		expect(Math.abs(box.scrollTop - MIDDLE)).toBeLessThanOrEqual(LAP / 2);
	});
});

describe('the page shown again', () => {
	/** A paced loop in a window that has come to rest, and what each frame said. */
	function bootPaced() {
		const seen: Array<{ t: number; velocity: number }> = [];
		const win = new FakeWindow();
		const { engine } = boot(
			{ scroller: win as unknown as Window, ...PACED, frame: (f) => seen.push(f) },
			win
		);
		frames(60);
		return { engine, win, seen };
	}

	it('takes whatever moved while it was hidden whole, and snaps to it', () => {
		for (const type of ['pageshow', 'visibilitychange']) {
			const { engine, win, seen } = bootPaced();
			expect(queue).toHaveLength(0);
			// Back from the back/forward cache, or a hidden tab, somewhere else, with
			// no scroll event: no fling to pace, and nothing to sweep across.
			win.scrollTo({ top: win.scrollY + 3000 });
			win.dispatchEvent(new Event(type));
			frames(1);
			expect(engine.tPx, type).toBe(3000);
			expect(seen.at(-1)!.velocity, type).toBe(0);
			frames(60);
			expect(engine.tPx, type).toBe(3000);
		}
	});

	it('paces the next scroll as ever, if nothing moved while it was hidden', () => {
		const { engine, win } = bootPaced();
		win.dispatchEvent(new Event('visibilitychange'));
		frames(20);
		win.scroll(win.scrollY + 3000);
		frames(1);
		expect(engine.tPx).toBeLessThan(3000);
		frames(120);
		expect(engine.tPx).toBeCloseTo(200 * PX_PER_VH, 6);
	});
});

describe('the ends of the runway', () => {
	it('are far enough off that a run of flicks with no rest between them writes nothing', () => {
		const { engine, box } = boot();
		const writes = vi.spyOn(box, 'scrollTo');
		// Seventy laps down, flick after flick: each finger lands while the last
		// flick still coasts, so the page never goes quiet long enough to rest.
		for (let flick = 0; flick < 70; flick++) {
			box.dispatchEvent(new Event('touchstart'));
			walk(box, 0.2 * LAP, 100);
			box.dispatchEvent(new Event('touchend'));
			walk(box, 0.8 * LAP, 100);
		}
		expect(writes).not.toHaveBeenCalled();
		expect(box.scrollTop).toBe(MIDDLE + 70 * LAP);
		expect(engine.tPx).toBeCloseTo(0, 6);
		// Quiet at last, and past the slack: rest puts it back in the middle.
		frames(20);
		expect(box.scrollTop).toBe(MIDDLE);
	});

	it('folds a coast the moment it reaches the end of the runway', () => {
		const { engine, box } = boot();
		box.scroll(MAX - 200);
		frames(1);
		expect(box.scrollTop).toBe(MAX - 200 + recenterDelta(MAX - 200, LAP, LAPS));
		expect(engine.rawScroll).toBe(MAX - 200 + recenterDelta(MAX - 200, LAP, LAPS));
	});

	it('folds a long scroll before it can run into the bottom, a screen short of the runway', () => {
		const { engine, box } = boot();
		let t = 0;
		// Two laps down with events every frame: never at rest, so only the
		// boundary can fold it, and the bottom is where the scroller clamps.
		for (let i = 0; i < (2 * LAP) / 50; i++) {
			box.scroll(box.scrollTop + 50);
			frames(1);
			t = onLap(t + 50);
			expect(engine.tPx).toBeCloseTo(t, 6);
			expect(box.scrollTop).toBeLessThan(MAX);
		}
	});

	it('keeps room for the biggest step of the stream, so a notch never loses travel', () => {
		const { engine, box } = boot();
		let t = 0;
		// A big wheel's notches, 32ms apart: too close for rest, too big for a
		// fixed margin. Down, then up.
		for (const px of [...Array<number>(12).fill(1100), ...Array<number>(24).fill(-1100)]) {
			notch(box, px, 32);
			t = onLap(t + px);
			expect(engine.tPx).toBeCloseTo(t, 6);
			expect(box.scrollTop).toBeLessThan(MAX);
			expect(box.scrollTop).toBeGreaterThan(0);
		}
	});
});

describe('the pacing, opted into', () => {
	it('drops travel beyond the backlog, and drops it from the page at rest', () => {
		const { engine, box } = boot(PACED);
		const backlog = 200 * PX_PER_VH;
		box.scroll(MIDDLE + 3000);
		frames(120);
		expect(engine.tPx).toBeCloseTo(backlog, 6);
		expect(onLap(box.scrollTop)).toBe(backlog);
	});

	it('lets a drag through untouched', () => {
		const { engine, box } = boot(PACED);
		box.dispatchEvent(new Event('touchstart'));
		box.scroll(MIDDLE + 3000);
		frames(120);
		expect(engine.tPx).toBeCloseTo(3000, 6);
	});

	it('is a plain rate limit when the ceiling is set without easing', () => {
		const { engine, box } = boot({ maxVhPerS: 500 });
		const perFrame = 500 * PX_PER_VH * (16 / 1000);
		box.scroll(MIDDLE + 3000);
		frames(1);
		expect(engine.tPx).toBeCloseTo(perFrame, 6);
		frames(1);
		expect(engine.tPx).toBeCloseTo(2 * perFrame, 6);
		frames(120);
		expect(engine.tPx).toBe(3000);
	});
});

describe('the top of the runway', () => {
	it('cuts to the start of the lap when the browser carried the page there', () => {
		const { engine, box } = boot();
		walk(box, 0.3 * LAP);
		frames(60);
		expect(engine.tPx).toBeCloseTo(0.3 * LAP, 6);
		// Two laps in one frame: the status-bar tap, not a fling.
		box.scroll(0);
		frames(1);
		expect(engine.tPx).toBe(0);
		// Re-centered first, then the short way round: within half a lap of the middle.
		expect(Math.abs(box.scrollTop - MIDDLE)).toBeLessThanOrEqual(LAP / 2);
	});

	it('folds, rather than cuts, for a visitor who scrolled there', () => {
		const { box, engine } = boot();
		walk(box, -2 * LAP, 400);
		// No cut: the boundary fold kept the page off the top with runway to spare.
		expect(engine.tPx).toBeCloseTo(0, 6);
		expect(box.scrollTop).toBeGreaterThan(LAP);
	});

	it('reads a fling that reaches the top across a stalled frame as the fling it is', () => {
		const { engine, box } = boot({ ease: 9 });
		// 200px a frame, 12,500px a second: a hard fling, up to within a lap of the top.
		walk(box, 2500 - box.scrollTop, 200);
		// The thread stalls for 300 ms, and the frame that ends it finds the fling
		// at the top: 2500px in 316 ms on the wall clock, two laps a second. Over
		// the frame's clamped 50 ms it would be twelve, and a carry.
		now += 300;
		box.scroll(0);
		frames(1);
		// Folded by whole laps, not cut: the follower is still easing in, where a
		// cut would have snapped it to the start of the lap.
		expect(box.scrollTop).toBe(MIDDLE);
		expect(engine.tPx).toBeGreaterThan(0.1 * LAP);
		frames(120);
		expect(engine.tPx).toBe(0);
	});

	it('cuts for a real carry even where the follower is eased', () => {
		const { engine, box } = boot({ ease: 9 });
		walk(box, 0.3 * LAP);
		frames(60);
		box.scroll(0);
		frames(1);
		expect(engine.tPx).toBe(0);
		expect(Math.abs(box.scrollTop - MIDDLE)).toBeLessThanOrEqual(LAP / 2);
	});
});

describe('the browser carrying the page to its top', () => {
	/** Slow away, slow to land, as a browser's own animated scroll is. */
	const eased = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2);

	/** The status-bar tap: the browser eases the page from where it is to its top over `n` frames. */
	function carry(box: FakeBox, n = 20, each?: (frame: number) => void) {
		const from = box.scrollTop;
		for (let i = 1; i <= n; i++) {
			box.scroll(from * (1 - eased(i / n)));
			frames(1);
			each?.(i);
		}
	}

	it('cuts to the start of the lap from the middle of the runway, writing nothing on the way', () => {
		const { engine, box } = boot();
		walk(box, 0.3 * LAP);
		frames(60);
		const writes = vi.spyOn(box, 'scrollTo');
		const places: number[] = [];
		carry(box, 20, (frame) => {
			if (frame < 20) expect(writes).not.toHaveBeenCalled();
			places.push(engine.tPx);
		});
		// Once the browser has kept it up for a lap, the page holds where it is.
		for (const place of places.slice(4, 19)) expect(place).toBe(places[4]);
		expect(engine.tPx).toBe(0);
		expect(Math.abs(box.scrollTop - MIDDLE)).toBeLessThanOrEqual(LAP / 2);
		// One write, the cut, and nothing left over for rest to close.
		frames(60);
		expect(writes).toHaveBeenCalledTimes(1);
		expect(engine.tPx).toBe(0);
	});

	it('cuts a page the loop draws too, with a backlog set', () => {
		const { engine, win, body } = bootContent(PACED);
		scrollWindow(win, win.scrollY + 1500);
		frames(60);
		const writes = vi.spyOn(win, 'scrollTo');
		const from = win.scrollY;
		for (let i = 1; i <= 20; i++) {
			scrollWindow(win, from * (1 - eased(i / 20)));
			frames(1);
		}
		expect(writes).toHaveBeenCalledTimes(1);
		expect(engine.tPx).toBe(0);
		expect(body.scrollTop).toBe(0);
	});

	it('is no single step under a lap, however fast: a find, or `scrollIntoView`', () => {
		const { engine, box } = boot();
		walk(box, 0.3 * LAP);
		frames(60);
		box.scroll(box.scrollTop - 0.9 * LAP);
		frames(1);
		expect(engine.tPx).toBeCloseTo(onLap(-0.6 * LAP), 6);
		// And a page the loop draws takes it whole, backlog and all.
		const page = bootContent(PACED);
		scrollWindow(page.win, page.win.scrollY - 3000);
		frames(1);
		expect(page.engine.tPx).toBe(LAP - 3000);
		frames(60);
		expect(page.engine.tPx).toBe(LAP - 3000);
	});

	it('is no restore, however far back, before the page has first rested', () => {
		const box = new FakeBox();
		box.scrollHeight = LAP * LAPS;
		const engine = new RunwayScroll({ scroller: box as unknown as HTMLElement });
		frames(1);
		// The browser puts back the offset the last visit ended on, laps up the runway.
		box.scroll(MIDDLE - 3.3 * LAP);
		frames(1);
		expect(engine.tPx).toBeCloseTo(0.7 * LAP, 6);
	});

	it('is no fling, however hard', () => {
		const { engine, box } = boot();
		frames(60);
		box.dispatchEvent(new Event('touchstart'));
		walk(box, -0.2 * LAP, 100);
		box.dispatchEvent(new Event('touchend'));
		// Ten laps back at 600px a frame, 37,500px a second: just under the rate.
		let place = onLap(-0.2 * LAP);
		for (let i = 0; i < (10 * LAP) / 600; i++) {
			box.scroll(box.scrollTop - 600);
			frames(1);
			place = onLap(place - 600);
			expect(engine.tPx).toBeCloseTo(place, 6);
		}
	});

	it('ends when a finger lands, or the page steps forward', () => {
		for (const end of ['touchstart', 'forward']) {
			const { engine, box } = boot();
			walk(box, 0.3 * LAP);
			frames(60);
			const from = box.scrollTop;
			// Part of the way: the browser has kept it up for more than a lap.
			for (let i = 1; i <= 8; i++) {
				box.scroll(from * (1 - eased(i / 20)));
				frames(1);
			}
			const held = engine.tPx;
			box.scroll(from * (1 - eased(9 / 20)));
			frames(1);
			expect(engine.tPx, end).toBe(held);
			// A finger stops the browser's scroll, and the page is the finger's
			// again; a wheel turned forward is the visitor's too.
			if (end === 'touchstart') box.dispatchEvent(new Event('touchstart'));
			const step = end === 'touchstart' ? -100 : 100;
			box.scroll(box.scrollTop + step);
			frames(1);
			expect(engine.tPx, end).toBeCloseTo(onLap(held + step), 6);
		}
	});
});

describe('navigation and the lap', () => {
	it('scrolls to a loop coordinate the short way round', () => {
		const { engine, box } = boot();
		engine.scrollToPx(3900);
		expect(engine.tPx).toBe(3900);
		// Backwards by 100, not forwards by 3900.
		expect(box.scrollTop).toBe(MIDDLE - 100);
	});

	it('reads the same place in loop-vh, on a lap that is always 800 of them', () => {
		const { engine } = boot();
		expect(engine.lapVh).toBe(LAP_VH);
		engine.scrollToPx(2000);
		expect(engine.tPx).toBe(2000);
		expect(engine.t).toBeCloseTo(LAP_VH / 2, 6);
		engine.scrollTo(LAP_VH / 4);
		expect(engine.tPx).toBeCloseTo(LAP / 4, 6);
	});
});

describe('a lap of screens that changes', () => {
	beforeEach(() => {
		observers = [];
		vi.stubGlobal('ResizeObserver', FakeObserver);
	});

	/** The runway came to a different height, `lap` px a lap, and the observer on it noticed. */
	function resizeRunway(box: FakeBox, lap: number) {
		box.scrollHeight = lap * LAPS;
		observers[0]!.callback([{ contentRect: { height: lap * LAPS } }]);
	}

	it('waits for rest, even in the middle of a coast, and keeps the place as a fraction of the lap', () => {
		const { engine, box } = boot();
		box.dispatchEvent(new Event('touchstart'));
		walk(box, 0.3 * LAP);
		box.dispatchEvent(new Event('touchend'));
		const writes = vi.spyOn(box, 'scrollTo');
		// The coast. An in-app browser slides its own toolbar away under it, and
		// the screen the lap is eight of grows.
		walk(box, 0.2 * LAP);
		resizeRunway(box, 5000);
		walk(box, 0.1 * LAP);
		expect(writes).not.toHaveBeenCalled();
		expect(engine.period).toBe(LAP);
		expect(engine.tPx).toBeCloseTo(0.6 * LAP, 6);
		// Quiet for as long as a coast needs: the new lap, the place a fraction of it.
		frames(20);
		expect(engine.period).toBe(5000);
		expect(engine.tPx).toBeCloseTo(0.6 * 5000, 6);
		expect(box.scrollTop % 5000).toBeCloseTo(0.6 * 5000, 6);
		expect(queue).toHaveLength(0);
	});

	it('waits for the finger to lift, however long it is held still', () => {
		const { engine, box } = boot();
		box.dispatchEvent(new Event('touchstart'));
		walk(box, 0.3 * LAP);
		const writes = vi.spyOn(box, 'scrollTo');
		resizeRunway(box, 5000);
		frames(60);
		expect(writes).not.toHaveBeenCalled();
		expect(engine.period).toBe(LAP);
		box.dispatchEvent(new Event('touchend'));
		frames(20);
		expect(engine.period).toBe(5000);
		expect(engine.tPx).toBeCloseTo(0.3 * 5000, 6);
	});

	/** A loop in a window with a mouse, or a phone's, that has come to rest. */
	function bootWindow(pointer: 'fine' | 'coarse') {
		const win = new FakeWindow();
		win.pointer = pointer;
		const { engine } = boot({ scroller: win as unknown as Window }, win);
		frames(20);
		return { engine, win };
	}

	/** The window's screen is now `width` px wide, and the runway on it `lap` px a lap. */
	function resizeScreen(win: FakeWindow, engine: RunwayScroll, width: number, lap: number) {
		win.document.documentElement.clientWidth = width;
		observers[0]!.callback([{ contentRect: { height: lap * engine.laps } }]);
	}

	it('keeps the lap on a touch screen whose screen changed only in height', () => {
		const { engine, win } = bootWindow('coarse');
		const writes = vi.spyOn(win, 'scrollTo');
		// An in-app browser's toolbar slides away, as wide as it was, give or take a scrollbar.
		resizeScreen(win, engine, 410, 1.1 * LAP);
		frames(60);
		expect(engine.period).toBe(LAP);
		// A soft keyboard comes up.
		resizeScreen(win, engine, 400, 0.6 * LAP);
		frames(60);
		expect(engine.period).toBe(LAP);
		expect(writes).not.toHaveBeenCalled();
		expect(queue).toHaveLength(0);
	});

	it('takes a turn on a touch screen, at rest', () => {
		const { engine, win } = bootWindow('coarse');
		win.dispatchEvent(new Event('touchstart'));
		win.scroll(win.scrollY + 0.3 * LAP);
		frames(1);
		win.dispatchEvent(new Event('touchend'));
		const writes = vi.spyOn(win, 'scrollTo');
		// The phone is turned in the middle of the coast: wider, and shorter.
		for (let i = 0; i < 8; i++) {
			win.scroll(win.scrollY + 50);
			frames(1);
			if (i === 3) resizeScreen(win, engine, 800, 0.5 * LAP);
		}
		expect(writes).not.toHaveBeenCalled();
		expect(engine.period).toBe(LAP);
		frames(20);
		expect(engine.period).toBe(0.5 * LAP);
		expect(engine.tPx).toBeCloseTo(0.4 * 0.5 * LAP, 6);
	});

	it('measures a change of height against the screen the lap was taken on', () => {
		const { engine, win } = bootWindow('coarse');
		win.dispatchEvent(new Event('touchstart'));
		// A turn, and then its toolbar, before the page has rested: still a turn.
		resizeScreen(win, engine, 800, 0.5 * LAP);
		resizeScreen(win, engine, 800, 0.55 * LAP);
		win.dispatchEvent(new Event('touchend'));
		frames(20);
		expect(engine.period).toBe(0.55 * LAP);
	});

	it('takes a change of height alone where the pointer is fine, at rest', () => {
		const { engine, win } = bootWindow('fine');
		resizeScreen(win, engine, 400, 1.1 * LAP);
		expect(engine.period).toBe(LAP);
		frames(20);
		expect(engine.period).toBe(1.1 * LAP);
	});
});

describe('a glide', () => {
	/** A place on the lap as a signed distance from its start, the short way round. */
	const fromStart = (t: number) => (t > LAP_VH / 2 ? t - LAP_VH : t);

	it('goes the short way round over its duration, and writes the scroller once it has landed', () => {
		const { engine, box } = boot();
		frames(20);
		const before = box.scrollTop;
		// From the start of the lap to 700: back across the seam, 100 loop-vh.
		engine.scrollTo(700, { duration: 0.5 });
		const places: number[] = [];
		for (let i = 0; i < 32; i++) {
			frames(1);
			places.push(fromStart(engine.t));
			expect(box.scrollTop).toBe(before);
		}
		expect(engine.t).toBeCloseTo(700, 6);
		for (let i = 1; i < places.length; i++) expect(places[i]).toBeLessThanOrEqual(places[i - 1]);
		// At rest, the scroller is put under the page: one write, and nothing moves.
		frames(20);
		expect(box.scrollTop).toBe(before - 100 * PX_PER_VH);
		expect(engine.t).toBeCloseTo(700, 6);
		expect(queue).toHaveLength(0);
	});

	it('says it has landed after the frame that shows it, and only then', () => {
		const heard: string[] = [];
		const { engine } = boot({ frame: ({ t }) => heard.push(`frame ${Math.round(t)}`) });
		frames(20);
		engine.scrollTo(400, { duration: 0.2, onComplete: () => heard.push('landed') });
		frames(30);
		expect(heard.filter((what) => what === 'landed')).toHaveLength(1);
		expect(heard[heard.indexOf('landed') - 1]).toBe('frame 400');
	});

	it('gives way to a scroll wherever it has got to, and does not say it landed', () => {
		let landed = false;
		const { engine, box } = boot();
		frames(20);
		engine.scrollTo(400, { duration: 1, onComplete: () => (landed = true) });
		frames(20);
		const partway = engine.t;
		expect(partway).toBeGreaterThan(0);
		expect(partway).toBeLessThan(400);
		box.scroll(box.scrollTop + 100);
		frames(1);
		expect(engine.t).toBeCloseTo(partway + 100 / PX_PER_VH, 6);
		frames(120);
		expect(engine.t).toBeCloseTo(partway + 100 / PX_PER_VH, 6);
		expect(landed).toBe(false);
	});

	it('gives way to a finger, which holds the page where the glide had it', () => {
		const { engine, box } = boot();
		frames(20);
		engine.scrollTo(400, { duration: 1 });
		frames(10);
		box.dispatchEvent(new Event('touchstart'));
		frames(1);
		const held = engine.t;
		frames(60);
		expect(engine.t).toBe(held);
		expect(held).toBeLessThan(400);
	});

	it('gives way to a cut', () => {
		let landed = false;
		const { engine } = boot();
		frames(20);
		engine.scrollTo(400, { duration: 1, onComplete: () => (landed = true) });
		frames(10);
		engine.scrollTo(100);
		expect(engine.t).toBeCloseTo(100, 6);
		frames(120);
		expect(engine.t).toBeCloseTo(100, 6);
		expect(landed).toBe(false);
	});

	it('draws a page the loop draws on every frame, and leaves the window until it lands', () => {
		const { engine, win, body } = bootContent();
		frames(20);
		const before = win.scrollY;
		engine.scrollToPx(1000, { duration: 0.3 });
		let drawn = body.scrollTop;
		for (let i = 0; i < 19; i++) {
			frames(1);
			expect(body.scrollTop).toBeGreaterThan(drawn);
			drawn = body.scrollTop;
			expect(win.scrollY).toBe(before);
		}
		expect(body.scrollTop).toBeCloseTo(1000, 6);
		frames(20);
		expect(win.scrollY).toBe(before + 1000);
		expect(body.scrollTop).toBeCloseTo(1000, 6);
	});
});

/** Every observer the engine has made: in a page it draws, one over what the body holds. */
let observers: FakeObserver[] = [];

class FakeObserver {
	observed: unknown[] = [];
	constructor(readonly callback: (entries: unknown[]) => void) {
		observers.push(this);
	}
	observe(target: unknown) {
		this.observed.push(target);
	}
	disconnect() {
		this.observed = [];
	}
	/** Layout has settled, and something the body holds changed size. */
	fire() {
		this.callback([]);
	}
}

/** The browser moved the window: the offset changes, then a scroll event says so. */
function scrollWindow(win: FakeWindow, y: number) {
	win.scroll(y);
}

/** What the body holds came to a different height, and the observer over it noticed. */
function resizeContent(body: FakeContent, lap: number) {
	body.scrollHeight = lap + SCREEN;
	observers[0]!.fire();
}

/**
 * A page the loop draws, and a visit under way: it has rested since it was
 * made, so whatever moves it next is the visitor's doing. `booting` leaves it
 * one frame old and never rested, which is when the browser restores a reload.
 */
function bootContent(
	over: Partial<RunwayOptions> = {},
	win = new FakeWindow(),
	{ booting = false } = {}
) {
	const body = win.document.body;
	// A page before the loop has it: as tall as what the body holds.
	win.scrollHeight = Math.max(win.document.documentElement.scrollHeight, body.scrollHeight);
	const engine = new RunwayScroll({
		scroller: win as unknown as Window,
		content: body as unknown as HTMLElement,
		...over
	});
	frames(booting ? 1 : 10);
	return { engine, win, body, root: win.document.documentElement };
}

describe('a page the loop draws', () => {
	/** The lap is the content's scroll range, and a screen of it is 100 loop-vh: 500, never 800. */
	const CONTENT_LAP_VH = (LAP / SCREEN) * 100;
	const CONTENT_PX_PER_VH = SCREEN / 100;

	beforeEach(() => {
		observers = [];
		vi.stubGlobal('ResizeObserver', FakeObserver);
	});

	it('pins the body and makes the root the runway, with no element of its own', () => {
		const { engine, win, body, root } = bootContent();
		expect(made).toHaveLength(0);
		for (const [property, value] of [
			['position', 'sticky'],
			['top', '0'],
			// `lvh` last, so it wins where it is understood and `vh` covers where it is not.
			['height', '100lvh'],
			['overflow-y', 'hidden'],
			['overflow-anchor', 'none']
		]) {
			expect(body.style.getPropertyValue(property!)).toBe(value);
			// Or a scroll lock's `position: relative !important` takes the pin off.
			expect(body.style.getPropertyPriority(property!)).toBe('important');
		}
		// The root's own overflow, or the body's `hidden` would be the viewport's.
		expect(root.style.getPropertyValue('overflow-y')).toBe('auto');
		expect(root.style.getPropertyValue('height')).toBe(`${LAPS * LAP}px`);
		expect(engine.period).toBe(LAP);
		expect(win.scrollY).toBe(MIDDLE);
		// What the body holds is what is watched; the body's own box never changes.
		expect(observers).toHaveLength(1);
		expect(observers[0]!.observed).toEqual(body.children);
		// Sticky, outside WebKit, has no need to be told its width.
		expect(body.style.getPropertyValue('left')).toBe('');
		expect(body.style.getPropertyValue('right')).toBe('');
	});

	it('pins it fixed in WebKit, the width of the screen, and puts every style back', () => {
		const win = new FakeWindow();
		win.navigator.vendor = 'Apple Computer, Inc.';
		const { body } = win.document;
		body.style.setProperty('position', 'relative');
		const { engine } = bootContent({}, win);
		for (const [property, value] of [
			['position', 'fixed'],
			['top', '0'],
			['left', '0'],
			['right', '0'],
			['height', '100lvh'],
			['overflow-y', 'hidden']
		]) {
			expect(body.style.getPropertyValue(property!)).toBe(value);
			expect(body.style.getPropertyPriority(property!)).toBe('important');
		}
		// The same loop on it: the runway, the landing, and a scroll drawn folded.
		expect(engine.period).toBe(LAP);
		expect(win.scrollY).toBe(MIDDLE);
		scrollWindow(win, MIDDLE + 300);
		frames(1);
		expect(body.scrollTop).toBe(300);
		engine.destroy();
		expect(body.style.getPropertyValue('position')).toBe('relative');
		expect(body.style.size).toBe(1);
		expect(win.scrollY).toBe(300);
	});

	it('throws before it touches anything, for a content it cannot draw', () => {
		const win = new FakeWindow();
		const { body, documentElement: root } = win.document;
		const draw = (options: Partial<RunwayOptions>) => () =>
			new RunwayScroll({ scroller: win as unknown as Window, ...options });
		// Something that is not the body.
		expect(draw({ content: new FakeContent() as unknown as HTMLElement })).toThrow(
			/document\.body/
		);
		// The body, in a box.
		expect(
			draw({
				scroller: new FakeBox() as unknown as HTMLElement,
				content: body as unknown as HTMLElement
			})
		).toThrow(/document\.body/);
		// Quirks mode, where the body's `scrollTop` is the viewport's.
		win.document.compatMode = 'BackCompat';
		expect(draw({ content: body as unknown as HTMLElement })).toThrow(/standards mode/);
		expect(body.style.size).toBe(0);
		expect(root.style.size).toBe(0);
		expect(queue).toHaveLength(0);
	});

	it('keeps a restored offset through the pin, and draws it before the first frame', () => {
		const win = new FakeWindow();
		const body = win.document.body;
		win.scrollHeight = body.scrollHeight;
		win.scrollTo({ top: 0.3 * LAP });
		const engine = new RunwayScroll({
			scroller: win as unknown as Window,
			content: body as unknown as HTMLElement
		});
		// Pinning folded the document down to a screen and took the offset with
		// it; the engine had read it first, and lands it as it would any other.
		expect(win.scrollY).toBe(MIDDLE + 0.3 * LAP);
		expect(engine.tPx).toBeCloseTo(0.3 * LAP, 6);
		// No frame has run: the first paint is of the place, not of the lap's start.
		expect(body.scrollTop).toBeCloseTo(0.3 * LAP, 6);
	});

	it('takes the lap from what the body scrolls, and a screen from how tall it is', () => {
		const seen: Array<{ t: number; velocity: number }> = [];
		const { engine, win } = bootContent({ frame: (f) => seen.push(f) });
		expect(engine.lapVh).toBe(CONTENT_LAP_VH);
		engine.scrollTo(CONTENT_LAP_VH / 2);
		expect(engine.tPx).toBeCloseTo(LAP / 2, 6);
		// Across the seam, the short way: 200px on, not most of a lap back.
		engine.scrollToPx(LAP - 100);
		frames(1);
		scrollWindow(win, win.scrollY + 200);
		frames(1);
		expect(seen.at(-1)!.t).toBeCloseTo(100 / CONTENT_PX_PER_VH, 6);
		expect(seen.at(-1)!.velocity).toBeCloseTo(200 / CONTENT_PX_PER_VH / 0.1, 6);
	});

	it('draws by scrolling the body, before the frame callback hears of it', () => {
		const held: { engine?: RunwayScroll } = {};
		const drawn: number[] = [];
		const { engine, win, body } = bootContent({
			frame: () => held.engine && drawn.push(body.scrollTop - held.engine.tPx)
		});
		held.engine = engine;
		scrollWindow(win, MIDDLE + 300);
		frames(1);
		expect(body.scrollTop).toBe(300);
		// More than a lap, then rest: the window is left where it is, inside the
		// slack, and the page is drawn a lap round.
		for (let i = 0; i < 26; i++) {
			scrollWindow(win, win.scrollY + 200);
			frames(1);
		}
		frames(60);
		expect(win.scrollY).toBe(MIDDLE + 300 + 5200);
		expect(body.scrollTop).toBe(300 + 5200 - LAP);
		expect(drawn.length).toBeGreaterThan(0);
		for (const off of drawn) expect(off).toBeCloseTo(0, 6);
	});

	it('scrolls the body only when the place has changed', () => {
		const { win, body } = bootContent();
		scrollWindow(win, MIDDLE + 300);
		frames(1);
		const writes = vi.spyOn(body, 'scrollTo');
		frames(10);
		expect(writes).not.toHaveBeenCalled();
	});

	it('goes where the browser scrolled the body, the short way round', () => {
		const { engine, win, body } = bootContent();
		const writes = vi.spyOn(win, 'scrollTo');
		// A focus, an anchor, `scrollIntoView`: the browser scrolls what holds the target.
		body.scroll(LAP - 100);
		expect(engine.tPx).toBeCloseTo(LAP - 100, 6);
		// Backwards by 100, not forwards by most of a lap, and in one write.
		expect(win.scrollY).toBeCloseTo(MIDDLE - 100, 6);
		expect(writes).toHaveBeenCalledTimes(1);
		frames(3);
		expect(body.scrollTop).toBeCloseTo(LAP - 100, 6);
		expect(writes).toHaveBeenCalledTimes(1);
	});

	it('does not take its own draw for the browser scrolling, whole pixels and all', () => {
		const { win, body } = bootContent();
		body.whole = true;
		scrollWindow(win, MIDDLE + 300.6);
		frames(1);
		expect(body.scrollTop).toBe(300);
		const writes = vi.spyOn(win, 'scrollTo');
		// The draw, coming back as the scroll event it caused.
		body.dispatchEvent(new Event('scroll'));
		expect(writes).not.toHaveBeenCalled();
	});

	it('does not take a draw the body clamped for the browser scrolling either', () => {
		const { win, body } = bootContent();
		// The lap got shorter and nothing has said so yet: the draw is clamped.
		body.scrollHeight = 3000 + SCREEN;
		scrollWindow(win, MIDDLE + 3500);
		frames(1);
		expect(body.scrollTop).toBe(3000);
		const writes = vi.spyOn(win, 'scrollTo');
		// Going by what was asked, this would be 500px of the browser's doing,
		// and adopted with a write to the window on every frame of a coast.
		body.dispatchEvent(new Event('scroll'));
		expect(writes).not.toHaveBeenCalled();
	});

	it('takes the body back, rather than follow it, while a finger is down', () => {
		const { engine, win, body } = bootContent();
		win.dispatchEvent(new Event('touchstart'));
		const writes = vi.spyOn(win, 'scrollTo');
		body.scroll(1234);
		expect(writes).not.toHaveBeenCalled();
		frames(1);
		expect(body.scrollTop).toBe(0);
		expect(engine.tPx).toBe(0);
	});

	it('leaves a new lap, and the runway it needs, for rest', () => {
		const { engine, win, body, root } = bootContent();
		win.dispatchEvent(new Event('touchstart'));
		scrollWindow(win, MIDDLE + 300);
		frames(1);
		const writes = vi.spyOn(win, 'scrollTo');
		// An image lands under a finger.
		resizeContent(body, 5000);
		frames(3);
		expect(engine.period).toBe(LAP);
		expect(root.style.getPropertyValue('height')).toBe(`${LAPS * LAP}px`);
		expect(writes).not.toHaveBeenCalled();
		// And the coast after it is left alone as well: it is rest that applies it.
		win.dispatchEvent(new Event('touchend'));
		scrollWindow(win, win.scrollY + 50);
		frames(3);
		expect(engine.period).toBe(LAP);
		expect(writes).not.toHaveBeenCalled();
		frames(12);
		expect(engine.period).toBe(5000);
		expect(engine.lapVh).toBe((5000 / SCREEN) * 100);
		expect(root.style.getPropertyValue('height')).toBe(`${lapsFor(5000) * 5000}px`);
	});

	it('keeps the pixel it is at when the lap changes, not the fraction', () => {
		const { engine, win, body } = bootContent();
		scrollWindow(win, MIDDLE + 1000);
		frames(1);
		resizeContent(body, 5000);
		frames(10);
		expect(engine.period).toBe(5000);
		// What grew is below the screen, and the page has not moved for it.
		expect(engine.tPx).toBe(1000);
		expect(body.scrollTop).toBe(1000);
		expect(win.scrollY).toBe(mid(5000) + 1000);
	});

	it('lands on the seam when the lap shrinks to less than the place', () => {
		const { engine, win, body } = bootContent();
		scrollWindow(win, MIDDLE + 3500);
		frames(1);
		resizeContent(body, 3000);
		frames(10);
		expect(engine.period).toBe(3000);
		// The end of the lap is the picture at its start.
		expect(engine.tPx).toBe(0);
		expect(body.scrollTop).toBe(0);
	});

	it('sees a lap no observer reported, the next time it draws', () => {
		const { engine, win, body } = bootContent();
		// Something absolutely placed grew the range: no child changed size.
		body.scrollHeight = 5000 + SCREEN;
		frames(10);
		expect(engine.period).toBe(LAP);
		scrollWindow(win, MIDDLE + 300);
		frames(10);
		expect(engine.period).toBe(5000);
		expect(engine.tPx).toBe(300);
	});

	it('treats a lap that comes back as no change at all', () => {
		const { engine, win, body, root } = bootContent();
		win.dispatchEvent(new Event('touchstart'));
		resizeContent(body, 5000);
		resizeContent(body, LAP);
		win.dispatchEvent(new Event('touchend'));
		const writes = vi.spyOn(win, 'scrollTo');
		frames(20);
		expect(engine.period).toBe(LAP);
		expect(root.style.getPropertyValue('height')).toBe(`${LAPS * LAP}px`);
		expect(writes).not.toHaveBeenCalled();
	});

	it('folds a restored offset by the lap that was waiting for it', () => {
		const win = new FakeWindow();
		const body = win.document.body;
		// Made before its fonts arrived: a lap a little longer than it will be.
		body.scrollHeight = 4200 + SCREEN;
		const { engine, root } = bootContent({}, win, { booting: true });
		expect(win.scrollY).toBe(mid(4200));
		// The fonts arrive, and then the browser restores the offset the last
		// visit ended on, which was folded by the lap the page had then: this one.
		resizeContent(body, LAP);
		scrollWindow(win, MIDDLE + 1500);
		frames(1);
		expect(engine.period).toBe(LAP);
		expect(root.style.getPropertyValue('height')).toBe(`${LAPS * LAP}px`);
		expect(engine.tPx).toBe(1500);
		expect(body.scrollTop).toBe(1500);
		// Left where the browser put it, and still there once the page has rested.
		frames(20);
		expect(win.scrollY).toBe(MIDDLE + 1500);
		expect(engine.tPx).toBe(1500);
	});

	it('knows a restore on its very first frame, with no clock and no observer to go by', () => {
		const win = new FakeWindow();
		const body = win.document.body;
		win.scrollHeight = 4200 + SCREEN;
		body.scrollHeight = 4200 + SCREEN;
		// Paced, so a restore taken for a fling would be dropped by the backlog.
		const engine = new RunwayScroll({
			scroller: win as unknown as Window,
			content: body as unknown as HTMLElement,
			...PACED
		});
		// All of it before the page's first frame: the fonts land, no observer
		// has been told yet, and the browser restores. And that frame is stamped
		// no later than the page was made, so there is no rate to read.
		body.scrollHeight = LAP + SCREEN;
		scrollWindow(win, MIDDLE + 1500);
		frames(1, 0);
		expect(engine.period).toBe(LAP);
		expect(engine.tPx).toBe(1500);
		expect(body.scrollTop).toBe(1500);
		frames(120);
		expect(win.scrollY).toBe(MIDDLE + 1500);
		expect(engine.tPx).toBe(1500);
	});

	it('folds it by a lap that arrives after it, too, however long after', () => {
		const win = new FakeWindow();
		const body = win.document.body;
		body.scrollHeight = 4200 + SCREEN;
		const { engine } = bootContent({}, win, { booting: true });
		// The other order, and the one a cold cache gives: the browser restores
		// first, far enough round that rest re-centers it, and the fonts are late.
		const restored = MIDDLE - 70 * LAP + 3500;
		scrollWindow(win, restored);
		frames(1);
		expect(engine.tPx).toBe(restored % 4200);
		frames(20);
		const recentered = recenterDelta(restored, 4200, lapsFor(4200), slackFor(4200, lapsFor(4200)));
		expect(recentered).not.toBe(0);
		expect(win.scrollY).toBe(restored + recentered);
		resizeContent(body, LAP);
		frames(20);
		// Where the last visit left off, on the lap it left off on.
		expect(engine.period).toBe(LAP);
		expect(engine.tPx).toBe(3500);
		expect(body.scrollTop).toBe(3500);
	});

	it('stops once the visitor has moved the page: then the pixel is theirs', () => {
		const win = new FakeWindow();
		const body = win.document.body;
		body.scrollHeight = 4200 + SCREEN;
		const { engine } = bootContent({}, win, { booting: true });
		scrollWindow(win, MIDDLE + 1500);
		frames(1);
		// A notch of their own, on the lap the page has for now.
		scrollWindow(win, win.scrollY + 100);
		frames(1);
		const place = engine.tPx;
		resizeContent(body, LAP);
		frames(20);
		expect(engine.period).toBe(LAP);
		expect(engine.tPx).toBe(place);
	});

	it('keeps the pixel all the same, for a page nothing was restored to', () => {
		const win = new FakeWindow();
		const body = win.document.body;
		body.scrollHeight = 4200 + SCREEN;
		const { engine } = bootContent({}, win, { booting: true });
		resizeContent(body, LAP);
		frames(20);
		// A cold load stays at the start of the lap, whatever its fonts did to it,
		// and the window where it landed, which is the start of the new lap too.
		expect(engine.period).toBe(LAP);
		expect(engine.tPx).toBe(0);
		expect(win.scrollY).toBe(mid(4200));
	});

	it('lands a jump whole, where a backlog would have dropped it and put the page back', () => {
		const { engine, win, body } = bootContent(PACED);
		// Find-in-page: the window, moved in one step by the distance to the match.
		scrollWindow(win, MIDDLE + 3000);
		frames(1);
		expect(engine.tPx).toBe(3000);
		expect(body.scrollTop).toBe(3000);
		frames(120);
		expect(engine.tPx).toBe(3000);
		expect(body.scrollTop).toBe(3000);
	});

	it('still paces a fling that crossed a stalled frame', () => {
		const { engine, win } = bootContent(PACED);
		const backlog = 200 * CONTENT_PX_PER_VH;
		// A fling under way, so frames are running.
		scrollWindow(win, MIDDLE + 40);
		frames(1);
		const from = engine.tPx;
		// Then as far as the jump, but over 400ms: a rate a finger reaches. The thread
		// was busy, and the frame that ends the stall brings its scroll event with it.
		now += 400;
		scrollWindow(win, MIDDLE + 3040);
		frames(1, 0);
		expect(engine.tPx).toBeLessThan(from + backlog);
		frames(120);
		expect(engine.tPx).toBeCloseTo(from + backlog, 6);
	});

	it('takes a big step out of sleep whole: nothing says how long it took', () => {
		// A minute after it came to rest: a find, which must be shown.
		const idle = bootContent(PACED);
		now += 60_000;
		scrollWindow(idle.win, MIDDLE + 3000);
		frames(1);
		expect(idle.engine.tPx).toBe(3000);
		// A stall as a fling began holds its first step back just the same, and it
		// reads the same: one frame left unpaced, the lesser mistake.
		const stalled = bootContent(PACED);
		now += 400;
		scrollWindow(stalled.win, MIDDLE + 3000);
		frames(1, 0);
		expect(stalled.engine.tPx).toBe(3000);
	});

	it('reads the offset again when the page is shown, in case it moved while hidden', () => {
		const seen: Array<{ t: number }> = [];
		const { engine, win } = bootContent({ frame: (f) => seen.push(f) });
		expect(queue).toHaveLength(0);
		// Back from the back/forward cache, somewhere else, with no scroll event.
		win.scrollTo({ top: MIDDLE + 500 });
		win.dispatchEvent(new Event('pageshow'));
		expect(queue).toHaveLength(1);
		frames(1);
		expect(engine.tPx).toBe(500);
		expect(seen.at(-1)!.t).toBeCloseTo(500 / CONTENT_PX_PER_VH, 6);
	});

	it('wakes for a new lap, and sleeps again once rest has applied it', () => {
		const { engine, body } = bootContent();
		expect(queue).toHaveLength(0);
		resizeContent(body, LAP + 400);
		expect(queue).toHaveLength(1);
		frames(20);
		expect(engine.period).toBe(LAP + 400);
		expect(queue).toHaveLength(0);
	});

	it('still paces a notch, however short the frame it landed in', () => {
		const { engine, win } = bootContent(PACED);
		// Less than a screen, in 4ms: a rate no fling reaches, and not a jump.
		now += 4;
		scrollWindow(win, MIDDLE + 700);
		frames(1, 0);
		expect(engine.tPx).toBeLessThan(700);
		frames(120);
		expect(engine.tPx).toBe(700);
	});

	it('puts every style back, and leaves the page where the lap was', () => {
		const win = new FakeWindow();
		const { body, documentElement: root } = win.document;
		body.style.setProperty('position', 'relative');
		root.style.setProperty('height', '100%', 'important');
		const { engine } = bootContent({}, win);
		scrollWindow(win, MIDDLE + 300);
		frames(1);
		engine.destroy();
		expect(body.style.getPropertyValue('position')).toBe('relative');
		expect(body.style.getPropertyPriority('position')).toBe('');
		expect(root.style.getPropertyValue('height')).toBe('100%');
		expect(root.style.getPropertyPriority('height')).toBe('important');
		// What was not there before is not there now.
		expect(body.style.size).toBe(1);
		expect(root.style.size).toBe(1);
		expect(observers[0]!.observed).toHaveLength(0);
		// Every listener it added, on the window and on the body.
		expect(win.listening).toBe(0);
		expect(body.listening).toBe(0);
		// One lap of page again, showing what the loop was showing.
		expect(win.scrollY).toBe(300);
		const writes = vi.spyOn(win, 'scrollTo');
		body.scroll(1234);
		frames(5);
		expect(writes).not.toHaveBeenCalled();
	});

	it('changes nothing for a page that draws itself', () => {
		const win = new FakeWindow();
		const { engine } = boot({ scroller: win as unknown as Window }, win);
		expect(made).toHaveLength(1);
		expect(made[0]!.style.cssText).toContain(`height:${lapsFor(8 * SCREEN) * LAP_VH}lvh`);
		expect(engine.lapVh).toBe(LAP_VH);
		expect(win.document.body.style.size).toBe(0);
		expect(win.document.documentElement.style.size).toBe(0);
	});
});
