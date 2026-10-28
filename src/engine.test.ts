import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RUNWAY_PX, RunwayEngine, type EngineOptions } from './engine';
import { lapsFor, recenterDelta } from './loop';

/** Inline declarations, with their priorities. */
class FakeStyle {
	#declared = new Map<string, { value: string; priority: string }>();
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
	}
	removeProperty(property: string) {
		this.#declared.delete(property);
	}
}

/** The host's runway element: as tall as the height declared on it, in px. */
class FakeRunway {
	style = new FakeStyle();
	get height() {
		const px = /^(\d+(?:\.\d+)?)px$/.exec(this.style.getPropertyValue('height'));
		return px ? Number(px[1]) : 0;
	}
}

/**
 * A box that scrolls, holding the runway and a screen of page, so its range is
 * the runway's height. Read as a browser reads it: a range that shrank takes
 * the offset with it, and every write is clamped. Nothing is announced unless
 * a test scrolls it.
 */
class FakeScroller {
	#top = 0;
	clientHeight = SCREEN;
	clientWidth = 400;
	/** The runway's height as layout last saw it. */
	#laid: number;
	/** Layout follows the runway's height: a test can hold it back. */
	laidOut = true;
	#listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
	constructor(readonly runway: FakeRunway) {
		this.#laid = runway.height;
	}
	get scrollHeight() {
		if (this.laidOut) this.#laid = this.runway.height;
		return this.#laid + this.clientHeight;
	}
	get max() {
		return this.scrollHeight - this.clientHeight;
	}
	get scrollTop() {
		return Math.max(0, Math.min(this.#top, this.max));
	}
	set scrollTop(y: number) {
		this.#top = Math.max(0, Math.min(y, this.max));
	}
	/** The engine's only write path. */
	scrollTo(options: ScrollToOptions) {
		if (options.top !== undefined) this.scrollTop = options.top;
	}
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
	/** The browser moved the box: the offset changes, then a scroll event says so. */
	scroll(y: number) {
		this.scrollTop = y;
		this.dispatchEvent(new Event('scroll'));
	}
	touch(type: 'touchstart' | 'touchend') {
		this.dispatchEvent(new Event(type));
	}
}

const LAP = 4000;
const SCREEN = 800;
const LAPS = lapsFor(LAP);
const MIDDLE = (LAPS / 2) * LAP;
const onLap = (px: number) => ((px % LAP) + LAP) % LAP;
/** Slow away, slow to land, as a browser's own animated scroll is. */
const eased = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2);

let now = 1000;

/** A host's loop, `n` frames of it `ms` apart: it ticks the engine every frame, asked or not. */
function frames(engine: RunwayEngine, n = 1, ms = 16) {
	for (let i = 0; i < n; i++) {
		now += ms;
		engine.tick(now);
	}
}

function boot(over: Partial<EngineOptions> = {}, box = new FakeScroller(new FakeRunway())) {
	const asked = vi.fn();
	const engine = new RunwayEngine({
		runway: box.runway as unknown as HTMLElement,
		scroller: box as unknown as HTMLElement,
		period: LAP,
		requestFrame: asked,
		...over
	});
	frames(engine);
	return { engine, box, runway: box.runway, asked };
}

/** A loop that has landed and come to rest. */
function rested(over: Partial<EngineOptions> = {}) {
	const booted = boot(over);
	frames(booted.engine, 20);
	return booted;
}

beforeEach(() => {
	now = 1000;
	vi.spyOn(performance, 'now').mockImplementation(() => now);
	vi.stubGlobal('requestAnimationFrame', vi.fn());
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('the clock', () => {
	it('is the host’s: the engine never asks the browser for a frame, and moves only on a tick', () => {
		const { engine, box } = rested();
		box.scroll(MIDDLE + 300);
		expect(engine.tPx).toBe(0);
		frames(engine);
		expect(engine.tPx).toBe(300);
		expect(requestAnimationFrame).not.toHaveBeenCalled();
	});

	it('asks for frames only while it has work', () => {
		const { engine, box, asked } = rested();
		asked.mockClear();
		frames(engine, 20);
		expect(asked).not.toHaveBeenCalled();
		// A scroll asks at once, and every frame after it while the page moves or settles.
		box.scroll(MIDDLE + 300);
		expect(asked).toHaveBeenCalledTimes(1);
		frames(engine);
		expect(asked).toHaveBeenCalledTimes(2);
		frames(engine, 30);
		asked.mockClear();
		frames(engine, 30);
		expect(asked).not.toHaveBeenCalled();
	});

	it('does nothing on a tick it did not ask for, and moved nothing on it', () => {
		const { engine, box } = rested();
		box.scroll(MIDDLE + 300);
		frames(engine);
		expect(engine.movedPx).toBe(300);
		frames(engine, 30);
		// Moved with no scroll event, so nothing has asked for a frame: a tick reads nothing.
		box.scrollTop = MIDDLE + 900;
		frames(engine);
		expect(engine.tPx).toBe(300);
		expect(engine.movedPx).toBe(0);
	});
});

describe('the runway element', () => {
	it('is sized to laps of the period at landing, and has its height back on destroy', () => {
		const runway = new FakeRunway();
		runway.style.setProperty('height', '20000px');
		const { engine, box } = boot({}, new FakeScroller(runway));
		expect(RUNWAY_PX).toBe(1_000_000);
		expect(engine.laps).toBe(LAPS);
		expect(engine.laps * engine.period).toBeGreaterThanOrEqual(RUNWAY_PX);
		expect(runway.style.getPropertyValue('height')).toBe(`${LAPS * LAP}px`);
		expect(runway.style.getPropertyPriority('height')).toBe('important');
		expect(box.scrollTop).toBe(MIDDLE);
		expect(engine.landed).toBe(true);
		engine.destroy();
		expect(runway.style.getPropertyValue('height')).toBe('20000px');
		expect(runway.style.getPropertyPriority('height')).toBe('');
		expect(box.listening).toBe(0);
		// And one with no height of its own has none again.
		const bare = boot();
		bare.engine.destroy();
		expect(bare.runway.style.size).toBe(0);
	});

	it('lands an offset the page arrived at, sized first so the fold is not clamped', () => {
		const runway = new FakeRunway();
		runway.style.setProperty('height', '20000px');
		const box = new FakeScroller(runway);
		box.scrollTop = 15000;
		const { engine, asked } = boot({ period: 0 }, box);
		// No lap yet: nothing written, nothing to do.
		expect(engine.landed).toBe(false);
		expect(engine.period).toBe(0);
		expect(box.scrollTop).toBe(15000);
		asked.mockClear();
		frames(engine, 5);
		expect(asked).not.toHaveBeenCalled();
		engine.setPeriod(LAP);
		expect(engine.landed).toBe(true);
		expect(engine.period).toBe(LAP);
		expect(box.scrollTop).toBe(15000 + recenterDelta(15000, LAP, LAPS));
		expect(engine.tPx).toBe(onLap(15000));
	});
});

describe('a new lap', () => {
	it('waits for the finger to lift, and keeps the place as a fraction of the lap', () => {
		const { engine, box, runway } = rested();
		box.touch('touchstart');
		box.scroll(MIDDLE + 1000);
		frames(engine);
		const writes = vi.spyOn(box, 'scrollTo');
		engine.setPeriod(5000);
		frames(engine, 60);
		expect(engine.period).toBe(LAP);
		expect(runway.style.getPropertyValue('height')).toBe(`${LAPS * LAP}px`);
		expect(writes).not.toHaveBeenCalled();
		box.touch('touchend');
		frames(engine, 20);
		expect(engine.period).toBe(5000);
		expect(engine.laps).toBe(lapsFor(5000));
		expect(runway.style.getPropertyValue('height')).toBe(`${lapsFor(5000) * 5000}px`);
		expect(engine.tPx).toBeCloseTo(0.25 * 5000, 6);
	});

	it('waits for a coast to end', () => {
		const { engine, box } = rested();
		box.touch('touchstart');
		box.scroll(MIDDLE + 1000);
		frames(engine);
		box.touch('touchend');
		const writes = vi.spyOn(box, 'scrollTo');
		for (let i = 0; i < 10; i++) {
			box.scroll(box.scrollTop + 50);
			frames(engine);
			if (i === 3) engine.setPeriod(5000);
		}
		expect(writes).not.toHaveBeenCalled();
		expect(engine.period).toBe(LAP);
		frames(engine, 20);
		expect(engine.period).toBe(5000);
		expect(engine.tPx).toBeCloseTo((1500 / LAP) * 5000, 6);
	});

	it('takes drift at once, and writes nothing for it', () => {
		const { engine, box, runway } = rested();
		const writes = vi.spyOn(box, 'scrollTo');
		engine.setPeriod(LAP + 1.5);
		expect(engine.period).toBe(LAP + 1.5);
		frames(engine, 20);
		expect(writes).not.toHaveBeenCalled();
		expect(runway.style.getPropertyValue('height')).toBe(`${LAPS * LAP}px`);
	});

	it('takes only the latest of several asked for while it waited', () => {
		const { engine, box, runway } = rested();
		box.touch('touchstart');
		engine.setPeriod(5000);
		engine.setPeriod(6000);
		box.touch('touchend');
		const writes = vi.spyOn(box, 'scrollTo');
		frames(engine, 20);
		expect(engine.period).toBe(6000);
		expect(runway.style.getPropertyValue('height')).toBe(`${lapsFor(6000) * 6000}px`);
		expect(writes.mock.calls.length).toBeLessThanOrEqual(1);
	});
});

describe('the pacing', () => {
	it('is read on every frame, so a new value retunes a coast under way', () => {
		const { engine, box } = rested();
		engine.maxPxPerS = 1000;
		box.scroll(MIDDLE + 2000);
		frames(engine);
		expect(engine.tPx).toBeCloseTo(16, 6);
		frames(engine);
		expect(engine.tPx).toBeCloseTo(32, 6);
		engine.maxPxPerS = 2000;
		frames(engine);
		expect(engine.tPx).toBeCloseTo(64, 6);
		// Off again: the follower is the lead.
		engine.maxPxPerS = 0;
		expect(engine.maxPxPerS).toBe(Infinity);
		frames(engine);
		expect(engine.tPx).toBe(2000);
	});

	it('never applies under a finger, nor to a glide', () => {
		const { engine, box } = rested({ maxPxPerS: 100, backlogPx: 200 });
		expect(engine.maxPxPerS).toBe(100);
		expect(engine.backlogPx).toBe(200);
		box.touch('touchstart');
		box.scroll(MIDDLE + 2000);
		frames(engine);
		expect(engine.tPx).toBe(2000);
		box.touch('touchend');
		frames(engine, 30);
		engine.scrollToPx(500, { duration: 0.2 });
		frames(engine, 20);
		expect(engine.tPx).toBeCloseTo(500, 6);
	});
});

describe('freeze', () => {
	it('ignores scroll events and writes nothing, then puts the scroller back on release', () => {
		const { engine, box, asked } = rested();
		const release = engine.freeze();
		const writes = vi.spyOn(box, 'scrollTo');
		// An overlay's scroll lock moves the page under it.
		box.scroll(MIDDLE + 3000);
		frames(engine, 30);
		expect(engine.tPx).toBe(0);
		expect(writes).not.toHaveBeenCalled();
		asked.mockClear();
		frames(engine, 5);
		expect(asked).not.toHaveBeenCalled();
		release();
		expect(box.scrollTop).toBe(MIDDLE);
		frames(engine, 30);
		expect(engine.tPx).toBe(0);
		expect(box.scrollTop).toBe(MIDDLE);
	});

	it('is held until the last hold is released, each release counting once', () => {
		const { engine, box } = rested();
		const first = engine.freeze();
		const second = engine.freeze();
		box.scroll(MIDDLE + 3000);
		first();
		first();
		frames(engine, 10);
		expect(box.scrollTop).toBe(MIDDLE + 3000);
		expect(engine.tPx).toBe(0);
		second();
		expect(box.scrollTop).toBe(MIDDLE);
	});

	it('writes nothing even at the runway’s end', () => {
		const { engine, box } = rested();
		// The page reaches the end of the runway and is held in the same frame.
		box.scroll(box.max - 100);
		const release = engine.freeze();
		const writes = vi.spyOn(box, 'scrollTo');
		frames(engine, 30);
		expect(writes).not.toHaveBeenCalled();
		expect(engine.tPx).toBe(onLap(box.max - 100));
		// Released where it was held, so nothing to put back, and the fold it was owed comes now.
		release();
		frames(engine);
		expect(writes).toHaveBeenCalled();
		expect(Math.abs(box.scrollTop - MIDDLE)).toBeLessThanOrEqual(LAP / 2);
		expect(engine.tPx).toBe(onLap(box.max - 100));
	});

	it('leaves a new lap, and a first landing, for its release', () => {
		const { engine, box } = rested();
		const release = engine.freeze();
		engine.setPeriod(5000);
		frames(engine, 60);
		expect(engine.period).toBe(LAP);
		release();
		frames(engine, 20);
		expect(engine.period).toBe(5000);

		const late = boot({ period: 0 });
		const hold = late.engine.freeze();
		const writes = vi.spyOn(late.box, 'scrollTo');
		late.engine.setPeriod(LAP);
		expect(late.engine.landed).toBe(false);
		expect(late.engine.period).toBe(0);
		expect(writes).not.toHaveBeenCalled();
		hold();
		expect(late.engine.landed).toBe(true);
		expect(late.box.scrollTop).toBe(MIDDLE);
	});

	it('is put back where a cut while held went', () => {
		const { engine, box } = rested();
		const release = engine.freeze();
		const writes = vi.spyOn(box, 'scrollTo');
		engine.scrollToPx(1000);
		expect(engine.tPx).toBe(1000);
		expect(writes).not.toHaveBeenCalled();
		frames(engine, 10);
		release();
		expect(box.scrollTop).toBe(MIDDLE + 1000);
		expect(engine.tPx).toBe(1000);
	});

	it('is put back by destroy too', () => {
		const runway = new FakeRunway();
		// Tall enough of its own that the page can still be there once the engine is gone.
		runway.style.setProperty('height', `${2 * RUNWAY_PX}px`);
		const { engine, box } = boot({}, new FakeScroller(runway));
		frames(engine, 20);
		engine.freeze();
		box.scroll(MIDDLE + 3000);
		engine.destroy();
		expect(box.scrollTop).toBe(MIDDLE);
	});
});

describe('movedPx', () => {
	it('is the follower’s move, and 0 across a cut and the cut at the top', () => {
		const { engine, box } = rested();
		box.scroll(MIDDLE + 300);
		frames(engine);
		expect(engine.movedPx).toBe(300);
		engine.scrollToPx(2000);
		frames(engine);
		expect(engine.tPx).toBe(2000);
		expect(engine.movedPx).toBe(0);
		frames(engine, 20);
		// The browser carries the page to its top in one step.
		box.scroll(0);
		frames(engine);
		expect(engine.tPx).toBe(0);
		expect(engine.movedPx).toBe(0);
	});

	it('is 0 across a landing the runway was too short to take, finished late', () => {
		const runway = new FakeRunway();
		runway.style.setProperty('height', '20000px');
		const box = new FakeScroller(runway);
		box.scrollTop = 15000;
		// Layout has not caught up with the runway the engine sizes: the fold is clamped.
		box.laidOut = false;
		const { engine } = boot({}, box);
		expect(engine.landed).toBe(false);
		expect(box.scrollTop).toBe(20000);
		box.laidOut = true;
		frames(engine);
		expect(engine.landed).toBe(true);
		expect(box.scrollTop).toBe(15000 + recenterDelta(15000, LAP, LAPS));
		expect(engine.tPx).toBe(onLap(15000));
		expect(engine.movedPx).toBe(0);
	});
});

describe('the lead and the follower', () => {
	it('reads a glide’s destination during it, and settles there', () => {
		const { engine } = rested();
		expect(engine.settled).toBe(true);
		expect(engine.gliding).toBe(false);
		engine.scrollToPx(1000, { duration: 0.5 });
		expect(engine.gliding).toBe(true);
		expect(engine.settled).toBe(false);
		expect(engine.leadPx).toBe(1000);
		frames(engine, 5);
		expect(engine.tPx).toBeGreaterThan(0);
		expect(engine.tPx).toBeLessThan(1000);
		expect(engine.leadPx).toBe(1000);
		frames(engine, 40);
		expect(engine.gliding).toBe(false);
		expect(engine.settled).toBe(true);
		expect(engine.tPx).toBeCloseTo(1000, 6);
	});

	it('reads where a backlog lets the page rest, short of where it was flung', () => {
		const { engine, box } = rested({ backlogPx: 300, maxPxPerS: 1000 });
		box.scroll(MIDDLE + 3000);
		frames(engine);
		expect(engine.tPx).toBeCloseTo(16, 6);
		expect(engine.leadPx).toBe(300);
		frames(engine, 60);
		expect(engine.tPx).toBe(300);
		expect(engine.settled).toBe(true);
	});

	it('says while the browser carries the page to its top, and not once it has cut there', () => {
		const { engine, box } = rested();
		const from = box.scrollTop;
		const carrying: boolean[] = [];
		for (let i = 1; i <= 20; i++) {
			box.scroll(from * (1 - eased(i / 20)));
			frames(engine);
			carrying.push(engine.carrying);
		}
		expect(carrying.slice(4, 19).every(Boolean)).toBe(true);
		expect(engine.carrying).toBe(false);
		expect(engine.tPx).toBe(0);
	});

	it('says a finger is down until the last one lifts', () => {
		const { engine, box } = rested();
		box.touch('touchstart');
		expect(engine.touching).toBe(true);
		box.dispatchEvent(Object.assign(new Event('touchend'), { touches: [{}] }));
		expect(engine.touching).toBe(true);
		box.touch('touchend');
		expect(engine.touching).toBe(false);
	});
});
