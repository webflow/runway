# House rules

How a loop is laid out, drawn and paced here, and why. The reasons matter more than the rules: when a site doesn't fit a rule, keep the reason.

These are the rules the runway-scroll docs site and Loop Studio, the library's own example, follow. A rule marked _(proposed)_ isn't written down there yet; treat it as a sensible default.

## The lap

1. **The seam is a cut.** End the lap on a copy of its first screen, so the last frame of the lap is its first, and crossing from one to the other changes nothing on screen. Nothing fades, blends or animates across it: there is nothing to blend.
2. **Where the loop draws the page, the copy is exactly one screen.** `height: 100lvh; overflow: hidden`, after `height: 100vh` for a browser without `lvh`. The lap is measured from what the body scrolls, so a copy shorter or taller than a screen ends the lap somewhere other than where it began. Take every `id` out of the copy, and give its block `aria-hidden="true"` and `inert`: it is a picture of the first screen, not a second one to read or tab through. So the first screen is styled by class, which the copy keeps.
3. **Nothing else is in a drawn page's flow.** What isn't the lap is `fixed` or `absolute`. Anything else in flow lengthens the lap, and scrolls past as it would on any page.
4. **A lap drawn from `frame` is eight screens.** Unless the loop draws the page, a lap of the runway is always 800 loop-vh, eight screens of scrolling. Lay a box's lap out to eight of the box's screens and its paper moves a screen for every screen scrolled: the docs site's boxes are a cap of one screen and two sections of three and a half. A lap of other content still works, drawn from `t / lapVh` of its height, but moves faster or slower than the scroll by as much as it is longer or shorter: a lap of ten screens moves ten for every eight scrolled. A longer lap that should move at the scroll's own pace is followed round several laps of the runway, the short way, with `nearestCopyDelta` (the scrubreel docs site's Loop demo: sixteen screens, two laps). Keep the site's layout either way: the docs site's boxes are laid out to eight screens from the start, and a site's section that is shorter is drawn a whole number of times to a lap of the runway, not stretched or redesigned to fill eight.
5. **Each section is long enough to take in.** A section whose stage is pinned while it passes needs the room for that to be seen: the docs site's are three and a half of the box's screens, a stage one screen tall pinned for the rest.
6. **No scrollbar, and no rubber band.** A scrollbar is a ruler against a runway a million pixels long, not against the page. `overscroll-behavior: none` on `html` takes away the rubber band and the chaining to the browser's own interface.

## Who draws

7. **A site's page lets the loop draw it.** With `content: document.body` the page is scrolled, not moved, so `sticky`, `fixed`, find-in-page, focus and anchors all work as on any page. Draw from `frame` by a transform instead for a page that is mostly a canvas, or that has to hold 60 frames a second on a modest phone: a drawn body costs a repaint for every frame that scrolls.
8. **A heavy piece of a drawn page gets `will-change: opacity`, not `transform`.** It has a layer of its own without becoming the containing block of what's `fixed` inside it. Keep what's in flow cheap to paint. So does what a box that scrolls across holds, a code block's code or a wide table: on iOS the box is a scroll view, which shows nothing for the frame where the loop writes the window's offset unless what it holds has a layer of its own.
9. **A box is drawn by transform, and its stages are pinned by transform, never by `sticky`.** `content` is the body and nothing else, so a loop in a box draws itself from `frame`. And `sticky` places by layout, which the transform that moves the lap doesn't change: a sticky stage never sticks, and rides through with its section.

## Pace

10. **Native by default.** Leave `ease`, `maxVhPerS` and `backlogVh` out, so `t` is the browser's own offset, folded, and a chunky wheel notch lands whole in the frame it happened. Every loop on the docs site comes that way, and Loop Studio's runs that way.
11. **Opt into pacing one option at a time, for a reason you can name.** `ease` when what's drawn should follow the scroll rather than be it; `maxVhPerS` when the tail of a fling moves faster than the eye can follow; `backlogVh` when a fling shouldn't carry the reader far past what was on screen. None of them touches a drag, which moves the page with the finger. _(proposed, as when to reach for each)_
12. **A jump glides for about a second, the short way round.** `runway.scrollTo(t, { duration: 1 })` leaves slowly and lands slowly, and a scroll or a finger takes it over wherever it has got to. Loop Studio's nav glides for a second, and the docs site's scroll links for 1.2.

## A loop inside a page

13. **A loop inside a page is behind a gate.** Shut, the box doesn't scroll (`overflow: hidden`), so a wheel or a finger crossing it scrolls the page on. A button on it opens it; a button in its corner, Escape, or scrolling it off the screen shuts it again, and, in a box that holds anything to Tab to, so does the focus leaving it (the docs site's boxes hold nothing to Tab to, so there it never comes up). Name the buttons for what they do, the opening one by what the reader will get and the shutting one by what it shuts. A box that never ends is easy to scroll into and hard to scroll out of, and nobody should be caught in one without asking for it.
14. **Open, the box takes the focus and keeps the scroll.** `overflow-y: auto; overscroll-behavior: contain`, and the focus on the box (`tabIndex` 0), so the keys scroll it. Shut, it's out of the tab order; shut from its button or with Escape, the focus goes back to the button that opens it. And shut, it shows the first screen of its lap, so that screen holds the section's own work, its heading over its first items, never copy written for the loop. Its button then sits on the box, at its foot, over none of that work's words: a picture may run under it, a title or a caption may not. The docs site's boxes are demos of the box itself, so their cap is a line about the demo and their button sits in the middle, over a veil: that's for a box whose first screen introduces it, not for a section of a site's work.

