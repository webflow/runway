# Verify

How to tell a loop works before saying it does. Most of what goes wrong with one shows in two places: at the seam, and on the probe.

## Turn the probe on

```js
import { mountProbe } from '@webflow/runway-scroll/probe';

const probe = mountProbe(runway, { sections: 'main > section', corner: 'bottom-right' });
```

`sections` should start and end the lap, and leave the seam's copy out: the first one's top is the top of the fold, and the last one's bottom is its bottom. It injects its own styles, it's hidden from assistive technology, and it's `fixed`, so it doesn't lengthen a drawn page's lap.

- **Fold** is one lap, with a band for each section at its share of the lap. Its line is `t`. It goes round, and at the seam it runs off the bottom and on again at the top.
- **Runway** is the scroller: the whole runway in quarters, with the one the offset is in lit, and the readout's last number is which lap of the runway it is on. Its line is the scroller's own offset. It drifts away from the middle as the page moves, and once it is near a quarter mark, at rest it is put back to the middle by whole laps while the fold line stays where it was: that is the re-center. Short of that, rest leaves it where it is, since every write to the scroller shows on iOS. During a fling it should drift, and snap back only once the page has stopped. One fold doesn't wait, and moves nothing on screen either: anything that reaches the runway's end, within a tenth of a lap of it, is folded there, a drag included. A drag in the middle of the runway is never folded under the finger, as iOS would end the pan and its coast.
- The foot says the same in words: `t` in vh, the section, and which lap of the runway's, as in `412vh · work · 126/250`.

Drag it by its header row, click a band of the fold to take the loop to its section, fold it with the button at the end of that row, and hide it with the backtick key. `probe.destroy()` takes it away.

### What it shows when the seam's copy is the wrong height

The probe takes the sections' span, from the first one's top to the last one's bottom, to be the lap. Where the loop draws the page, the lap it measures is that span only if the copy after the last section is exactly one screen. So with the probe mounted:

- **Click the last band.** The loop goes to where the probe puts that section. Its top should land at the top of the screen. Past it, the copy is too tall; short of it, too short, by most of the difference. (With a copy of a 960px hero on a 720px screen, it lands 207px past.)
- **Bring the copy's top to the top of the screen** (`runway.scrollToPx()` to its `offsetTop`): the readout should say `0vh`, at the start of the fold. A copy too tall reads near the end of the lap there, and comes round later, where the page jumps back; a copy too short has come round already.

### When you're done with it

Take the probe out, or keep it to development and say so in your report; the same goes for `window.runway`, below. Whatever the bundler, a dynamic import behind a flag the build turns off leaves the probe out of what ships; with Vite that flag is `import.meta.env.DEV`, which only Vite (and tools built on it) replaces:

```js
if (import.meta.env.DEV) {
	window.runway = runway;
	const { mountProbe } = await import('@webflow/runway-scroll/probe');
	mountProbe(runway, { sections: 'main > section', corner: 'bottom-right' });
}
```

Elsewhere, use the bundler's own development flag, or delete the lines. Either way, build the site once and check the probe isn't in it: its class, `runway-probe`, is in no file the build writes.

## Expose the loop for checks

