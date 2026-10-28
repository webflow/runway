/*
 * The FOLD column is in fractions of the lap, never in anyone's pixels: the
 * sections are placed against the span they cover, and the line against the
 * loop coordinate as a fraction of `lapVh`. So it reads the same whether the
 * page draws its lap at the runway's scale or at its own. Offsets are taken
 * relative to the first section, so however the page is moved (a transform on
 * a stage, or the body scrolled by the loop) cancels out.
 */

import { LOOPS } from './loop';
import type { RunwayScroll } from './runway';

/** Where the panel opens, until it is dragged somewhere else. */
export type ProbeCorner = 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';

export interface ProbeOptions {
	/** The sections to band, anywhere in the document. Default `section`. */
	sections?: string;
	/** A band's label. Default its `id`, else `data-reel`, else its number. */
	labelOf?: (section: HTMLElement, index: number) => string;
	/** The corner it opens in, until it is dragged. Default `bottom-left`. */
	corner?: ProbeCorner;
	/**
	 * Takes the loop to a band's section when the band is clicked, given where
	 * the section starts, in loop-vh. Default `scrollTo(t, { duration: 1 })`, a
	 * glide there over a second, or a cut where the reader prefers reduced motion.
	 */
	goTo?: (t: number) => void;
}

/** A mounted probe, from `mountProbe`. */
export interface Probe {
	/**
	 * Takes the panel off the page, cancels a frame it asked for, and removes
	 * every listener and observer it added. Where it was dragged and whether it
	 * was folded stay in the tab's `sessionStorage`, for the next probe; its
	 * stylesheet stays in the document.
	 */
	destroy(): void;
}

const STYLE_ID = 'runway-probe-style';
const SEAT_KEY = 'runway:probe-seat';
const FOLD_KEY = 'runway:probe-folded';
/** A resize is quiet for this long before the bands are re-read. */
const RESIZE_QUIET_MS = 150;
/**
 * Frames the reading holds still for before the probe stops asking for them.
 * Its frame comes after the engine's, so one would do; the second is for a
 * frame that came first all the same.
 */
const QUIET_FRAMES = 2;
/** Seconds a band clicked takes to glide the loop to its section, unless `goTo` says otherwise. */
const GLIDE_S = 1;
/**
 * A band is lit from this many px of the lap before its start. A place worked
 * out from the start, as a band clicked is, can land a hair short of it, and a
 * scroller that rounds a fold can leave it there.
 */
const EDGE_PX = 1;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/* Literal colors, not the page's: an instrument that changes color with the
   thing it is measuring is no instrument. A line is as tall as its track,
   drawn by its top border, and moved down it by transform, its own height
   being the track's: on a layer of its own (will-change), so a frame that
   moves it lays out and paints nothing, where `top` would do both. A band of
   the fold takes the pointer, as the header does, and hovered, its tag fades
   to the lit one's color. */