## At its own pace

15. **Parallax and lag are drawn at the element's nearest copy of the lap.** As if the lap were drawn again above and below it, the element is drawn at the copy closest to the screen, so whatever drifts across the seam is on both sides of it and the seam is still a cut. Its own copy in the cap is hidden: the elements from the start of the lap are drawn there instead. It's for what isn't in a pinned stage, whose pin would carry it.
16. **Keep a speed above about 1 / n, for a lap of n screens.** An element slow enough to stay on screen for more than a lap would have to be in two places at once.
17. **A lag closes all but 5% of the way in its time, and is carried across a lap.** On the wall clock, however long the frames are. Where the element's nearest copy changes, half a lap off screen, the lag is shifted with it, so it never trails across a whole lap.

## Frames

18. **Frames only while something moves.** Draw from `frame`: it's called while the loop moves or settles, the last time with a velocity of 0, and not at all while it's still, so a still page asks for no frames. An effect still settling once those stop, a lag closing, asks for frames of its own until it has, and then stops. Never a `requestAnimationFrame` loop that runs whether or not anything moves; a scene that already has a frame loop drives `@webflow/runway-scroll/engine` from it, and asks for the next frame only when the engine or the scene needs one.
19. **Measure on a resize, never in `frame`.** The lap, each section and each element with a pace of its own are measured once, from layout, and again when the box or the lap changes size. `frame` does arithmetic on `t` and writes transforms. It reads no layout.

## Motion as an option

20. **With reduced motion the page still loops, and nothing moves by itself.** The loop is the reader's own scroll, so it stays. A jump cuts: `scrollTo()` with no duration. A drawing the scroll would draw is simply there, whole, and what would enter is there without the movement.
21. **With reduced motion, parallax and lag go too: every speed 1, every lag 0.** Something drifting against the scroll, or catching up after it has stopped, is movement the reader's scroll didn't make. The docs site's loop in a box then draws no effect at all: each element is where the lap puts it, its copy in the cap shows, and nothing asks for a frame of its own.

## Where these come from

- runway-scroll's README: 1, 2, 3, 4, 7, 8, 9, 10, 18.
- Loop Studio (`examples/vanilla` in the repository): 2, 6, 10, 12, 20.
- The docs site's written rules for its own loops: 2, 4, 5, 9, 13, 15, 17, 18, 19.
- The docs site's pages (Get started, A loop in a box, Navigation, Entrances, Parallax and lag, and the Pacing demo) and its code (its page's loop, its loop in a box and that box's gate, and its stylesheet): 4, 6, 9, 11, 12, 13, 14, 15, 16, 17, 19, 20.
- The docs site's loop in a box, `shared/js/loop.js`, which draws every speed at 1 and every lag at 0 under reduced motion: 21.
- Proposed here: 11, as when to reach for each option; 4, keeping the site's layout; 13, the focus leaving the box; 14, what the box shows shut.