In development, hand the loop to the page: `window.runway = runway`. A check can then read `runway.t`, `runway.tPx`, `runway.rawScroll`, `runway.period` and `runway.lapVh`, and cut with `runway.scrollTo()`. Until `runway.period` is above 0 the lap hasn't been measured: `scrollTo()` does nothing, and `frame` isn't called. Like the probe, it stays out of what ships ([above](#when-youre-done-with-it)).

## Done means

- [ ] Wheel through two laps each way: it never stops, never jumps, and never runs into an end.
- [ ] The seam is a cut. Scroll slowly across it both ways, and nothing changes as `t` passes 0. Then the sturdy check, by screenshots at a device scale of 1, with the probe and anything else fixed, such as a header, hidden (`visibility: hidden`): they don't move with the page, and the probe's readout changes with it. Take one at the start of the lap, after `runway.scrollTo(0)`, and one 200px before it, after `runway.scrollToPx(runway.period - 200)`. Lay the second, from 200px down, over the first from its top, and count the pixels that differ by more than 64 levels in a channel; do the same at every shift from 190 to 210. The fewest should differ at 200, and at least twice as many three pixels either side of it. That dip is the pass, whatever is left at 200: `period` is whole pixels and a page's lap may not be, so a line of text can be drawn a hair differently either side of the seam. A seam that jumps has no dip, since a block of the page differs at every shift.

  In a box, hide its buttons as well, compare the box alone, and move the paper 200px, not the runway. With `times` and `lapPx` measured as the box measures them (`times` is 1 unless the lap is drawn several times to a lap of the runway):

  ```js
  runway.scrollToPx(runway.period - Math.round((200 * runway.period) / (times * lapPx)));
  ```

  The paper moves by fractions of a pixel, so there the dip can be a pixel either side of 200.

- [ ] A canvas or a video on the first screen keeps its picture across the seam. From the start of the lap (`runway.scrollTo(0)`), step across it both ways, `window.scrollBy(0, -48)` and back, slowly enough to watch each crossing: the picture never blinks out or jumps for a frame. A frame is too short to trust to the eye, so log it as well ([below](#in-an-automated-browser)).
- [ ] A fling on a trackpad or a phone coasts to its own end, and the probe's runway line snaps back only after it, and only from near a quarter mark.
- [ ] On an iPhone, a tap on the status bar goes to the start of the lap. Without a device, say you couldn't check it. A browser carrying the page to its top is the same thing anywhere: in headless Chrome, `window.scrollTo({ top: 0, behavior: 'smooth' })` from wherever the page rests lands at `t` 0.
- [ ] On an iPhone, where the loop draws the page, a code block or a table that scrolls across keeps what's in it as the probe's runway line snaps back. Without a device, say you couldn't check it.
- [ ] A reload mid-lap lands where it was. A box keeps its place only if you keep it ([`box.md`](box.md#its-place-on-a-reload)).
- [ ] The keys move it as on any page: Space, Page Down and the arrows scroll it, and keep going round. Where the loop draws the page, Home goes to the start of the lap and End to its last screen, the one before the copy.
- [ ] Where the loop draws the page: find-in-page, an anchor link, a link to `#section` opened fresh, and a Tab onto something off screen each show their target, and the loop follows. `fixed` and `sticky` elements stay put.
- [ ] A still page asks for no frames (below).
- [ ] A loop in a box: shut, a wheel over it scrolls the page, and it shows the section's own work, none of it under its button; its button opens it and takes the focus into it, and it loops, by the wheel and by Page Down; Escape and its other button shut it and give the focus back to the button that opened it; the focus leaving it, by Tab or a click, shuts it too; scrolled off the screen, it's shut when it comes back. A Tab onto a link in it shows the link, and the loop follows.
- [ ] With `prefers-reduced-motion: reduce`, a jump cuts, a drawing the scroll would draw is there whole, and nothing moves at its own pace: no parallax, and no lag closing once the scroll has stopped.
- [ ] At 375 px wide, all of the above still holds.
- [ ] The console is clean, and the build leaves the probe out (or you say it ships).

## In an automated browser

- A hidden or background tab pauses `requestAnimationFrame`, so nothing loops there and `frame` is never called. Check in headless Chrome or a visible tab.
- Move the page as a reader would: real wheel input (`page.mouse.wheel(0, 120)`), or `window.scrollBy(0, 120)` and let the loop draw it. To go to a place, cut with `runway.scrollTo()`. Never read the page's place from `scrollY`: it's the runway's offset. Where the loop draws the page, the page's place is `document.body.scrollTop`, which is `runway.tPx`.
- Click by coordinates (`page.mouse.click(x, y)`), not with Playwright's `click()`. It scrolls its target into view first, which nudges the runway, and runway-scroll takes that for the reader scrolling: a glide the click starts stops after one frame.
- The seam's copy doubles everything on the first screen, so a selector finds two of it. Take the first match, which is the page's own.
- A copy drawn a frame late shows for that frame only, which a screenshot almost never catches. Log it instead, through a run of cuts both ways: wrap the copy's `drawImage` and whatever draws the original (a WebGL context's `drawArrays` and `drawElements`), and record `document.timeline.currentTime` at each call, which is the same for everything in one frame. Every frame that draws the original should draw the copy too, the cuts' included. Don't check the copy with `getImageData`: Chrome can move a canvas that's read back off the GPU, and a WebGL canvas drawn into it every frame then stalls the page, which looks like a fault of its own.
- Reduced motion is a setting of the context: `browser.newContext({ reducedMotion: 'reduce' })`, or `page.emulateMedia({ reducedMotion: 'reduce' })` on a page that's open.
- A headless browser can't fling, so test the re-center without one, from out near a quarter mark, as the re-center waits for that (`runway.laps / 4` laps from the middle, less half a lap; the window's scroll by `scrollBy`, a screen or less a frame, gets there). In the page, keep the time of the last `wheel` event (a listener of its own, with `performance.now()`), and on every animation frame record the frame's own time (the timestamp `requestAnimationFrame` passes its callback), `runway.rawScroll` and `runway.tPx`, through a burst of wheel steps and for half a second after. `rawScroll` moves with the wheel and jumps back by whole laps (`runway.period`) while `tPx` moves only with the wheel: that jump is the re-center. It waits for 50 ms with no scroll, so a headless loop of wheel steps that stalls that long gets one mid-burst, fairly. So time each against the page's last `wheel` before its frame, not the test's clock: a re-center in a frame that began less than 50 ms after a wheel event is the fault, unless `rawScroll` was within a tenth of a lap of either end of the runway, where a moving page is folded on purpose. Sampled once at the end, it shows nothing.
- Press keys with `page.keyboard.press('PageDown')`, focus on the page; in a box, after its button has given it the focus.
- Count the frames a still page asks for. After a second with nothing moving, this should give 0:

```js
const asked = await page.evaluate(
	() =>
		new Promise((done) => {
			const raf = window.requestAnimationFrame;
			let n = 0;
			window.requestAnimationFrame = (fn) => (n++, raf(fn));
			setTimeout(() => ((window.requestAnimationFrame = raf), done(n)), 500);
		})
);
```

## When something is wrong

### It jumps where it comes round

| Cause                                                                                                                                                                                              | Fix                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Where the loop draws the page, the copy after the last section isn't exactly one screen (`height: auto`, a margin)                                                                                 | `height: 100lvh; overflow: hidden` on its block, after `height: 100vh`                                                               |
| There is no copy, or it isn't of the first screen                                                                                                                                                  | Clone the first block into the seam before the loop is made, so the lap it measures has its end                                      |
| The copy is styled by an `id` it no longer has (`#hero { … }`, `#hero .title { … }`), often in one media query only                                                                                | Style the first screen by class, which the copy keeps                                                                                |
| Something on the first screen looks different in its copy: a script changes the original once the copy is made, or reaches only the first match (an entrance it plays, a class or a style it sets) | Do to the copy whatever is done to the original, at load and after: select by class, every match. An entrance there is live for good |
| Drawn from `frame`, the paper is moved by `tPx` while its content isn't eight screens                                                                                                              | Move it by `t / runway.lapVh` of the lap's measured height                                                                           |
| Something else is in a drawn page's flow                                                                                                                                                           | Make it `fixed` or `absolute`, or put it in the lap                                                                                  |

### A canvas or a video blinks or jumps where it comes round

| Cause                                                                                                               | Fix                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| It was cloned into the seam and left: a cloned canvas has no picture, and a cloned video starts from its beginning  | Draw the copy from the original straight after each draw, in the same task (`drawImage`). A video's copy is a canvas given the original's frames |
| Its copy is drawn only once an `IntersectionObserver` says it's on screen, which it says only after the cut's frame | Draw the copy whenever the original is on screen or near it, or decide from `runway.tPx` in `frame`                                              |
| What draws it stops once the original is off screen, so the copy holds still while it shows                         | Count the copy as on screen too                                                                                                                  |

### It doesn't loop, or doesn't scroll at all

| Cause                                                                                                     | Fix                                                                                                 |
| --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| It was constructed before the body existed, and threw (`RunwayScroll: no document body yet`)              | Construct it after the DOM: from a module script, or on `DOMContentLoaded`                          |
| `content` is an element other than the body, or the document is in quirks mode, and it threw              | `content` is `document.body` only, in the window, under `<!doctype html>`; a box draws from `frame` |
| A box has no definite height: the runway is a percentage of it, so the lap measures 0 and nothing happens | Give the box a height of its own                                                                    |
| A box is shut (`overflow: hidden`)                                                                        | That's its gate: open it with its button                                                            |

### A fling stops short on a phone

| Cause                                                                                                       | Fix                                                                                                |
| ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Something writes the scroll in the middle of a coast (`scrollTop =`, `window.scrollTo()`)                   | Leave the scroll to the browser and the loop. Move the page with `runway.scrollTo()`, from a click |
| The runway ran out: the probe's runway line reaches an end and jumps back by laps, and the page stops there | A runway-scroll older than this guide, whose runway was four laps: update it                       |

### A reload lands somewhere else

| Cause                                                                                                                        | Fix                                                                                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Something scrolls the window as the page loads (to the top, or to a position a router saved), and the loop folds that offset | Let the browser restore the scroll. On a site with a router, destroy the loop before the router saves a position, so what it saves is the page's place |

### Something fixed or sticky moves with the page

| Cause                                                                                                                    | Fix                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| The page is moved by a transform: a transformed ancestor is the containing block of what's `fixed` inside it             | Let the loop draw the page (`content: document.body`), or keep what's fixed outside the stage |
| A heavy piece was given a layer with `will-change: transform`                                                            | `will-change: opacity`                                                                        |
| A stage in a box is `sticky`: it places by layout, which the transform moving the lap doesn't change, so it never sticks | Pin it by transform ([`box.md`](box.md#pinned-stages))                                        |

### A code block blinks out on a phone

| Cause                                                                                                                                                                                                     | Fix                                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Where the loop draws the page, a box that scrolls across (a code block, a wide table) is a scroll view on iOS, and shows nothing for the frame where the loop writes the window's offset, at rest by laps | Give what it holds a layer of its own: `pre > code { display: block; width: max-content; min-width: 100%; will-change: opacity }` |

### The box catches the wheel or the finger

| Cause                                                                                       | Fix                                                                    |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| It has no gate: an open box never reaches an end, so a wheel over it never scrolls the page | Keep it shut until its button is pressed ([`box.md`](box.md#the-gate)) |
| It stays open once it's scrolled away                                                       | An `IntersectionObserver` on it shuts it once none of it is on screen  |

### Nothing is drawn, or `frame` is never called

| Cause                                                          | Fix                                                   |
| -------------------------------------------------------------- | ----------------------------------------------------- |
| The lap measures 0: a box without a definite height            | Give the box a height of its own                      |
| The tab is hidden, so `requestAnimationFrame` is paused        | Check it in a visible tab or headless Chrome          |
| `frame` draws from a length it measured before the lap had one | Return early until it has: `if (!(lapPx > 0)) return` |

### Frames don't stop

| Cause                                                          | Fix                                                                                                                     |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| A `requestAnimationFrame` loop of your own runs beside `frame` | Draw from `frame`. For something that settles after the loop stops, ask for frames only until it has settled, then stop |

### A glide stops after a frame

| Cause                                                                                | Fix                                                               |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| A scripted click scrolled its target into view, and a scroll takes over from a glide | Click by coordinates                                              |
| Something scrolls as the glide starts: a focus that brings its target into view      | Focus with `{ preventScroll: true }`, in the glide's `onComplete` |

### `t` doesn't match what's on screen

| Cause                                                                  | Fix                                                                                         |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| The page's place is read from `scrollY` or `documentElement.scrollTop` | Read `t` or `runway.tPx`: `scrollY` is the runway's offset, laps away from the page's place |