const CSS = `
.runway-probe{position:fixed;bottom:0;left:0;z-index:2147483000;display:grid;width:160px;height:min(460px,74vh);grid-template-rows:auto 1fr auto;grid-template-columns:1fr 24px;gap:10px 8px;padding:10px;border:1px solid rgba(255,255,255,.07);border-radius:3px;background:rgba(16,21,18,.86);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#b9c4bd;box-sizing:border-box;pointer-events:none}
.runway-probe *{box-sizing:border-box}
.runway-probe--shut{display:none}
.runway-probe--right{right:0;left:auto}
.runway-probe--top{top:0;bottom:auto}
.runway-probe--placed{top:var(--y);right:auto;bottom:auto;left:var(--x)}
.runway-probe--folded{height:auto}
.runway-probe--folded .track{display:none}
.runway-probe .heads{display:flex;align-items:center;gap:8px;grid-column:1/-1;margin:0 0 -8px;padding:0 0 8px;color:#6f7d74;font-size:8px;letter-spacing:.18em;text-transform:uppercase;white-space:nowrap;pointer-events:auto;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none}
.runway-probe--held .heads{cursor:grabbing}
.runway-probe .col+.col{margin-left:auto}
.runway-probe .name{display:none;margin-right:auto}
.runway-probe--folded .col{display:none}
.runway-probe--folded .name{display:inline}
.runway-probe .fold{display:grid;place-items:center;width:14px;height:14px;margin:-3px -3px -3px 0;padding:0;border:1px solid rgba(255,255,255,.12);border-radius:2px;background:none;color:#6f7d74;font:inherit;font-size:11px;letter-spacing:0;line-height:1;cursor:pointer}
.runway-probe .fold:hover{border-color:rgba(127,231,196,.5);color:#9fe9d0}
.runway-probe .fold::before{content:'\\2212'}
.runway-probe--folded .fold::before{content:'+'}
.runway-probe .track{position:relative;min-height:0;border:1px solid rgba(255,255,255,.07);background:rgba(255,255,255,.015)}
.runway-probe .bands{position:absolute;inset:0;overflow:hidden}
.runway-probe .band{position:absolute;right:0;left:0;top:calc(var(--top) * 100%);display:flex;height:calc(var(--size) * 100%);align-items:flex-start;padding:3px 0 0 5px}
.runway-probe .band+.band{border-top:1px solid rgba(255,255,255,.07)}
.runway-probe .heads+.track .band{pointer-events:auto;cursor:pointer}
.runway-probe .band--live{background:rgba(127,231,196,.11)}
.runway-probe .tag{color:#5e6b62;font-size:8px;letter-spacing:.05em;transition:color .18s cubic-bezier(.61,1,.88,1)}
.runway-probe .band--live .tag,.runway-probe .band:hover .tag{color:#9fe9d0}
.runway-probe .line{position:absolute;top:0;right:-3px;bottom:0;left:-3px;border-top:2px solid #7fe7c4;transform:translateY(calc(var(--p, 0) * 100%));will-change:transform}
.runway-probe .foot{display:flex;align-items:center;justify-content:space-between;gap:8px;grid-column:1/-1}
.runway-probe .readout{color:#6f7d74;font-size:8px;letter-spacing:.04em}
`;

function ensureStyle(): void {
	if (document.getElementById(STYLE_ID)) return;
	const style = document.createElement('style');
	style.id = STYLE_ID;
	style.textContent = CSS;
	document.head.append(style);
}

/**
 * A panel in a corner of the screen that shows where a loop is. FOLD is one
 * lap, with a band for each of `sections` at its share of the lap and a line
 * at `t`; RUNWAY is the scroller, the whole runway in quarters, with the
 * quarter the offset is in lit and a line at the offset. The runway's line
 * drifts as the page moves, and once it is near a quarter mark from the middle
 * it is put back there at rest: that is the re-center. The readout says which
 * lap of the runway the offset is on. The lines read the engine alone, as fractions of the
 * lap, so the probe reads the same whether the loop draws the page or `frame`
 * does.
 *
 * Drag it by its header row, and click a band of FOLD to take the loop to its
 * section (`goTo`); the rest of the panel lets the pointer through. The
 * button at the end of that row folds it down to the row and its readout,
 * and the backtick key hides and shows it. Where it was dragged and whether it
 * is folded are kept for the tab. It measures its sections again when what
 * holds them changes size or leaves the document, as a router's swap does, and
 * after a resize. It reads the engine on frames of its own, so it goes on
 * telling the truth if the page's `frame` stops, and asks for them only while
 * its reading moves. It is hidden from assistive technology, and its styles
 * are injected once, under `.runway-probe`. Mount it once the DOM exists. A
 * loop made again needs a probe of its own.
 */
