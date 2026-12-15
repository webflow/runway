# A loop in a box

A loop inside the page: a box with a definite height is the `scroller`, the runway runway-scroll puts in it is what it scrolls, and a layer stuck to the top of the box carries the lap, moved by transform from `t`. This is how the runway-scroll docs site builds each of its boxes, without what is only the site's (its drawings, the line on its header, its visitors' settings). Nothing here needs any other library.

## The markup

The lap is a cap one box-screen tall, then its sections, each with a stage to pin. The cap's copy goes after the lap, so the lap ends on its first screen and the seam is a cut. The two buttons are the gate, on the layer rather than the paper: name them for what they do, in the section's own words.

```html
<div class="loop" data-gate="shut">
	<div class="loop__box" tabindex="-1" role="region" aria-label="Selected work">
		<div class="loop__layer">
			<div class="loop__paper">
				<div class="loop__lap">
					<div class="loop__cap">…</div>
					<section class="loop__section"><div class="loop__stage">…</div></section>
					<section class="loop__section"><div class="loop__stage">…</div></section>
				</div>
				<!-- the cap's copy goes here, after the lap -->
			</div>
			<button type="button" data-loop-gate>Scroll the work</button>
			<button type="button" data-loop-leave>Stop scrolling the work</button>
		</div>
		<!-- runway-scroll appends the runway here -->
	</div>
</div>
```

### What goes in it

The section's own content, laid out as the site lays it out: its heading, its items, their order, their grid. The loop changes how it scrolls, not what it says or how it looks.

- **The cap is the section's first screen, not a title.** While the box is shut, the cap is all a reader sees of it, so it holds the work: the section's heading over its first items. Make it of what the section already has. Never write new copy for it. If there is truly nothing to make it of, say so in your report and quote the text you wrote, so it can be replaced.
- **A section that is one flow, a grid or a list, needs no cap of its own.** Its lap is the section as it is, and the copy after it is the lap's first screen: a clone of the whole lap in a block one box-screen tall that clips the rest, as a page's seam does. In the JavaScript below, it takes the place of the line that clones the cap, and the rest is the same:

  ```js
  const copy = document.createElement('div');
  copy.className = 'loop__seam'; // height: var(--screen); overflow: hidden
  copy.append(lap.cloneNode(true));
  ```

