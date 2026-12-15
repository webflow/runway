# Changelog

## [Unreleased]

### Fixed

- The prompts that install the library, `add` and `box`, name its package, `@webflow/runway-scroll`,
  where they said "install it". The library isn't on npm by its short name, which anyone can
  publish. They have no `proven` date until each has been run with its new words.
- The README names each entry point by the package, "A host of its own" in its heading, and the
  guide gives scrubreel's guide where npm puts it, under `node_modules/@webflow/scrubreel/`.

## [0.4.1] - 2026-12-14

### Changed

- The package's `homepage` is its GitHub README until the docs site launches.

## [0.4.0] - 2026-11-20

### Changed

- The package is published as `@webflow/runway-scroll`. Import from `@webflow/runway-scroll`,
  `@webflow/runway-scroll/engine` and `@webflow/runway-scroll/probe`.

### Added

- `runway-scroll/engine`: `RunwayEngine`, the loop for a page that runs its own
  frame loop (a WebGL scene, a canvas) and sets its own lap. The same runway,
  fold, rest, pacing and glides as `RunwayScroll`, in px only: the host's loop
  calls `tick(now)` when the engine has asked for a frame through
  `requestFrame`, and draws from `tPx`; the engine never asks the browser for
  one. The runway is the host's element, sized to `laps` times `period` px only
  at rest and given its height back on `destroy`, and the lap is the host's,
  set with `setPeriod` (drift of 2 px taken at once, anything else at rest).
  `maxPxPerS` and `backlogPx` can be set while it runs; `freeze()` holds the
  scroller for an overlay, writing nothing and putting it back on release;
  `leadPx`, `movedPx`, `settled`, `gliding`, `carrying` and `landed` say where
  it stands. `EngineOptions` is its options, and `RUNWAY_PX` comes with it. A
  class of its own rather than more `RunwayOptions`: a host's clock leaves
  nothing for the browser's frames to do, and a host's lap nothing for
  `content`. The README's "A host of its own" is its reference, and the guide
  routes a site with a frame loop of its own there.
- `scrollTo(t, { duration, easing, onComplete })`, and `scrollToPx` the same: a
  glide, the short way round from where the page is drawn, on the wall clock,
  with an ease-in-out unless given an easing. It moves the follower only, and
  the scroller is put under the page once it has landed and come to rest, as a
  backlog's gap is, so nothing is written while it moves. A scroll or a finger
  takes over from it wherever it has got to, another `scrollTo` replaces it,
  and `onComplete` is called for one that lands, after the `frame` that shows
  it. `Glide` is the options' type. Without a duration, `scrollTo` is the cut
  it was.
- `mountProbe` takes a `corner` (`bottom-left`, the default, `bottom-right`,
  `top-left` or `top-right`): where the panel opens until it is dragged.
- The probe folds. The button at the end of its header row takes it down to
  that row and its readout, and back. Whether it is folded is kept for the tab
  in `sessionStorage`, like where it was dragged, so a new tab opens it unfolded
  in its corner. Unfolded where it was dragged, it is settled back onto the
  screen.
- The probe's bands take a click: the loop goes to where the band's section
  starts. `mountProbe` takes a `goTo(t)` that says how, given that place in
  loop-vh; without one, it is `scrollTo(t, { duration: 1 })`, a glide over a
  second, or a cut for a reader who prefers reduced motion. Hovered, a band's
  tag fades to the lit band's color.
- The agent guide, `skills/runway-scroll/`, shipped in the package: how to lay
  a lap out so the seam is a cut, who draws the page, the house rules for the
  lap, its pace and a loop in a box (`references/taste.md`), a loop in a box
  with its gate, parallax and lag (`references/box.md`), how to verify a loop
  in a browser (`references/verify.md`), prompts for a person to hand an agent,
  and a snippet for a project's `AGENTS.md`. The README says how to hand it to
  an agent, and `test/guide.test.ts` holds the guide to the code.
- Doc comments on `RunwayScroll`, its constructor, `destroy()` and `touching`,
  and on `mountProbe` and `Probe`. The maintainer's notes that were the doc of
  `Frame` in the published types are gone from it.
- `AGENTS.md`, for agents and people working on this repository, which
  `CLAUDE.md` imports.
- `laps`: how many laps the runway has.

### Changed

