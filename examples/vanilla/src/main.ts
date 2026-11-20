/**
 * The page: a studio site that happens to loop. The browser scrolls an empty
 * runway; the library pins the body to the screen and scrolls it to the folded
 * coordinate, so the page is ordinary markup in flow and nothing here moves it.
 * No transform, so the nav can be fixed, a label can be sticky, and the
 * browser can find, focus and jump to anything in it.
 *
 * A lap is what the body scrolls, pixel for pixel, which is why the footer has
 * to be the hero and exactly one screen of it. The hero block is cloned once,
 * after the last section, and the seam it sits in is one screen tall, so the
 * lap ends on the frame it began on: crossing the seam is a cut with nothing to
 * blend, and a whole-lap fold of the runway changes nothing on screen.
 *
 * What is left for the page to draw is what is not the page: the progress bar,
 * and which blocks have entered.
 */

import { RunwayScroll } from '@webflow/runway-scroll';
import { mountProbe } from '@webflow/runway-scroll/probe';
import './style.css';

/** A block enters once its top is this far down the screen, as a fraction of a screen. */
const ENTER_AT = 0.86;

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const lap = $('lap');
const progress = $('progress');

// The footer is the hero. Before the loop is made, so the lap it measures has its end.
const hero = $('hero');
const footer = hero.cloneNode(true) as HTMLElement;
footer.removeAttribute('id');
$('seam').append(footer);

/** An element that enters when it comes into view, measured in px down the lap. */
interface Block {
	el: HTMLElement;
	top: number;
	bottom: number;
	live: boolean;
	/** The hero, both times: entered for good, so the two ends of the lap match. */
	pinned: boolean;
}

let blocks: Block[] = [];
let screenPx = 0;

// Native: nothing paces the page, so it moves exactly as the browser scrolls
// it, chunky wheel and all. A site that wants a say in the pacing opts in
// with `ease`, `maxVhPerS` and `backlogVh`.
const engine = new RunwayScroll({
	content: document.body,
	frame: ({ t }) => {
		if (!(screenPx > 0)) return;
		progress.style.transform = `scaleX(${t / engine.lapVh})`;

		// Entered while any of it is on screen, reset once none of it is, so the
		// next lap gets its entrance again. Derived from the coordinate, not observed.
		const y = engine.tPx;
		const enterLine = y + screenPx * ENTER_AT;
		for (const b of blocks) {
			const live = b.pinned || (b.top < enterLine && b.bottom > y);
			if (live !== b.live) {
				b.live = live;
				b.el.classList.toggle('is-live', live);
			}
		}
	}
});

/**
 * Measure the blocks, and one screen with them: the pinned body is a screen at
 * its largest, so a phone's URL bar cannot move the entrance line. Offsets are
 * taken relative to the lap, so where the body is scrolled to cancels out.
 * Reading the rects here also settles the initial styles, so the first
 * `is-live` transitions from them.
 */
function measure(): void {
	screenPx = document.body.clientHeight;
	const lapRect = lap.getBoundingClientRect();
	if (!(screenPx > 0) || !(lapRect.height > 0)) return;
	// The lap's blocks, and the hero's clone in the seam after it.
	blocks = Array.from(document.body.querySelectorAll<HTMLElement>('[data-enter]'), (el) => {
		const rect = el.getBoundingClientRect();
		const top = rect.top - lapRect.top;
		return {
			el,
			top,
			bottom: top + rect.height,
			live: el.classList.contains('is-live'),
			pinned: el.classList.contains('hero')
		};
	});
}

// After the loop is made: a screen is the body's height only once it is pinned.
measure();
new ResizeObserver(measure).observe(lap);
document.fonts?.ready.then(measure);

mountProbe(engine, { sections: '#lap > section' });

// Navigation: to a section, the short way round the loop, gliding there over a
// second. A cut instead, for a visitor who would rather nothing moved by itself.
const still = matchMedia('(prefers-reduced-motion: reduce)');
for (const button of Array.from(document.querySelectorAll<HTMLElement>('[data-to]'))) {
	button.addEventListener('click', () => {
		const target = document.getElementById(button.dataset.to ?? '');
		if (!target) return;
		engine.scrollToPx(target.getBoundingClientRect().top - lap.getBoundingClientRect().top, {
			duration: still.matches ? 0 : 1
		});
	});
}