- **A lap shorter than eight of the box's screens** isn't stretched or redesigned to fill eight: it is drawn a whole number of times to a lap of the runway ([below](#a-lap-shorter-than-eight-screens)).

## The CSS

```css
/* The box's screen: definite, since the runway is a percentage of it. On a phone, 78% of the
   smallest the screen gets leaves a strip of the page in sight to swipe, open or shut */
.loop {
	--screen: min(78svh, 760px);
}

.loop__box {
	position: relative;
	height: var(--screen);
	overflow: hidden; /* shut: a scroll over it is the page's */
	scrollbar-width: none;
}

.loop__box::-webkit-scrollbar {
	display: none;
}

.loop[data-gate='open'] .loop__box {
	overflow-y: auto;
	overscroll-behavior: contain;
}

.loop[data-gate='open'] [data-loop-gate],
.loop:not([data-gate='open']) [data-loop-leave] {
	display: none;
}

/* Over the paper, so the lap moves under them: left in the layer's flow, they'd sit
   below the paper, out of sight */
.loop [data-loop-gate],
.loop [data-loop-leave] {
	position: absolute;
	z-index: 1;
}

/* Shut, the work is what shows: its button sits at the foot, over no text */
.loop [data-loop-gate] {
	bottom: 1rem;
	left: 50%;
	translate: -50% 0;
}

.loop [data-loop-leave] {
	top: 0.75rem;
	right: 0.75rem;
}

/* Held at the top of the box while the runway scrolls under it. Clipped, but not a scroller of
   its own: a Tab onto a link in the lap scrolls the box to it, and the loop follows */
.loop__layer {
	position: sticky;
	top: 0;
	height: 100%;
	overflow: hidden;
	overflow: clip;
}

.loop__paper {
	will-change: transform;
}

.loop__lap {
	position: relative;
}

/* Eight of the box's screens to a lap: the cap, and two sections of three and a half */
.loop__cap {
	height: var(--screen);
}

.loop__section {
	position: relative;
	height: calc(var(--screen) * 3.5);
}

/* Pinned by the frame, not by sticky: sticky can't see the transform that moves the lap */
.loop__stage {
	position: absolute;
	top: 0;
	left: 0;
	width: 100%;
	height: var(--screen);
}
```

The layer is the one thing in the box that is `sticky`: it sticks to the top of the box while the box scrolls the runway, which is what it should do. Nothing inside the lap can stick: `sticky` places by layout, and the lap is moved by a transform, which layout doesn't see, so a sticky stage rides through with its section.

The layer is `overflow: clip` where the browser has it. With `hidden` it is a scroller, and a Tab onto a link in the lap scrolls the layer to show it: the loop never hears of it, and the lap is drawn that far off until the page is reloaded. Clipped, the browser scrolls the box instead, which is the loop's own scroll, so the loop takes the reader to the link.

The box's height, `min(78svh, 760px)`, is the docs site's, on a phone too: there it is 78% of the smallest the screen gets, so open, a strip of the page stays in sight above or below it to swipe the page by.

## Drawing it from t

The paper moves by transform, so this is the cheap way to draw: compositing, no repaint. A lap of the runway is eight of the box's screens, and the lap drawn is however tall its sections make it, so the paper is moved by the fraction of the lap, `t / runway.lapVh`, of the lap's own height. That height is measured once, and again when the box or the lap changes size; `frame` reads no layout.

```js
import { RunwayScroll } from '@webflow/runway-scroll';

const el = document.querySelector('.loop');
const box = el.querySelector('.loop__box');
const paper = box.querySelector('.loop__paper');
const lap = box.querySelector('.loop__lap');

// The cap again, after the lap: the seam is a cut
const copy = lap.firstElementChild.cloneNode(true);
for (const node of [copy, ...copy.querySelectorAll('[id]')]) node.removeAttribute('id');
copy.setAttribute('aria-hidden', 'true');
copy.inert = true;
paper.append(copy);

let lapPx = 0;

const draw = (t) => {
	if (!(lapPx > 0)) return;
	const y = (t / runway.lapVh) * lapPx;
	paper.style.transform = `translate3d(0, ${-y}px, 0)`;
};

const runway = new RunwayScroll({
	scroller: box,
	frame: ({ t }) => draw(t)
});

// Measured once, and again when the box or the lap changes size; drawn again then too,
// since a still loop calls no frame
const observer = new ResizeObserver(() => {
	lapPx = lap.getBoundingClientRect().height;
	draw(runway.t);
});
observer.observe(box);
observer.observe(lap);
```

## Pinned stages

A section taller than the box holds a stage that stays on screen while the lap passes through it. Place the stage at the top of its section, one box-screen tall, and move it down by as much as the lap has passed the section's top, until the section runs out. The same arithmetic gives each section a `progress`, 0 as the lap reaches it and 1 as its stage lets go, and a `distance` from the box's screen to its nearest copy, a lap either way: 0 while any of it shows.

```js
const sections = Array.from(lap.querySelectorAll(':scope > .loop__section'), (node) => ({
	el: node,
	stage: node.querySelector('.loop__stage'),
	top: 0,
	height: 0,
	progress: 0,
	distance: 0
}));
let screen = 0;

// Relative to the lap, so the paper's transform cancels out
const measure = () => {
	screen = box.clientHeight;
	const lapRect = lap.getBoundingClientRect();
	lapPx = lapRect.height;
	for (const s of sections) {
		const rect = s.el.getBoundingClientRect();
		s.top = rect.top - lapRect.top;
		s.height = rect.height;
	}
};

const draw = (t) => {
	if (!(lapPx > 0)) return;
	const y = (t / runway.lapVh) * lapPx;
	paper.style.transform = `translate3d(0, ${-y}px, 0)`;

	for (const s of sections) {
		// Held on screen while the lap passes through its section
		const travel = Math.max(0, s.height - screen);
		s.stage.style.transform = `translate3d(0, ${Math.min(travel, Math.max(0, y - s.top))}px, 0)`;
		s.progress = travel > 0 ? Math.min(1, Math.max(0, (y - s.top) / travel)) : y >= s.top ? 1 : 0;

		// Its nearest copy: the lap drawn again, a lap above or below
		let d = s.top - y;
		if (d > lapPx / 2) d -= lapPx;
		else if (d < -lapPx / 2) d += lapPx;
		s.distance = d > screen ? d - screen : d + s.height < 0 ? -(d + s.height) : 0;
	}
};
```

The observer's callback is then `measure()` and `draw(runway.t)`. Everything is measured once, and again only when the box or the lap changes size: a frame does arithmetic and writes transforms.

## The gate

A box that never ends is easy to scroll into and hard to scroll out of: a wheel on its way down the page stops in it, and stays. So it starts shut, with `overflow: hidden`: it doesn't scroll, and a wheel or a finger crossing it scrolls the page. Its button opens it. Escape shuts it again, and so do its other button, the focus leaving it (by Tab, or a click outside it) and scrolling it off the screen. Open, the box has the focus, so the keys scroll it; shut, it's out of the tab order.

Shut, the box shows one screen of its lap, the first: that is where the section's work goes, not a title for it ([What goes in it](#what-goes-in-it)). Readers who never press the button see only that screen, so say in your report that the rest of the section is behind the button. And the button mustn't hide any of its words: it sits on the box, at its foot, over no text; a picture may run under it. Look at the box shut, wide and at a phone's width, and if a title or a caption is under the button there, move the button along the foot, or up, to where no text is: on the box still, never below or beside it, since the gate is a button on the box.

```js
const opener = el.querySelector('[data-loop-gate]');
const leaver = el.querySelector('[data-loop-leave]');
let open = false;

const gate = (to, focus = false) => {
	if (to === open) return;
	open = to;
	el.dataset.gate = open ? 'open' : 'shut';
	box.tabIndex = open ? 0 : -1;
	// The focus goes to what's there to take it: the box, or the button that opens it again
	if (focus) (open ? box : opener).focus({ preventScroll: true });
};

opener.addEventListener('click', () => gate(true, true));
leaver.addEventListener('click', () => gate(false, true));
el.addEventListener('keydown', (e) => {
	if (e.key === 'Escape' && open) gate(false, true);
});
// The focus gone somewhere outside it, by Tab or a click: not the window losing it
el.addEventListener('focusout', (e) => {
	if (open && !el.contains(e.relatedTarget) && document.hasFocus()) gate(false);
});

// Scrolled off the screen, it's shut for the next time it comes by
const offScreen = new IntersectionObserver((entries) => {
	if (!entries[entries.length - 1].isIntersecting) gate(false);
});
offScreen.observe(el);
```

The loop needs nothing for it. Shut, the box keeps its place on the runway, and runway-scroll goes on reading an offset that doesn't move. A link in the lap can still be reached by Tab while it's shut: the browser scrolls the box to it, the loop follows, and it stays shut.

## Its place on a reload

A browser restores the window's scroll on a reload, not a box's, and the runway is put in after the page has loaded anyway. So keep the box's `t` for the tab, and cut back to it once the loop is made: its lap is measured by then, since the box's height is its own.

```js
const KEPT = 'loop:work'; // a key of its own for each box on the site

try {
	const kept = parseFloat(sessionStorage.getItem(KEPT));
	if (Number.isFinite(kept)) runway.scrollTo(kept);
} catch {}
addEventListener('pagehide', () => {
	try {
		sessionStorage.setItem(KEPT, String(runway.t));
	} catch {}
});
```

`sessionStorage` can throw, in a private window or with storage blocked; the box then starts at the top of its lap. A lap longer than eight screens keeps its `place` the same way, beside `t`.

## Parallax and lag

An element in the lap can move at its own pace: slower than the lap, so it seems further away, or faster, so it seems nearer, and it can trail where it would be and catch up. Mark it with attributes of your own; runway-scroll hands over `t`, and the rest is arithmetic on it in the same frame. Only for what isn't in a pinned stage, whose pin would carry it.

```html
<!-- Four-fifths of the lap's pace -->
<img data-speed="0.8" src="…" alt="…" />

<!-- Trails where it would be, and closes in 0.4 s -->
<p data-lag="0.4">…</p>
```

- `data-speed` is a multiple of the lap's pace, 0.5 half as fast and 1.5 half again, measured from where the element's centre crosses the middle of the box's screen: that is where it sits where the layout put it.
- `data-lag` is in seconds: it closes all but 5% of the way to where it would be in that time, however long the frames are.

Each is drawn at its nearest copy of the lap, as if the lap were drawn again above and below, so whatever drifts across the seam is on both sides of it and the seam is still a cut. The cap's copy of an element that moves is hidden: the elements from the start of the lap are drawn there instead. Give each one `will-change: transform`. With reduced motion there are none: every speed is 1 and every lag 0, which is where the paper puts each element already ([`taste.md`](taste.md#motion-as-an-option), rule 21).

```js
import { nearestCopyDelta } from '@webflow/runway-scroll';

// With reduced motion nothing moves at its own pace, so there's nothing to draw, and the cap's
// copies stay
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

const effects = still
	? []
	: Array.from(lap.querySelectorAll('[data-speed], [data-lag]'))
			.filter((node) => !node.closest('.loop__stage'))
			.map((node) => ({
				el: node,
				speed: Number.isFinite(parseFloat(node.dataset.speed)) ? parseFloat(node.dataset.speed) : 1,
				lag: Math.max(0, parseFloat(node.dataset.lag) || 0),
				centre: 0,
				copy: NaN,
				drawn: NaN
			}));
if (!still)
	for (const node of copy.querySelectorAll('[data-speed], [data-lag]'))
		node.style.visibility = 'hidden';

// In measure(): its centre down the lap, less half the box's screen. From layout, up to the
// lap, so neither its own transform nor the paper's counts
for (const e of effects) {
	let top = 0;
	for (let n = e.el; n && n !== lap; n = n.offsetParent) top += n.offsetTop;
	e.centre = top + e.el.offsetHeight / 2 - screen / 2;
}

let y = -1; // the lap's place, as last drawn
let along = 0; // the same, laps unfolded: it only ever moves the short way
let drawnAt = 0;

/** Place each effect for the lap's place `next`, in px. True while a lag is still closing. */
const drawEffects = (next) => {
	const fresh = y < 0;
	along = fresh ? next : along + nearestCopyDelta(y, next, lapPx);
	y = next;

	const now = performance.now();
	const dt = now - drawnAt > 100 ? 1 / 60 : (now - drawnAt) / 1000;
	drawnAt = now;
	let closing = false;

	for (const e of effects) {
		// From the middle of the screen to its centre, on the nearest copy of the lap
		const away = e.centre - along;
		const nearest = Math.round(away / lapPx);
		const target = e.speed * (away - nearest * lapPx);

		// Half a lap away its nearest copy changes: a lag is carried with it
		if (nearest !== e.copy && Number.isFinite(e.drawn))
			e.drawn -= e.speed * (nearest - e.copy) * lapPx;
		e.copy = nearest;

		// From scratch, a lag starts where it's going: a resize isn't a scroll to trail
		if (fresh || !e.lag || !Number.isFinite(e.drawn)) e.drawn = target;
		else {
			e.drawn = target + (e.drawn - target) * 0.05 ** (dt / e.lag);
			if (Math.abs(e.drawn - target) < 0.1) e.drawn = target;
			else closing = true;
		}

		// Moved from where the paper puts it: its centre, less the lap's place
		e.el.style.transform = `translate3d(0, ${e.drawn - (e.centre - y)}px, 0)`;
	}
	return closing;
};
```

Set `y` back to -1 in `measure()`, so the next draw starts from scratch, each lag where it's going, and call `drawEffects` wherever `draw` is called. runway-scroll asks for frames only while the loop moves, and its last one has a velocity of 0; a lag can still be closing then. So on that last frame, and only while a lag is closing, ask for frames of your own until every one has closed:

```js
let raf = 0;
const settle = () => {
	if (raf) return;
	raf = requestAnimationFrame(() => {
		raf = 0;
		if (drawEffects((runway.t / runway.lapVh) * lapPx)) settle();
	});
};

const runway = new RunwayScroll({
	scroller: box,
	frame: ({ t, velocity }) => {
		draw(t);
		if (lapPx > 0 && drawEffects((t / runway.lapVh) * lapPx) && velocity === 0) settle();
	}
});
```

With a lap of n screens, keep speeds above about 1 / n: an element slow enough to stay on screen for more than a lap would have to be in two places at once.

## A lap shorter than eight screens

A lap of the runway is eight of the box's screens. A paper lap of three would move three screens for every eight scrolled, and crawl under the wheel; stretched to eight, or redesigned as one item a screen, the section isn't the site's any more. Draw it a whole number of times to a lap of the runway instead, as many as brings it nearest the scroll's own pace. `t` comes round at the end of the runway's lap, which is then the end of the last of them, so the seam is still a cut, and a reload's `t` still says where it was.

```js
let times = 1; // the paper's lap, drawn this many times to a lap of the runway

// Where the paper's lap is for `t`, in px
const paperAt = (t) => (((t * times) / runway.lapVh) % 1) * lapPx;

const draw = (t) => {
	if (!(lapPx > 0)) return;
	paper.style.transform = `translate3d(0, ${-paperAt(t)}px, 0)`;
};

// In the observer's callback, or measure(): a lap of the runway is lapVh / 100 of the box's screens
lapPx = lap.getBoundingClientRect().height;
times = Math.max(1, Math.round(((runway.lapVh / 100) * box.clientHeight) / lapPx));
```

Wherever the lap's place is worked out from `t` (pinned stages, parallax and lag, the `settle` loop), use `paperAt(t)`. On the compositor, the animations run `times` as many iterations.

## A lap longer than eight screens

A lap of the runway is eight of the box's screens, and `t` only says where in one of those the loop is. A paper lap of sixteen screens that should move at the scroll's pace is two laps of the runway: keep its place by following `t` the short way round, which a whole-lap fold doesn't move.

```js
import { RunwayScroll, nearestCopyDelta } from '@webflow/runway-scroll';

const laps = 2; // laps of the runway to one lap of the paper
let place = 0; // along the paper's lap, in loop-vh: 0 to laps × lapVh
let last = 0;

const runway = new RunwayScroll({
	scroller: box,
	frame: ({ t }) => {
		const span = runway.lapVh * laps;
		place = (((place + nearestCopyDelta(last, t, runway.lapVh)) % span) + span) % span;
		last = t;
		paper.style.transform = `translate3d(0, ${-(place / span) * lapPx}px, 0)`;
	}
});
```

## A reel in the loop

Each section's progress is what scrubreel scrubs a video by, and its distance is what scrubreel's pool keeps decoders by. Don't bind a reel to the box's scroll: what the box scrolls is the runway. Set scrubreel up as its own guide says (`node_modules/@webflow/scrubreel/skills/scrubreel/SKILL.md` once it's installed), one reel to a section's stage, with `measure: false`, and hand it both from the frame:

```js
// After draw() has worked out each section's progress and distance, s.id being its reel
reels.update(Object.fromEntries(sections.map((s) => [s.id, s.distance])));
for (const s of sections) reels.setProgress(s.id, s.progress);
```

The distances are in pixels, scrubreel's unit unless its reaches are set in another. Distances handed over before a reel's rung is picked are dropped, so hand them over again once `reels.ready` has resolved, or a box come back to mid-reel shows the poster until the next scroll.

## On the compositor

A box that only moves things, with nothing pacing its loop and nothing at a pace of its own, can be drawn by the browser's compositor: its lap is a straight function of the box's offset, a sawtooth with a tooth to a lap of the runway, and that is what a scroll-driven animation is. It then moves with the scroll itself and goes on moving while the main thread is busy.

```js
const timeline = new ScrollTimeline({ source: box, axis: 'block' });
const timing = {
	timeline,
	iterations: (box.scrollHeight - box.clientHeight) / runway.period,
	fill: 'both'
};
const at = (px) => `translate3d(0, ${px}px, 0)`;

// The lap, a tooth to a lap of the runway: the offset, folded, on the compositor
paper.animate([{ transform: at(0) }, { transform: at(-lapPx) }], timing);

// A stage pinned for its section's travel, as the frame would pin it
for (const s of sections) {
	const travel = Math.max(0, s.height - screen);
	if (!travel) continue;
	s.stage.animate(
		[
			{ offset: 0, transform: at(0) },
			{ offset: s.top / lapPx, transform: at(0) },
			{ offset: (s.top + travel) / lapPx, transform: at(travel) },
			{ offset: 1, transform: at(travel) }
		],
		timing
	);
}
```

The scroller's range is a whole number of laps, so a fold lands on the same frame of the next iteration. Make the animations again whenever the lap or `runway.period` is measured again, and keep drawing from `frame` where `ScrollTimeline` doesn't exist. `frame` still works out what isn't a transform, each section's progress and distance included. Pacing, parallax and lag can't be drawn this way: pacing takes `t` off the offset, and a lag is a function of time, not of the offset.

## Taking it down

```js
runway.destroy(); // takes the runway out of the box
observer.disconnect();
offScreen.disconnect();
cancelAnimationFrame(raf);
```

And remove the gate's listeners and the `pagehide` one, or add them with an `AbortController`'s `signal` and abort it.