- The engine sleeps at rest. It asks for animation frames only while something
  moves or settles, and `frame` is called on those, not on every frame: the
  last call before it stops has a velocity of 0, and a scroll, a finger, a
  resize, a cut or the page shown again (`pageshow`, `visibilitychange`) wakes
  it. The first frame after a wake is timed as the last one was. Code that
  reads `t` from a `requestAnimationFrame` loop of its own can see the frame
  before for a while after a wake; `frame` is always current.
- `velocity` is the follower's travel over the last 100 ms of wall clock, the
  short way round, rather than this frame's move over this frame's clamped
  `dt`. A stall no longer reads several times too fast, a frame with no scroll
  event in it no longer reads as a stop, and a notch is no longer one frame's
  spike. A cut, and a jump the browser made to show something, are not
  movement. It comes to exactly 0 once nothing has moved for 100 ms, and the
  engine keeps its frames until it has.
- The probe asks for frames only while its reading moves: a scroll (of the
  window or of a box), a click, a resize or the page shown again wakes it, and
  it stops once the reading has held still. Its frames come after the
  engine's, so it reads each one fresh.
- The probe's lines move by `transform`, each on a layer of its own
  (`will-change: transform`), not by `top`: a frame that moves one lays
  nothing out and paints nothing. A line is as tall as its track and drawn by
  its top border, so it moves down it by a share of its own height, as it did
  by a share of the track's.
- Loop Studio's nav glides to its sections, and cuts under reduced motion.
- `pnpm e2e` checks that a still page asks for no frames at all, from anything,
  that a glide leaves the window alone until it lands, and that the probe
  follows.
- The package's `repository` is webflow/wf-runway, and its `homepage` the docs
  site. `pnpm release` bumps the guide's `library-version` with the package's.
- No source maps in the package. The build is unminified and keeps every doc
  comment, so a map only carried the source a second time: the tarball is 40%
  smaller. A `//` comment stays in `src/`.
- `destroy()` takes every listener away at once, with an `AbortController`, so
  it needs `addEventListener`'s `signal` (Chrome 90, Firefox 86, Safari 15). A
  `content` the loop cannot draw throws one error for all three reasons,
  ``RunwayScroll: `content` is `document.body`, in the window, in standards mode``,
  and a window with no body yet throws `RunwayScroll: no document body yet`.
  With the runway's height written without `calc()`, the engine is 87 bytes
  smaller, minified and gzipped.
- The loop is one core, `src/core.ts`, and `RunwayScroll` and `RunwayEngine`
  thin wrappers over it. The core's seams (the clock, the lap, and a hold that
  writes nothing) are what set the two apart; no option, member, type or
  default of `RunwayScroll` changed with it. The main entry is 553 bytes larger
  for them, minified and gzipped: 4,401 rather than 3,848.

### Fixed

- A run of quick flicks on iOS no longer stops dead about once a lap. The
  runway is a million pixels long, in an even number of laps and never fewer
  than four, not four laps: the page is put back in its middle only at rest, or
  at an end, and a write there ends an iOS coast, so a runway of four laps ran
  out under flicks that never rested. And a drag is no longer folded under the
  finger half a lap from the middle: iOS ends a pan the moment the offset is
  written under it, and the coast its release would have thrown. It is folded
  at rest, or at an end, as everything else is.
- No flash on iOS when the window's offset is written: a re-center, a gap
  closed, a cut, a new lap. A sticky body is placed against the offset, and iOS
  drew it a frame late after a write, where the old offset put it, whole laps
  off the screen: a frame with no page in it, only what was fixed. In WebKit
  the body is now pinned `fixed`, placed against the screen, so a write moves
  nothing that is drawn; its find-in-page scrolls the body itself, so nothing
  is lost. Everywhere else it is still `sticky`, for Chrome's find-in-page.
  What a box that scrolls across holds (a code block, a wide table) is drawn
  apart from the body on iOS, and can still show nothing for that frame: the
  README and the guide say to give it a layer of its own.
- Fewer writes at rest. Rest leaves the offset where it is until it has
  drifted a quarter of the runway less half a lap (`slackFor`; half a lap, as
  before, on a runway of four), and a lap that changes is taken at the copy of
  the place nearest the offset rather than at the middle, which is often no
  write at all. A loop in a box is drawn on a sticky layer, which iOS draws a
  frame late after a write as it did the body. `recenterDelta` takes that slack
  as an optional fourth argument. The probe's runway column is the whole
  runway in quarters.
- A reload that restores an offset more than half a lap from where the page
  landed, on a lap that changes in the same frame (its fonts arrive), lands
  where the last visit left off. Its jump was folded by whole laps of the lap it
  was leaving, and landed that lap's difference from the new one away.
