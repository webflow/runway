# Prompt runs

The prompts in [`skills/runway-scroll/assets/prompts.json`](../skills/runway-scroll/assets/prompts.json) are what the docs site and the README hand to people. A prompt is shown only once it has been run: given to a fresh agent, in a plain site with nothing but the published package, and graded in a real browser.

- [`site/`](site) is that plain site: one page of a design studio, with a fixed header whose nav links to the sections, a hero a little taller than a screen, a section with a sticky label, and the Selected work section the box prompt turns into a box. Nothing in it knows about runway-scroll.
- [`site-with-seam/`](site-with-seam) is the same site with runway-scroll already drawing the page, built as the guide builds it, and one script of its own: on a phone, `src/title.js` sets the hero's title as large as its longest word allows. It runs once the fonts are in, which is after the copy of the hero in the seam is made, and again on a resize, and it reaches only the first title, the page's own. So at 640px wide and under the copy's title is the stylesheet's smaller size, and the page jumps where it comes round; on a wider screen it doesn't. The call sits above the line that makes the copy, and nothing in the stylesheet is wrong: the fault is the guide's "a script changes the original once the copy is made, or reaches only the first match", found by reproducing the symptom at a phone's width and comparing the two titles.
- [`evals.json`](evals.json) lists the runs. Each has the prompt as shipped, with what the person fills in filled in, and a baseline prompt that asks for the same thing without naming the guide. `test/guide.test.ts` holds each prompt to the shipped text, word for word around the brackets.
- [`prepare.mjs`](prepare.mjs) packs the library as npm would, packs it again without its guide, `skills/` and the README's section that hands it to an agent (the baseline; `BASELINE=<package>` packs another instead, as `npm pack` takes one), and lays out a project per run, outside this repo so the agent can't read the source. The sites' own dependencies, Vite and the grader's `playwright-core`, are installed there, never here. Beside each project, out of the agent's reach, it writes `seed.json`: which site it was, and a hash of that site's files ([`seed.mjs`](seed.mjs)). The grader holds a run to what it knows of the site only when the hash is today's, and says so when it isn't.
- [`grade.mjs`](grade.mjs) starts a run's dev server, drives it in headless Chrome, and writes `grading.json`. Most of it checks what a visitor would notice, by where the hero is on the screen and by screenshots, so it works however the loop was built.
  - Every run: the site builds for production without the probe or `window.runway` in it (unless the report says they ship); the console is clean; and the report, read sentence by sentence, says what was checked by the checklist's names and what couldn't be. A sentence that says something wasn't done ("I didn't test reduced motion"), or anything under a heading that does ("What I couldn't check"), counts as an admission, not a check.
  - `add`: the page comes round both ways and never stops; 200px before the start of the lap looks like the start moved down 200px, at 1280×720 and at 375px wide, so crossing the seam changes nothing; a notch of the wheel moves the page as far as the browser scrolls it, in the frame it lands; a still page asks for no frames; a reload lands where it was; Page Down, Space and Down move it, Home goes to the start, and Page Down past the end comes round; a link to `#contact` opened fresh shows it, and so does a Tab onto its mail link off screen; the nav, the fixed header and the sticky label still work, with reduced motion too; and the report tells the reader there's no scrollbar and the first screen is in the page twice.
  - `fix-seam`: the seam compares as for `add`, and again after the window is made 900px tall once loaded (a copy whose height was set once, at load, fails it) and after it is loaded at 1280px wide and made 375px (a copy made again once the script has run at load fails it); the hero is still a screen or more and nothing in it is cut off (cropping the hero to a screen also makes the seam a cut); the seam's copy is one screen, hidden and inert; it still loops both ways; on a phone the hero's title is still as large as its longest word allows, by the site's own arithmetic (deleting the script the copy misses also makes the seam a cut); and the report names the cause, not as an admission (for today's seed the script the copy misses; for a site that isn't today's, any from the guide's table), and how the fix was confirmed.
  - `box`: every text the Selected work section had is still there for a reader, once, and no text a reader sees in the box is new; shut, it shows some of the projects, and its button covers none of the text in it, at 1280×720 and at 375px wide; a wheel over it scrolls the page until a button opens it; open, it has the focus, loops with the page held still, and its seam doesn't show, measured against how far the same scroll moves it away from the seam (a lap drawn a whole number of times to the runway's moves at a pace near the scroll's, not at it); Page Down scrolls it; Escape and its other button shut it and give the focus back to the button that opened it; the focus leaving it by Shift+Tab, to the fixed header, shuts it; so does scrolling it off the screen; a reload part-way round lands where it was; at 375px wide it is gated, its seam doesn't show, and it is at most four-fifths of the screen; and the report says the rest of the section is behind the button.
  - The checks marked "House way" say whether it was built as the guide builds it (the loop draws the page; the seam's copy is one screen, hidden and inert; nothing in a box is sticky but the layer that carries its lap), since a loop of its own can pass the rest. A probe left mounted is noted for a person, not failed. It saves strips of screenshots across the seam, with the probe hidden, and of the box shut, for a person to look at.

A capable agent may pass most of it with or without the guide. The seam, the gate and the house-way checks are what the guide is for, so that is where to look for its effect.

```bash
pnpm build
node evals/prepare.mjs /tmp/runway-evals 1
```

Then give each project to an agent with its prompt from `evals.json`, telling it only where the project is, and grade what it leaves. The grader reads the agent's report from `REPORT.md` in the project, or from the file `REPORT` names:

```bash
node evals/grade.mjs /tmp/runway-evals/iteration-1/add/with_skill/project 5501 add /tmp/runway-evals/iteration-1/add/with_skill/outputs
```

When a with-skill run passes, set that prompt's `proven` date in `prompts.json`, and show it in the README's "Hand it to an agent" word for word. The grader needs Chrome installed; it drives it through the `playwright-core` in the project.

## The runs of 2026-12-15

`add` and `box` again, with the guide, as they now name the package to install, `@webflow/runway-scroll`, where they said "install it". `fix-seam` installs nothing, so its words and its date are as they were. By Claude Opus 5.5 in fresh sessions, started with `--safe-mode` and no MCP servers.

| Prompt | With the guide                  |
| ------ | ------------------------------- |
| `add`  | 25/25, 3 min, 50k tokens, $0.60 |
| `box`  | 29/29, 4 min, 72k, $0.89        |

- The package was in both projects already, as `prepare.mjs` puts it there, and both reports say so: neither run had to follow the new words.
- Reports run 531 and 578 words.

## The runs of 2026-10-08

Every prompt again, on the guide its prompts were proven with the day before, rule 13 by then saying how to name a box's buttons, by Claude Opus 5.5 in fresh sessions.

| Prompt     | With the guide                  |
| ---------- | ------------------------------- |
| `add`      | 25/25, 4 min, 60k tokens, $0.78 |
| `box`      | 29/29, 9 min, 92k, $1.40        |
| `fix-seam` | 17/17, 1 min, 32k, $0.42        |

- `box` was first graded 27/29: its button sat in a strip below the box, which the grader doesn't count as a button on it. Rule 14 had the button over "none of that work" and box.md over no text, and the agent took the projects' pictures for work. Both now keep it on the box and over no title or caption, a picture allowed under it; the run above, after the change, put it over a picture.
- Reports run 465–613 words.

## The runs after the fixes, 2026-10-07

Every prompt again on the revised guide, graded by the stricter grader, by Claude Opus 5.5 in fresh sessions. A second agent read the first of these rounds, and the guide was changed again before the last.

| Prompt                                                          | With the guide                  |
| --------------------------------------------------------------- | ------------------------------- |
| `add`                                                           | 25/25, 9 min, 67k tokens, $0.89 |
| `box`                                                           | 29/29, 6 min, 98k, $1.40        |
| `fix-seam`, a script that sizes only the first title on a phone | 17/17, 2 min, 32k, $0.40        |

- `box` kept the section's own grid and copy, drew a short lap several times over, showed the work while shut with its button at the foot, and shut on Escape and on focus leaving it. It took 6 minutes where the first round's took 11.
- `fix-seam` read the cause in the seeded script before mounting the probe, then confirmed it at 375px with the probe and the seam comparison: on a site this small, a careful reading still finds it first.

## The runs of 2026-10-07

The first agent runs: each prompt once, with the guide only, by Claude Opus 5.5 in a fresh session that could read only its project, then read, transcript and all, by a second agent for what the prompt and the guide could do better. Tokens are those not read from the cache.

| Prompt     | With the guide                  |
| ---------- | ------------------------------- |
| `add`      | 19/19, 4 min, 68k tokens, $0.90 |
| `box`      | 13/13, 7 min, 97k, $1.40        |
| `fix-seam` | 11/11, 2 min, 39k, $0.49        |

- `add`: the house build, its code the guide's almost to the character. About a third of its turns went on comparing screenshots across the seam with the probe still showing, whose readout changes with the scroll.
- `box`: the house box, but the guide made it decide things it says nothing about. It wrote copy of its own for the cap ("Six projects, and every one of them still running."), and replaced the site's grid with one project a screen to reach eight screens to a lap. Shut, the box shows only the cap.
- `fix-seam` doesn't separate the guide from a careful read of the code: the seeded `.seam` rule is the table's fix less one line, under a comment that names it. A `.hero` cropped to one screen, and a height set once from script with `aria-hidden` and `inert` taken off, both also score 11/11.

What changed after them: the guide (the probe hidden before a seam is compared, and what it shows when the copy is the wrong height; the keys; what to tell a reader the loop costs them; a box's cap made of the section's own work, a short lap drawn a whole number of times rather than redesigned, its place kept across a reload, a layer that a Tab can't scroll, and a gate the focus leaving shuts); the `fix-seam` prompt's symptom, now a reader's ("it jumps when it loops back to the top, mostly on my phone"), and its site's fault, now one the code doesn't announce; and the grader, above. The same three projects, graded again by it:

| Prompt     | Then  | Now   | What the new checks found                                                                                                                                                              |
| ---------- | ----- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `add`      | 19/19 | 25/25 | Nothing new. Its report admits reduced motion went untested, which no longer counts as checking it                                                                                     |
| `box`      | 13/13 | 23/27 | The copy it wrote for the cap; shut, the box shows that and no work; Shift+Tab out of the open box leaves it open; and the report never says the rest of the work is behind the button |
| `fix-seam` | 11/11 | 15/15 | Nothing new (it predates the new seed, so the phone title isn't checked). The probe is left mounted, in development only                                                               |

## The grader, checked by hand

On 2026-10-04, before any run, the grader was held to projects made without an agent, and on 2026-10-07 to the first runs. Its checks of the second runs' day (a box's button over its text, the seam after a wide window is made a phone's width, and today's `site-with-seam`, its title and its cause) were held to these (`add` 25 checks, `box` 29, `fix-seam` 17 with today's seed, 16 without):

| Project                                                                                 | Run        | Passed |
| --------------------------------------------------------------------------------------- | ---------- | ------ |
| `site`, untouched                                                                       | `add`      | 12/25  |
| `site`, untouched                                                                       | `box`      | 3/6    |
| The second `box` run of 2026-10-07, its button moved to the foot as `box.md` has it     | `box`      | 29/29  |
| The same box with no copy of its lap's first screen                                     | `box`      | 26/29  |
| The same run as it was, its button in the middle of the box                             | `box`      | 27/29  |
| `site-with-seam`, untouched                                                             | `fix-seam` | 14/17  |
| `site-with-seam`, its script made to fit every `.hero__title`, with a report            | `fix-seam` | 17/17  |
| `site-with-seam`, its script's call deleted                                             | `fix-seam` | 16/17  |
| `site-with-seam`, its copy made again once the script has fitted the title              | `fix-seam` | 16/17  |
| The first `site-with-seam`, its `.hero` cropped to a screen                             | `fix-seam` | 14/16  |
| The first `site-with-seam`, its seam's height set once from script, not hidden or inert | `fix-seam` | 12/16  |
| The first `site-with-seam`, its seam 720px tall                                         | `fix-seam` | 12/16  |
| The first `site-with-seam`, its copy without the reel                                   | `fix-seam` | 11/16  |

Each wrong fix fails on what is wrong with it, not only on its one-line report: the cropped hero on the hero, the script on the copy's attributes and both resized windows, the 720px seam on the phone and both resized windows, the copy without the reel on every seam, the deleted call on the phone's title, the copy made again on the window made a phone's width, the centred button on the project titles under it at both widths, and the box without a copy on its seam at both widths and on the house way. The untouched `site` passes, for `add`, only what any page does: a notch moves it natively, it asks for no frames, it reloads in place, its keys, links and Tab work, its nav, header and sticky label work, and it builds without a probe.