export function mountProbe(engine: RunwayScroll, options: ProbeOptions = {}): Probe {
	ensureStyle();
	const selector = options.sections ?? 'section';
	const labelOf =
		options.labelOf ??
		((section: HTMLElement, i: number) => section.id || section.dataset.reel || String(i + 1));

	const panel = document.createElement('div');
	panel.className = 'runway-probe';
	const corner = options.corner ?? 'bottom-left';
	if (corner.endsWith('right')) panel.classList.add('runway-probe--right');
	if (corner.startsWith('top')) panel.classList.add('runway-probe--top');
	panel.setAttribute('aria-hidden', 'true');
	// The fold button and the bands are for the pointer, like the drag: the panel
	// is hidden from assistive technology, so nothing in it takes focus.
	panel.innerHTML = `
		<div class="heads"><span class="col">Fold</span><span class="col">Runway</span><span class="name">Probe</span><button class="fold" type="button" tabindex="-1"></button></div>
		<div class="track"><div class="bands"></div><div class="line"></div></div>
		<div class="track"><div class="bands">${Array.from({ length: LOOPS }, () => '<div class="band"></div>').join('')}</div><div class="line"></div></div>
		<div class="foot">
			<div class="readout"></div>
		</div>`;
	document.body.append(panel);

	const heads = panel.querySelector('.heads') as HTMLElement;
	const [foldBands, copyBands] = Array.from(panel.querySelectorAll<HTMLElement>('.bands'));
	const [foldLine, runwayLine] = Array.from(panel.querySelectorAll<HTMLElement>('.line'));
	const readout = panel.querySelector('.readout') as HTMLElement;
	const copies = Array.from(copyBands.children) as HTMLElement[];
	copies.forEach((copy, i) => {
		copy.style.setProperty('--top', `${i / LOOPS}`);
		copy.style.setProperty('--size', `${1 / LOOPS}`);
	});

	// The sections as fractions of the lap: the span from the first section's
	// top to the last one's bottom is the whole of it.
	let sections: HTMLElement[] = [];
	let bands: HTMLElement[] = [];
	let labels: string[] = [];
	/** Each section's start, as a fraction of the lap. */
	let starts: number[] = [];
	let liveBand = -1;

	// Whatever holds the sections changes height when they do, and when it
	// leaves the document: a page that swaps its sections out for others (a
	// router) is read again then, and what holds the new ones is watched
	// instead. A debounced resize and the web fonts cover the rest.
	const observer =
		typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => measure()) : null;
	let watched: HTMLElement | null = null;
	const watch = () => {
		const parent = sections[0]?.parentElement ?? null;
		if (parent === watched) return;
		if (watched) observer?.unobserve(watched);
		watched = parent;
		if (watched) observer?.observe(watched);
	};

	const measure = () => {
		const found = Array.from(document.querySelectorAll<HTMLElement>(selector));
		if (found.length !== sections.length || found.some((el, i) => el !== sections[i])) {
			sections = found;
			watch();
			labels = sections.map(labelOf);
			foldBands.replaceChildren();
			bands = sections.map((_, i) => {
				const band = document.createElement('div');
				band.className = 'band';
				const tag = document.createElement('span');
				tag.className = 'tag';
				tag.textContent = labels[i];
				band.append(tag);
				foldBands.append(band);
				return band;
			});
			liveBand = -1;
		}
		if (!sections.length) return;
		const rects = sections.map((section) => section.getBoundingClientRect());
		const zero = rects[0].top;
		const span = rects[rects.length - 1].bottom - zero;
		if (!(span > 0)) return;
		starts = rects.map((rect) => (rect.top - zero) / span);
		bands.forEach((band, i) => {
			const from = starts[i];
			const to = i + 1 < starts.length ? starts[i + 1] : 1;
			band.style.setProperty('--top', `${from}`);
			band.style.setProperty('--size', `${to - from}`);
		});
		// The live band is read against the new starts.
		wake();
	};

	// Frames of its own, and only while the reading moves.
	let liveCopy = -1;
	let shown = '';
	let drawnRound = NaN;
	let drawnAlong = NaN;
	let raf = 0;
	/** Frames in a row the reading has held still for. */
	let still = 0;

	/** Show the engine's reading. True if it had moved since it was last shown. */
	const draw = () => {
		const lapPx = engine.period;
		if (!(lapPx > 0) || !bands.length) return false;

		// How far round the lap, as a fraction: the one reading both columns and
		// every page that draws from `t` agree on.
		const t = engine.t;
		const round = t / engine.lapVh;
		const edge = EDGE_PX / lapPx;
		let band = 0;
		for (let i = 0; i < starts.length; i++) if (round >= starts[i] - edge) band = i;
		if (band !== liveBand) {
			bands[liveBand]?.classList.remove('band--live');
			bands[band]?.classList.add('band--live');
			liveBand = band;
		}

		// Against the raw offset, not the follower's: this column is the scroller
		// itself, and the gap between the two is exactly what it is here to show.
		// The whole runway, in quarters: of four laps, a lap each.
		const raw = engine.rawScroll;
		const lap = raw / lapPx;
		const along = clamp(lap / engine.laps, 0, 1);
		const copy = clamp(Math.floor(along * LOOPS), 0, LOOPS - 1);
		if (copy !== liveCopy) {
			copies[liveCopy]?.classList.remove('band--live');
			copies[copy].classList.add('band--live');
			liveCopy = copy;
		}

		const line = `${Math.round(t)}vh · ${labels[band] ?? ''} · ${Math.floor(lap) + 1}/${engine.laps}`;
		if (line !== shown) {
			readout.textContent = line;
			shown = line;
		}

		if (round === drawnRound && along === drawnAlong) return false;
		foldLine.style.setProperty('--p', `${round}`);
		runwayLine.style.setProperty('--p', `${along}`);
		drawnRound = round;
		drawnAlong = along;
		return true;
	};
	const frame = () => {
		raf = 0;
		still = draw() ? 0 : still + 1;
		if (still < QUIET_FRAMES) raf = requestAnimationFrame(frame);
	};
	/** Something may have moved the reading: frames until it has held still. */
	const wake = () => {
		still = 0;
		if (!raf) raf = requestAnimationFrame(frame);
	};

	// A band clicked takes the loop to where its section starts. The track holds
	// whichever bands the sections were last given, so one listener hears them all.
	const goTo =
		options.goTo ??
		((t: number) =>
			engine.scrollTo(t, {
				duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : GLIDE_S
			}));
	foldBands.addEventListener('click', (event) => {
		const band = (event.target as Element).closest('.band') as HTMLElement | null;
		const start = band ? starts[bands.indexOf(band)] : undefined;
		if (start !== undefined) goTo(start * engine.lapVh);
	});
	// A press leaves the focus where it was, so a box the reader scrolls by its
	// keys goes on hearing them, and selects nothing.
	foldBands.addEventListener('mousedown', (event) => event.preventDefault());

	// The window's scroll is heard after the engine hears it (the engine was made
	// first), so the frame asked for here comes after the engine's, and reads it
	// fresh. A box's scroll does not bubble. Caught on its way down, the box is
	// given a listener of the probe's, which runs in that same dispatch, after
	// the engine's own. A glide moves nothing that scrolls until it has landed,
	// so the click that starts one is heard too, once it has bubbled up past
	// whatever started it. The rest is a page shown again, or its bands re-read.
	const boxes = new Set<EventTarget>();
	const onScrollDown = (event: Event) => {
		const box = event.target;
		if (!box || box === document || boxes.has(box)) return;
		boxes.add(box);
		box.addEventListener('scroll', wake, { passive: true });
	};
	addEventListener('scroll', wake, { passive: true });
	document.addEventListener('scroll', onScrollDown, { capture: true, passive: true });
	addEventListener('click', wake);
	addEventListener('pageshow', wake);
	document.addEventListener('visibilitychange', wake);
	measure();
	document.fonts?.ready.then(measure);

	// Dragged by the header, within the viewport, and kept for the tab: a probe
	// that jumps back over the page on every reload is a probe you move twice a
	// minute.
	let seat: { x: number; y: number } | null = null;
	const settle = (x: number, y: number) => {
		const { width, height } = panel.getBoundingClientRect();
		return {
			x: clamp(x, 0, Math.max(0, innerWidth - width)),
			y: clamp(y, 0, Math.max(0, innerHeight - height))
		};
	};
	const place = () => {
		if (!seat) return;
		panel.classList.add('runway-probe--placed');
		panel.style.setProperty('--x', `${seat.x}px`);
		panel.style.setProperty('--y', `${seat.y}px`);
	};

	// Folded down to its header and readout, and kept for the tab like its
	// seat. Unfolded where it was dragged, it can reach past the screen's
	// edge, so it's settled again.
	const foldButton = panel.querySelector('.fold') as HTMLButtonElement;
	const fold = (folded: boolean) => {
		panel.classList.toggle('runway-probe--folded', folded);
		foldButton.title = folded ? 'Unfold' : 'Fold';
		if (seat) {
			seat = settle(seat.x, seat.y);
			place();
		}
	};
	// Folded or not before it's seated, so the seat is settled against the
	// size it opens at: a folded probe low on the screen stays there.
	try {
		fold(sessionStorage.getItem(FOLD_KEY) === '1');
	} catch {
		fold(false);
	}
	try {
		const saved = JSON.parse(sessionStorage.getItem(SEAT_KEY) ?? 'null');
		if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
			seat = settle(saved.x, saved.y);
			place();
		}
	} catch {
		// Unreadable, or storage denied: open where the stylesheet says.
	}

	foldButton.addEventListener('click', () => {
		const folded = !panel.classList.contains('runway-probe--folded');
		fold(folded);
		try {
			if (folded) sessionStorage.setItem(FOLD_KEY, '1');
			else sessionStorage.removeItem(FOLD_KEY);
		} catch {
			// Storage denied: folded for as long as it's mounted.
		}
	});

	const grab = (event: PointerEvent) => {
		// The fold button is in the header, and a press on it is a click.
		if (event.button !== 0 || foldButton.contains(event.target as Node)) return;
		const rect = panel.getBoundingClientRect();
		seat = { x: rect.left, y: rect.top };
		place();
		panel.classList.add('runway-probe--held');
		const grabX = event.clientX - rect.left;
		const grabY = event.clientY - rect.top;
		heads.setPointerCapture(event.pointerId);
		const move = (e: PointerEvent) => {
			seat = settle(e.clientX - grabX, e.clientY - grabY);
			place();
		};
		const drop = () => {
			panel.classList.remove('runway-probe--held');
			heads.releasePointerCapture(event.pointerId);
			heads.removeEventListener('pointermove', move);
			heads.removeEventListener('pointerup', drop);
			heads.removeEventListener('pointercancel', drop);
			try {
				sessionStorage.setItem(SEAT_KEY, JSON.stringify(seat));
			} catch {
				// Storage can be denied outright; the drag itself still stands.
			}
		};
		heads.addEventListener('pointermove', move);
		heads.addEventListener('pointerup', drop);
		heads.addEventListener('pointercancel', drop);
		event.preventDefault();
	};
	heads.addEventListener('pointerdown', grab);

	let resizeTimer: ReturnType<typeof setTimeout> | undefined;
	const onResize = () => {
		if (seat) {
			seat = settle(seat.x, seat.y);
			place();
		}
		clearTimeout(resizeTimer);
		resizeTimer = setTimeout(measure, RESIZE_QUIET_MS);
	};
	addEventListener('resize', onResize);

	// Backtick hides it, except where a backtick is just a character.
	const onKey = (event: KeyboardEvent) => {
		if (event.key !== '`' || event.metaKey || event.ctrlKey || event.altKey) return;
		const target = event.target as HTMLElement | null;
		if (target?.closest?.('input, textarea, [contenteditable]')) return;
		panel.classList.toggle('runway-probe--shut');
	};
	addEventListener('keydown', onKey);

	return {
		destroy() {
			cancelAnimationFrame(raf);
			clearTimeout(resizeTimer);
			observer?.disconnect();
			removeEventListener('resize', onResize);
			removeEventListener('keydown', onKey);
			removeEventListener('scroll', wake);
			document.removeEventListener('scroll', onScrollDown, { capture: true });
			for (const box of boxes) box.removeEventListener('scroll', wake);
			removeEventListener('click', wake);
			removeEventListener('pageshow', wake);
			document.removeEventListener('visibilitychange', wake);
			panel.remove();
		}
	};
}
