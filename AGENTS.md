# AGENTS.md

Guidance for coding agents (and people) working on this repository. `CLAUDE.md` imports this file, so there is one copy.

If you are here to _use_ runway-scroll in a site, this is the wrong file: read `skills/runway-scroll/SKILL.md`.

## Project overview

runway-scroll is native infinite scroll without hijacking the browser. The browser scrolls an empty runway a million pixels tall, in whole laps, every offset is folded onto one lap, and one coordinate, `t`, drives everything on screen; given the body, the library draws the page itself, by scrolling it. The package is `RunwayScroll`, the arithmetic it runs on (`wrap`, `recenterDelta`, `nearestCopyDelta`), the probe (`@webflow/runway-scroll/probe`), an instrument that shows the fold and the runway, and `RunwayEngine` (`@webflow/runway-scroll/engine`), the same loop for a page with a frame loop and a lap of its own. Loop Studio, in `examples/vanilla`, is a site that happens to loop.

## Commands

```bash
pnpm install
pnpm build         # tsdown -> dist/ (not committed; a release publishes it)
pnpm check         # tsc over src/
pnpm lint          # prettier --check .
pnpm format        # prettier --write .
pnpm test          # vitest: the engine against fakes (src/*.test.ts), and the guide (test/guide.test.ts)
pnpm e2e           # Loop Studio in headless Chrome over the DevTools protocol
pnpm --dir examples/vanilla dev
node scripts/release.mjs prepare x.y.z   # from a clean main: verify, bump and commit on a release-x.y.z branch, for a pull request
node scripts/release.mjs publish         # once that is merged, from a clean main: verify, publish to npm, tag
```

Node 22.12 or later, pnpm 11. `pnpm e2e` builds first (`--no-build` skips that), starts its own vite and Chrome and takes them down again; `CHROME` points it at a binary it can't find, and `--shots <dir>` saves screenshots. The find bar is the one thing it can't press: Ctrl+F is checked by hand. `prepare` bumps `package.json`, the changelog and the guide's `library-version` together, and each step leaves its push to you.

The docs and demo site lives in [webflow/library-docs](https://github.com/webflow/library-docs), which vendors `dist/` from this checkout (`npm run sync:runway` at that repo's root).

## Where things are

|                         |                                                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `src/index.ts`          | The `@webflow/runway-scroll` entry. Nothing in it touches the DOM at import time.                                         |
| `src/runway.ts`         | `RunwayScroll`, its options and types: a thin wrapper over the core, on the browser's frames.                             |
| `src/core.ts`           | The loop: the runway, the fold, rest, pacing, glides, and drawing the body. Its seams: the clock, the lap, freeze.        |
| `src/engine.ts`         | `@webflow/runway-scroll/engine`: `RunwayEngine`, the core on a host's frames and a host's element, in px.                 |
| `src/loop.ts`           | The arithmetic: `wrap`, `recenterDelta`, `nearestCopyDelta`, `lapsFor`, and `LOOPS`, `RUNWAY_PX` and `LAP_VH`.            |
| `src/probe.ts`          | `@webflow/runway-scroll/probe`.                                                                                           |
| `src/*.test.ts`         | The engine against fakes: a scrolling box, the body, the window, `ResizeObserver` and the frame clock.                    |
| `test/guide.test.ts`    | Holds the guide to the code.                                                                                              |
| `skills/runway-scroll/` | The guide an integrating agent reads, shipped in the package.                                                             |
| `evals/`                | The prompt runs: a plain site, a setup script and a grader that drives the result in headless Chrome (`evals/README.md`). |
| `examples/vanilla`      | Loop Studio, the example `pnpm e2e` drives.                                                                               |
| `scripts/e2e.mjs`       | The engine in a real browser.                                                                                             |
| `scripts/release.mjs`   | Cuts a release.                                                                                                           |

## How it works

The README's "How it works, and why it is shaped this way" is where the reasoning lives: the three coordinates, why every write waits for rest, why the fold is always whole laps and why the runway is a million pixels, and what the shape costs. Read it before changing the engine.

## Conventions

- **Every change starts on a new branch off `main` and is finished as a pull request into `main`.** Nothing is committed to `main` itself. Make the branch before the first edit, from `main` as GitHub has it (fetch first).
- **A doc comment on an exported symbol is for someone using the library, not someone maintaining it.** It states the contract: what it does, its unit and default, what the caller must or mustn't do. Plain prose, no `@param` tags. The build isn't minified, so every doc comment in `src/` ships in `dist/`: in `dist/*.js`, a private member's included, and on exports in the `.d.ts`. A `//` comment stays in `src/`: there are no source maps to carry it. Reasoning a maintainer needs goes in the README's "How it works", pinned by a test, rather than in a doc comment.
- **The README is the reference**, and ships with the package. When behavior changes, change it, the doc comments and `skills/runway-scroll/` together. `test/guide.test.ts` holds the guide to the code: every link, path, export, option and number it names has to exist.
- **A prompt in `skills/runway-scroll/assets/prompts.json` gets its `proven` date only after it has been run** by a fresh agent that has only the published package, and passed. `evals/` is how: `prepare.mjs` lays the projects out, `grade.mjs` grades what the agent leaves. Until then it's `null`, and the README doesn't show it.
- Run `pnpm e2e` after any change to the engine.
- Tabs, single quotes, 100 columns: `pnpm format`.
- `main` stays free of `dist/`. Releases publish to npm.

**Gotchas:**

- A hidden or background tab pauses `requestAnimationFrame`, so nothing loops there. Check in headless Chrome or a visible tab.
- Playwright's `click()` scrolls its target into view first, which nudges the runway, and the engine takes that for the reader scrolling: a glide the click starts stops after a frame. Click by coordinates.
- `scrollY` is the runway's offset, never the page's. Where the loop draws the page, the page's place is `document.body.scrollTop`, which is `tPx`.