- `touching` is true for the whole of a drag. A browser cancels a touch's
  pointer as soon as the page starts to pan, and that `pointercancel` was taken
  for the finger lifting: pacing applied under the finger, a drag was not
  folded through, and a finger held still for 150 ms had the page written
  under it. A touch pointer's cancel is now ignored, and `touchend` and
  `touchcancel` say when a finger has lifted.
- A scroll event that reads back the offset the engine has just written is its
  own echo, and no longer pushes rest back.
- The probe follows sections that are swapped for others, as a router swaps a
  page's view: it watches whatever holds the sections it found last, and reads
  the sections again when that changes size or leaves the document, rather
  than watching the first page's for good.
- A place worked out from a section's start, as a glide to it is, can land a
  hair short of it, and the probe read that as the section before. A band is
  lit from a pixel of the lap before its start.
- A lap of eight screens that changes is applied at rest, as a lap of content
  already was, not the moment it is measured. An in-app browser resizes its
  view for a toolbar of its own, which changes `lvh` in the middle of a coast,
  and the write the new lap earned there ended the coast on iOS.
- On a touch screen (`pointer: coarse`), a lap of eight screens is kept when
  the screen changes only in height, its width within 24 px of what it was:
  that is the browser's own toolbar or a soft keyboard, coming and going as the
  page is read, and each one used to cost a new lap and a write at the next
  rest. A turn changes the width, and is taken, at rest. A lap of content is
  the content's, whatever the screen does.
- A page the browser carries to its top (the iOS status-bar tap, or Home)
  lands on the start of the lap. From the middle of a million pixels the
  browser takes a few hundred milliseconds to get there, and the carry was
  only known in the runway's first lap, so the boundary fold, which keeps room
  for two of the stream's biggest steps, wrote the offset tens of thousands of
  pixels short of the top: the browser's scroll stopped there, and the page
  landed wherever that was. A carry is now a backward rate no gesture reaches,
  ten laps a second on the wall clock, kept up for more than a lap, once the
  page has first rested and with no finger down. While it lasts the page holds
  where it is and nothing is folded, and at the top the cut leaves no gap for
  rest to close. A finger, a step forward or rest ends it. `pnpm e2e` checks
  it with a smooth scroll to the window's top.
- A page shown again (`pageshow`, `visibilitychange`) somewhere other than it
  was hidden is shown there at once. The step was read as a scroll, so with
  `ease`, `maxVhPerS` or `backlogVh` set the page swept across everything in
  between, or a backlog dropped most of it. It is taken whole now, the follower
  snapped to it, with a velocity of 0, as a jump the browser makes to show
  something is.
- `touching` stays true until the last finger has lifted. The first of two
  fingers to lift ended it: pacing applied under the finger still down, and
  rest could write the offset under it.

## [0.4.0] - 2026-09-18

### Added

- `content: document.body`: the loop draws the page. The body is pinned to the
  screen (sticky, with inline `!important` declarations that `destroy` puts
  back) and scrolled to `tPx` every frame, before `frame` is called. Nothing is
  transformed and no stage is needed, so `position: sticky` and `fixed`,
  find-in-page, focus and anchors work as on any page. The price is a repaint
  for every frame that scrolls, which the README states; a transform from
  `frame` is still the way to draw without one. The window and the body only:
  anything else throws before a style is touched.
- With `content`, the lap is the body's own scroll range, a pixel of scrolling
  to a pixel of page, and there is no runway element: the root is given the
  height. `t` is still loop-vh, so `lapVh` is the page's length rather than 800,
  and `period` is that range. A change of lap is left for rest, with the runway
  it needs, and keeps the pixel the page was at rather than the fraction. An
  offset the browser restores on a reload is the exception: until the visitor
  moves the page, a new lap is folded against that offset rather than kept to
  the pixel, whether the lap was already waiting or arrives later, because the
  page is made before its fonts arrive and the last visit ended on the lap
  they make. So a reload lands where the visit left off.
- With `content`, a scroll the browser gives the body (a focus, an anchor,
  `scrollIntoView`) is followed, the short way round, and a step bigger than a
  screen and faster than any fling is taken whole even where a backlog would
  have dropped it: that is how Chrome's find-in-page shows a match.

