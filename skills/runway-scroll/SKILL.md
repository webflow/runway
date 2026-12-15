---
name: runway-scroll
description: Native infinite scroll with runway-scroll, a page that loops so scrolling past the end comes round to the start with no jump, or a loop inside a box on the page. Use this whenever a project has runway-scroll installed, or the user asks for an infinite or endless scroll that comes round, a page that loops or never ends, a footer that runs back into the hero, a loop in a box or a nested scroll that never ends, parallax or lag inside a loop, or help with a looping page that jumps where it comes round, stops at the end, loses its place on reload, cuts a fling short on a phone or traps the wheel, even if they never name runway-scroll. Not for a feed that loads more items as it nears its end. It covers laying the lap out so the seam is a cut, letting the library draw the page or drawing it from one coordinate, pacing, gating a nested loop, and verifying it in a browser. Read it before writing any of it, since scroll code written from memory fights the browser.
license: MIT
metadata:
  library: '@webflow/runway-scroll'
  library-version: '0.4.1'
---

# runway-scroll

runway-scroll makes a page, or a box on it, loop: scroll past the end and you are back at the start, with no jump. The browser scrolls natively. What it scrolls is an empty runway a million pixels tall, in whole laps, that the library puts in, every offset along it is folded onto one lap, and one coordinate, `t`, says where along the lap the page is. Nothing cancels a wheel or a touch, and nothing paces the page unless asked. So what makes a loop look right is how its lap is laid out and who draws it, which is most of this guide.

Links below are relative to this file. A path that starts with `node_modules/` is from the project root: with the package installed, this folder is `node_modules/@webflow/runway-scroll/skills/runway-scroll/`, and the reference is `node_modules/@webflow/runway-scroll/README.md`.

## First

1. **Check the fit.** A page or a box that comes round: past its end is its start. Not a feed that loads more as it nears its end, and not a carousel stepped by buttons. On a site with a client-side router, run one loop per page: start it once the page's transition has played out, and destroy it before the router takes a click or a history step, so the scroll position the router keeps is the page's place and not the runway's offset.
2. **Read the types** for exact signatures: `node_modules/@webflow/runway-scroll/dist/index.d.ts` and the file it imports, where the class is declared, and `node_modules/@webflow/runway-scroll/dist/probe.d.ts`.
3. **Mount the probe** while you work. It shows the lap with its sections, and the runway with the copy the scroller is on: [`references/verify.md`](references/verify.md) says how to read it, and how to keep it out of what ships.

   ```js
   import { mountProbe } from '@webflow/runway-scroll/probe';

   mountProbe(runway, { sections: 'main > section' });
   ```

4. **Decide who draws** ([`references/taste.md`](references/taste.md), "Who draws"). A page of a site lets the loop draw it: `content: document.body`. A page that is mostly a canvas, or has to hold 60 frames a second on a modest phone, is drawn from `frame` by a transform. A loop in a box is always drawn from `frame`: [`references/box.md`](references/box.md).

## The workflow

1. **Lay the lap out so the seam is a cut.** The lap ends on a copy of its first screen, so crossing from its end to its start changes nothing on screen. Where the loop draws the page, that copy goes after the last section, in a block exactly one screen tall, and nothing else is in flow: what isn't the lap is `fixed` or `absolute`.

   ```html
   <body>
   	<!-- Fixed: not in the lap -->
   	<header class="nav">…</header>

   	<main id="lap">
   		<section class="hero" id="hero">…</section>
   		<section id="work">…</section>
   		<section id="contact">…</section>
   	</main>

   	<!-- The first screen again: the last screen of the lap is its first -->
   	<div class="seam" aria-hidden="true" inert></div>
   </body>
   ```

   ```css
   .seam {
   	height: 100vh;
   	height: 100lvh;
   	overflow: hidden;
   }
   ```

2. **Fill the seam, then construct it, once, after the DOM.** The lap is measured, not declared, so the copy goes in first. Its ids are taken out, so style the first screen by class, not by `id`, or the copy won't look like it; and a script that changes the first screen once the page is up has to change the copy too. A clone of a canvas has no picture, and a clone of a video plays from its start: whatever draws the original draws its copy too ([What breaks a loop](#what-breaks-a-loop)). A module script runs once the document is parsed, which is late enough; before the body exists, the constructor throws.

   ```js
   import { RunwayScroll } from '@webflow/runway-scroll';

   const copy = document.getElementById('hero').cloneNode(true);
   for (const el of [copy, ...copy.querySelectorAll('[id]')]) el.removeAttribute('id');
   document.querySelector('.seam').append(copy);

   const runway = new RunwayScroll({ content: document.body });
   ```

   A page drawn from `frame` sits in a stage instead (`position: fixed; inset: 0; overflow: hidden`), with the copy of its first block after the lap, and moves it by transform. A lap of the runway is eight screens, and the content's lap is whatever it measures, so draw it from the fraction `t / runway.lapVh`:

   ```js
   const runway = new RunwayScroll({
   	frame: ({ t }) => {
   		paper.style.transform = `translate3d(0, ${-(t / runway.lapVh) * lapPx}px, 0)`;
   	}
   });
   ```

   `lapPx` is the lap's own height, measured once and again on a resize, never in `frame`. [`references/box.md`](references/box.md) draws a box this way, and the arithmetic is the same in the window, with no `scroller`.

3. **Hide the scrollbar and the rubber band.** A scrollbar would be a ruler against a runway a million pixels long.

   ```css
   html {
   	overscroll-behavior: none;
   	scrollbar-width: none;
   }

   html::-webkit-scrollbar {
   	display: none;
   }
   ```

4. **Leave pacing off.** `ease`, `maxVhPerS` and `backlogVh` are each off unless set, and the loop should come that way: [`references/taste.md`](references/taste.md) says when one is worth it.
5. **Draw from `t`, and move with the loop.** What isn't the page (a progress bar, which blocks have entered) is drawn in `frame`, from `t` or `runway.tPx`. To go somewhere, `runway.scrollTo(t, { duration: 1 })` glides there the short way round, and `runway.scrollToPx(px, { duration: 1 })` does the same in pixels; without a `duration`, either one is a cut. Where the loop draws the page, anchors, focus and `scrollIntoView()` work too: the loop follows the browser.
6. **Gate any loop inside the page.** A box that never ends is easy to scroll into and hard to scroll out of: [`references/box.md`](references/box.md), "The gate".
7. **Destroy it when its page or box goes:** `runway.destroy()`. A body it drew is an ordinary page again, scrolled to the place the loop was at.
8. **Verify it in a browser** against [`references/verify.md`](references/verify.md). Then stop any dev server you started for it, and delete any log, build output or other file you wrote to check it, inside the project or outside it.
9. **Tell the user**, in plain words, for someone who hasn't read this guide: no "lap", "seam", "runway" or "probe" without a clause that says what it is. Keep it under about 450 words; put detail in a table only if they asked for it.
   - First, what a visitor will see change: scroll past the end and the page starts again, with no jump.
   - Then what the loop costs a reader. There is no scrollbar to see where they are or to drag; the footer now runs straight into the top of the page, so nothing says "this is the end"; and the first screen is in the page twice, the second copy hidden from screen readers and the keyboard. In a box: until a reader presses its button, they see one screen of it, and the rest is behind the button.
   - Then what you checked, what you couldn't (a fling on a phone, the iPhone's status bar, find-in-page in a headless browser), and anything you left in for development: the probe, `window.runway`.
   - Any text you wrote that wasn't on the site, quoted, so they can replace it.

## What breaks a loop