- `pnpm e2e`: the engine checked in a real browser. Loop Studio in headless
  Chrome over the DevTools protocol, from the dev server and as the built file,
  standing up and taking down its own vite and Chrome. The built file is where
  web fonts arrive after the page is made, which is how the reload above was
  found: the browser restores at no fixed moment, the engine had one order of
  three wrong one time in three, and so it reloads several times and wants
  every one of them.

### Changed

- Loop Studio is drawn by the library: no stage, no transform, a `fixed` nav and
  a `sticky` label. Its seam is exactly one screen, since the lap is measured.

Without `content`, nothing has changed: 800 loop-vh, a runway element sized in
`lvh`, and the page drawn from `frame`.

## [0.3.0] - 2026-09-07

### Breaking

- `ScrollEngine` is `RunwayScroll`, and `EngineOptions` is `RunwayOptions`. The
  API was carrying decisions no caller was in a position to make better.
- The runway is inserted for you, into `document.body` or into the `scroller`
  element, sized in CSS and removed again by `destroy`. `setRunway` is gone,
  and so is the element every page had to add, size and keep in step.
- `loops` and `lapVh` are gone with it: four laps of 800 loop-vh, always, so
  `0 <= t < 800` means eight screens of scrolling on every page that uses this.
  `setLap` is gone; the lap cannot move any more.
- `start()` is gone: constructing it starts it. `destroy()` is the only half of
  the pair left.
- `remeasure()` is gone. A `ResizeObserver` on the runway and a debounced
  `resize` re-measure it; nothing has to remember to.
- `on()` is gone, for a single `frame` option: `new RunwayScroll({ frame })`.
- `onJump()` is gone. The cut to the lap's start after the browser carries the
  page to the top still happens; there is no hook to cover it, because the
  picture at offset 0 is the one the cut lands on.
- `recentreDelta` is `recenterDelta`. American spelling throughout.
- `mountProbe` takes the engine and, at most, `sections` and `labelOf`. `loops`,
  `lap` and `parent` are gone, and so is `probe.measure()`: the lap is the
  engine's own, the FOLD column reads in fractions of it rather than anyone's
  pixels, and the bands re-measure themselves.

## [0.2.1] - 2026-09-06

- On npm as `runway-scroll`, since the bare name is taken, and the probe is
  `runway-scroll/probe`. Before, the package was installed by git tag.
  `pnpm release` now publishes, and `main` still carries no `dist/`.

## [0.2.0] - 2026-09-06

- `ScrollEngine`: native by default. `ease`, `maxVhPerS` and `backlogVh` are
  optional and off unless set, so `t` is the browser's own offset, folded, and
  a chunky wheel notch lands whole in the frame it happened. Each of the three
  works on its own: a ceiling without easing is a plain rate limit, and a value
  that is not positive is off.
- `ScrollEngine`: rest is read from what is moving the page. Once a finger has
  been down the page must go quiet for 150 ms, since a coast has no gaps in
  it; any other stream is a series of steps, and a step nothing has followed
  for 50 ms has landed, so a steady roll of a wheel is re-centered between its
  notches rather than at the runway's end.
- `ScrollEngine`: the boundary fold measures the runway's bottom from where the
  scroller actually clamps, a screen short of its last pixel. Before, it was
  measured from the last pixel, so on a lap under ten screens it could never
  fire and a long scroll ran into the bottom. It also keeps room for two of
  the stream's biggest steps, so a notch or the fastest frame of a fling never
  loses travel to the clamp.
- `examples/vanilla`: native; nothing paces the page.
- `runway/probe`: the `?` and its explainer are gone. The panel reads on its
  own: the lap with its sections, the runway with the copy you stand on, and
  the offset, the section and the copy in its foot.

## [0.1.1] - 2026-09-05

- `ScrollEngine`: every write to the offset is instant. `scrollTop = y` and
  `scrollTo(x, y)` both honour the page's computed `scroll-behavior`, so on a
  host page that sets it to `smooth` a fold would animate across a whole lap
  instead of cutting through it. The window path no longer forces `left: 0`.

## [0.1.0] - 2026-09-05

- `ScrollEngine`: the looping runway driver, for the window or an element that
  scrolls: rest-gated whole-lap folds, the momentum ceiling and backlog, the
  boundary fold, the carried reading, landings and resizes.
- `wrap`, `recentreDelta`, `nearestCopyDelta`: the arithmetic, on its own.
- `runway/probe`: the fold and runway instrument, with the explainer.
- `examples/vanilla`: Loop Studio, a site that happens to loop.