- **A seam that isn't a cut.** The copy after the last section is missing, isn't of the first screen, isn't exactly one screen tall, is styled by an `id` it no longer has, or misses what a script does to the original: the page jumps where it comes round.
- **A canvas or a video on the first screen, cloned and left.** `cloneNode` copies a `<canvas>` without its picture and starts a `<video>` from its first frame, so where the page comes round the picture blinks out or jumps. Whatever draws the original draws the copy too, straight after each draw and in the same task: `copy.getContext('2d').drawImage(canvas, 0, 0)`. A WebGL canvas without `preserveDrawingBuffer` reads back blank once it has been shown, so later is too late. A video's copy is a canvas, given each of the original's frames the same way.
- **A copy kept in step only once an `IntersectionObserver` says it's on screen.** The cut puts the copy in the original's place between one frame and the next, and an observer says so only after that frame is drawn. So on the frame of every cut, the copy shows what it last held: nothing the first time, and after that the original as it was when the copy was last seen. Keep the copy in step whenever the original is on screen or near it, since any of those frames can be the cut, or decide in `frame`, from `runway.tPx`: the copy shows while that is within a screen of `runway.period`. And whatever stops drawing once the original is off screen has to count the copy as the original, or the copy holds still while it shows.
- **Anything else in flow, where the loop draws the page.** It lengthens the lap. `fixed` and `absolute` don't.
- **Reading `scrollY` or `document.documentElement.scrollTop`.** That is the runway's offset, laps away from the page's place. Read `t` or `runway.tPx`.
- **Writing the window's scroll yourself.** Its offset is the runway's, so a place on the page isn't a place to write there, and a write during a coast ends iOS momentum. Use `runway.scrollTo()` or `runway.scrollToPx()`, from a click, never in the middle of a fling.
- **A box that scrolls across, in a page the loop draws, with what it holds on no layer of its own.** On iOS it's a scroll view, and for the frame where the loop writes the window's offset (at rest, by whole laps) it shows nothing: a code block's code blinks out. Give its content `will-change: opacity` (`pre > code`, a wide table), as in `node_modules/@webflow/runway-scroll/README.md`.
- **A `sticky` stage inside a box.** `sticky` places by layout, and the lap is moved by a transform, which layout doesn't see: the stage never sticks, and rides through with its section. Pin it by transform ([`references/box.md`](references/box.md)). Where the loop draws the page, `sticky` works: the body really is scrolled.
- **A box without a definite height.** The runway is a percentage of it, so the lap measures 0 and `frame` is never called.
- **A loop inside the page with no gate.** A wheel on its way down the page stops in it, and stays.
- **A frame loop of your own beside `frame`.** It runs whether or not anything moves, and for a while after the loop wakes it can read `t` a frame late. The loop asks for frames only while it moves or settles: draw from `frame`, which is called on each of them, the last with a velocity of 0.
- **`content` that isn't `document.body`, or a document in quirks mode.** It throws. A box draws itself from `frame`; start every page with `<!doctype html>`.
- **Two loops on one scroller.** Destroy the old one first, under hot reload too.
- **A hidden tab.** It runs on `requestAnimationFrame`, so nothing loops in a hidden or background tab. Check it in a visible tab or headless Chrome.

## What to read when

| When                                                                          | Read                                                                     |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Laying a page out, choosing who draws, what drawing the body costs            | This file, and `node_modules/@webflow/runway-scroll/README.md`           |
| A loop in a box: its gate, pinned stages, parallax or lag, a reel in the loop | [`references/box.md`](references/box.md)                                 |
| How it should feel: the lap, pacing, glides, reduced motion                   | [`references/taste.md`](references/taste.md)                             |
| Before saying it's done, and whenever it misbehaves                           | [`references/verify.md`](references/verify.md)                           |
| The fold, rest and the three coordinates                                      | `node_modules/@webflow/runway-scroll/README.md`, "How it works"          |
| The site already runs a frame loop (WebGL) or its lap isn't eight screens     | `node_modules/@webflow/runway-scroll/README.md`, "A host of its own"     |
| An exact signature or default                                                 | `node_modules/@webflow/runway-scroll/dist/index.d.ts`, `dist/probe.d.ts` |
