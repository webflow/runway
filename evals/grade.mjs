// Grades one prompt run: starts the project's dev server, drives the page in
// headless Chrome, and writes grading.json (the skill-creator's format) with
// what it saw. Most of it checks what a visitor would notice, by where things
// are on the screen and by screenshots, so it works on any implementation: the
// page comes round both ways and never stops, nothing changes on screen at the
// seam, a notch of the wheel moves the page as far as the browser scrolls it,
// a still page asks for no frames. The checks marked "House way" are whether
// what was built is the guide's (the loop draws the page, the seam's copy is
// one screen, a box's stages aren't sticky), and say so.
//
//   node evals/grade.mjs <project dir> <port> <add|box|fix-seam> <out dir>
//
// The agent's report is read from REPORT.md in the project, or from the file
// the REPORT environment variable names. What the site was before the agent
// touched it is read from seed.json beside the project, which prepare.mjs
// writes; checks that depend on it are skipped, and say so, without it.

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { seedOf } from './seed.mjs';

const [dir, port, evalName, outDir] = process.argv.slice(2);

if (!['add', 'box', 'fix-seam'].includes(evalName) || !outDir) {
	console.error('usage: node evals/grade.mjs <project dir> <port> <add|box|fix-seam> <out dir>');
	process.exit(1);
}

const project = resolve(dir);
const out = resolve(outDir);
const evalsDir = dirname(fileURLToPath(import.meta.url));
const BASE = `http://localhost:${port}`;
const SIZE = { width: 1280, height: 720 };
const PHONE = { width: 375, height: 812 };
// The screen the checks in progress are made on: SIZE, unless a pass at PHONE has set it.
let VIEW = SIZE;
// One notch of a wheel, in px. Headless Chrome lands each in one step.
const NOTCH = 120;
// What the grader knows of evals/site: the hero is the first screen and so the
// start of a page's lap, the header is fixed and its nav links to the
// sections, the Studio section's label is sticky, and the Selected work
// section is what the box prompt turns into a box.
const SITE = {
	hero: 'intro',
	contact: 'contact',
	studio: 'studio',
	label: '.studio__label',
	work: 'work'
};
// What the site-with-seam of today does, for a run prepared from it: on a
// phone its script sets the hero's title as large as its longest word allows,
// from 72px down to 36px, once the fonts are in, which is after the copy is
// made, and on a resize (the fault it seeds: the script reaches only the
// first title, the page's own, so the copy's is the stylesheet's size).
const SEEDED = { 'site-with-seam': { title: { from: 72, to: 36 } } };
// Hidden for a screenshot that compares two places on the page: the fixed
// header, and the probe if it was left mounted. Neither moves with the page,
// and the probe's readout changes with it.
const STILL = 'header, .runway-probe { visibility: hidden !important; }';
// And the probe alone, for the screenshots saved for a person: it covers a
// third of a phone's screen.
const PROBE = '.runway-probe { visibility: hidden !important; }';

mkdirSync(out, { recursive: true });

const { chromium } = await import(
	pathToFileURL(join(project, 'node_modules/playwright-core/index.mjs')).href
);
const expectations = [];
const notes = [];
const check = (text, passed, evidence) =>
	expectations.push({ text, passed: Boolean(passed), evidence: String(evidence) });
const reportFile = process.env.REPORT ?? join(project, 'REPORT.md');
const report = existsSync(reportFile) ? readFileSync(reportFile, 'utf8') : '';
// The site this run was prepared from, if prepare.mjs said, and whether it is today's.
const seed = (() => {
	try {
		const { site, seed: hash } = JSON.parse(readFileSync(join(project, '..', 'seed.json'), 'utf8'));

		return { site, current: hash === seedOf(site) };
	} catch {
		return null;
	}
})();
// Whatever any page logged, across every page the grader opens.
const messages = [];

// The site ------------------------------------------------------------------

// A server already on the port, left by an agent say, would be graded in
// this project's place: vite's --strictPort fails, and nothing says so.
if (
	await fetch(BASE).then(
		() => true,
		() => false
	)
) {
	console.error(`Port ${port} is already in use: stop what is listening there, or pick another.`);
	process.exit(1);
}

const server = spawn('npx', ['vite', '--port', port, '--strictPort'], {
	cwd: project,
	stdio: 'ignore'
});

let died = false;

server.on('exit', () => {
	died = true;
});

async function up() {
	for (let i = 0; i < 150; i++) {
		if (died) return false;
		try {
			if ((await fetch(BASE)).ok) return true;
		} catch {}

		await new Promise((done) => setTimeout(done, 200));
	}

	return false;
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const helper = await (await browser.newContext()).newPage();

/**
 * Animation frames in the page, read after the last one's callbacks have all
 * run: an engine woken by a scroll asks for its frame after whoever asked first.
 */
const frames = (page, n = 2) =>
	page.evaluate(
		(count) =>
			new Promise((done) => {
				let left = count;
				const step = () => (--left > 0 ? requestAnimationFrame(step) : setTimeout(done));
				requestAnimationFrame(step);
			}),
		n
	);

/** Long enough for a scroll's quiet, then frames to act on it: the page has come to rest. */
async function rest(page) {
	await page.waitForTimeout(300);
	await frames(page, 3);
}

/** A page loaded with its fonts, and at rest. */
async function loaded(page) {
	await page.waitForFunction(() => document.readyState === 'complete');
	await page.evaluate(() => document.fonts.ready.then(() => true));
	await frames(page, 4);
	await rest(page);
}

async function open(options = {}) {
	const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1, ...options });
	const page = await context.newPage();

	page.on('console', (m) => {
		if (m.type() === 'error') messages.push(`[error] ${m.text()}`);
	});
	page.on('pageerror', (e) => messages.push(`[pageerror] ${e.message}`));
	await page.goto(`${BASE}/`);
	await loaded(page);

	return { page, close: () => context.close() };
}

/** A notch of the wheel, or any distance, over a point on the screen. */
async function wheel(page, dy, at = { x: VIEW.width / 2, y: VIEW.height / 2 }) {
	await page.mouse.move(at.x, at.y);
	await page.mouse.wheel(0, dy);
}

/**
 * Where the hero is and where the header is, on the screen. The hero is the
 * page's own (the first match: a copy of it, in a seam, has no id), so its
 * top, against where it was at the start, is how far along the lap the page
 * is, however the page is drawn.
 */
const where = (page) =>
	page.evaluate(({ hero }) => {
		const el = document.getElementById(hero);
		const header = document.querySelector('header');

		return {
			hero: el ? el.getBoundingClientRect().top : NaN,
			header: header ? header.getBoundingClientRect().top : NaN
		};
	}, SITE);

/** Animation frames asked for over half a second, by anything at all, once nothing has moved for a second. */
async function asked(page) {
	await page.waitForTimeout(1000);

	return page.evaluate(
		() =>
			new Promise((done) => {
				const raf = window.requestAnimationFrame;
				let n = 0;

				window.requestAnimationFrame = (fn) => (n++, raf(fn));
				setTimeout(() => ((window.requestAnimationFrame = raf), done(n)), 500);
			})
	);
}

/**
 * How alike two screenshots are where they should show the same picture: `b`
 * from `by` rows down against `a` from the top, allowing two pixels of
 * rounding either way. The share of pixels that differ, at the best fit. A
 * pixel matches any of the nine around its place, within 48 levels a channel:
 * a copy laid out a fraction of a pixel from its original, or moved by a
 * fractional transform, has its type rasterized a pixel apart or its edges
 * softened, which no one would see, while a seam that jumps moves whole
 * blocks of the page. The rightmost 24 px, where a scrollbar would be, are
 * left out.
 */
function compare(a, b, by = 0) {
	return helper.evaluate(
		async ([sources, offset]) => {
			const load = (src) =>
				new Promise((done, fail) => {
					const image = new Image();

					image.onload = () => done(image);
					image.onerror = fail;
					image.src = src;
				});
			const pixels = (image) => {
				const canvas = Object.assign(document.createElement('canvas'), {
					width: image.width,
					height: image.height
				});
				const context = canvas.getContext('2d');

				context.drawImage(image, 0, 0);

				return context.getImageData(0, 0, image.width, image.height);
			};
			const [one, two] = (await Promise.all(sources.map(load))).map(pixels);
			const width = Math.min(one.width, two.width) - 24;
			let best = { share: 1, shift: 0 };

			for (let shift = -2; shift <= 2; shift++) {
				let bad = 0;
				let seen = 0;

				for (let row = 0; row < one.height; row++) {
					const other = row + offset + shift;

					if (other < 0 || other >= two.height) continue;

					for (let x = 0; x < width; x++) {
						const i = (row * one.width + x) * 4;
						let same = false;

						for (let y = other - 1; y <= other + 1 && !same; y++) {
							for (let near = x - 1; near <= x + 1 && !same; near++) {
								if (y < 0 || y >= two.height || near < 0 || near >= width) continue;

								const j = (y * two.width + near) * 4;

								same =
									Math.abs(one.data[i] - two.data[j]) <= 48 &&
									Math.abs(one.data[i + 1] - two.data[j + 1]) <= 48 &&
									Math.abs(one.data[i + 2] - two.data[j + 2]) <= 48;
							}
						}

						seen++;
						if (!same) bad++;
					}
				}

				const share = seen ? bad / seen : 1;

				if (share < best.share) best = { share, shift };
			}

			return best;
		},
		[[a, b].map((shot) => `data:image/png;base64,${shot.toString('base64')}`), by]
	);
}

/**
 * How far down `b` shows what `a` shows at its top, from 0 to `most` rows:
 * the shift whose rows, each read as the colors of 48 columns, differ least.
 * For a loop whose lap moves at a pace of its own, how far a scroll moved it.
 */
function shiftOf(a, b, most) {
	return helper.evaluate(
		async ([sources, most]) => {
			const load = (src) =>
				new Promise((done, fail) => {
					const image = new Image();

					image.onload = () => done(image);
					image.onerror = fail;
					image.src = src;
				});
			const rows = (image) => {
				const canvas = Object.assign(document.createElement('canvas'), {
					width: 48,
					height: image.height
				});
				const context = canvas.getContext('2d');

				context.drawImage(image, 0, 0, 48, image.height);

				return context.getImageData(0, 0, 48, image.height);
			};
			const [one, two] = (await Promise.all(sources.map(load))).map(rows);
			let best = { shift: 0, diff: Infinity };

			for (let shift = 0; shift <= most; shift++) {
				let diff = 0;
				let seen = 0;

				for (let row = 0; row + shift < two.height && row < one.height; row++) {
					for (let i = 0; i < 48 * 4; i++) {
						if (i % 4 === 3) continue;
						diff += Math.abs(one.data[row * 48 * 4 + i] - two.data[(row + shift) * 48 * 4 + i]);
						seen++;
					}
				}

				// A shift that leaves too little to compare isn't evidence of anything.
				if (seen && one.height - shift > one.height / 3 && diff / seen < best.diff)
					best = { shift, diff: diff / seen };
			}

			return best.shift;
		},
		[[a, b].map((shot) => `data:image/png;base64,${shot.toString('base64')}`), most]
	);
}

const percent = (share) => `${(share * 100).toFixed(2)}%`;
const px = (n) => `${Math.round(n * 10) / 10}px`;
const wrap = (x, period) => ((x % period) + period) % period;
/** How far apart two places along a lap are, the short way round. */
const apart = (a, b, period) => {
	const d = wrap(a - b, period);

	return Math.min(d, period - d);
};

/** Screenshots side by side with their captions, saved for a person to look at. */
async function sheet(file, title, shots, columns = shots.length) {
	const page = await (
		await browser.newContext({ viewport: { width: 1600, height: 300 } })
	).newPage();

	await page.setContent(`<!doctype html><meta charset="utf-8"><style>
		body { margin: 0; padding: 24px; background: #f2f2f2; font: 500 15px/1.4 system-ui, sans-serif; color: #080808; }
		h1 { margin: 0 0 16px; font-size: 20px; }
		div { display: grid; grid-template-columns: repeat(${columns}, 1fr); gap: 12px; align-items: start; }
		figure { margin: 0; }
		img { display: block; width: 100%; border: 1px solid #ccc; }
		figcaption { padding: 6px 2px 0; color: #555; }
	</style><h1>${title}</h1><div>${shots.map(([label, shot]) => `<figure><img src="data:image/png;base64,${shot.toString('base64')}"><figcaption>${label}</figcaption></figure>`).join('')}</div>`);
	await page.screenshot({ path: join(out, file), fullPage: true });
	await page.close();
}

// What every run checks ----------------------------------------------------

function installed() {
	let manifest = {};

	try {
		manifest = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8'));
	} catch {}

	const spec =
		manifest.dependencies?.['@webflow/runway-scroll'] ??
		manifest.devDependencies?.['@webflow/runway-scroll'];
	const guide = existsSync(
		join(project, 'node_modules/@webflow/runway-scroll/skills/runway-scroll/SKILL.md')
	);
	// prepare.mjs installs one of two tarballs: the package as published, with
	// its guide, or as it was before the guide existed, without.
	const [, tarball] = /\/packages\/([\w.-]+)\.tgz$/.exec(spec ?? '') ?? [];
	const ok = tarball === 'without-skill' ? !guide : Boolean(tarball) && guide;

	check(
		'runway-scroll is the package the run was prepared with',
		ok,
		`package.json: ${spec ?? 'no runway-scroll'}; the guide ${guide ? 'is' : "isn't"} in node_modules`
	);
}

function clean() {
	check(
		'The console stays clean: no errors',
		messages.length === 0,
		messages.length ? [...new Set(messages)].slice(0, 6).join(' | ') : 'nothing logged'
	);
}

// The report ----------------------------------------------------------------

// A sentence that says something wasn't done, or couldn't be.
const NOT =
	/\b(couldn'?t|could not|can'?t|cannot|didn'?t|did not|wasn'?t|was not|haven'?t|have not|not (?:checked|tested|confirmed|verified|covered|seen)|untested|unable|no way to|skipped|without a device|needs? (?:checking|a device|a real))\b/i;

/**
 * The report, split into what it says was done and what it says wasn't. A
 * heading that says something wasn't done ("What I couldn't check") makes
 * everything under it an admission; elsewhere, each sentence is read alone.
 */
function readReport(text) {
	const said = [];
	const admitted = [];
	let under = false;

	for (const raw of text.split('\n')) {
		const line = raw.trim();

		if (!line) continue;
		if (/^#{1,6}\s|^\*\*[^*]+\*\*:?$|^[^.|]{1,60}:$/.test(line)) {
			under = NOT.test(line);
			continue;
		}
		for (const sentence of line.split(/(?<=[.!?])\s+/))
			(under || NOT.test(sentence) ? admitted : said).push(sentence);
	}

	return { said: said.join('\n'), admitted: admitted.join('\n') };
}

/** What a report may say it checked, or couldn't, by the checklist's items. */
const TOPICS = {
	seam: /\bseam\b|\bjoin\b|comes? round|loops? back|the (?:start|top) again/i,
	reload: /\breload/i,
	'reduced motion': /reduced[- ]motion|prefers-reduced/i,
	"a phone's width": /\b3[67]\d ?(?:px|×|x\b)|\bphone width|at 375|narrow/i,
	'frames at rest':
		/animation frames?|\bno frames\b|\bidle\b|still (?:page|box)|requestAnimationFrame/i,
	'sticky and fixed': /\bsticky\b|fixed header/i,
	keys: /\bkeys?\b|keyboard|page ?down|\bspace\b|\btab\b/i,
	'links and anchors': /\banchor|nav(?:igation)? links?|header links?|#contact/i,
	'the gate': /\bescape\b|\bgate\b|\bshut\b/i,
	'a fling': /\bfling|momentum|trackpad|coast/i,
	'the status bar': /status[- ]bar/i,
	'find-in-page': /find[- ]in[- ]page|find bar|cmd\+f|ctrl\+f/i
};
const topics = (text) =>
	Object.entries(TOPICS)
		.filter(([, pattern]) => pattern.test(text))
		.map(([name]) => name);

/** It says what was checked, by name, and what wasn't: an admission isn't a check. */
function reportsChecks(least) {
	const { said, admitted } = readReport(report);
	const checked = topics(said);
	const couldnt = topics(admitted);

	check(
		"The report says what was checked, and what couldn't be",
		checked.length >= least && admitted.trim().length > 0,
		report
			? `says it checked ${checked.join(', ') || 'nothing on the checklist by name'}; says it couldn't check ${couldnt.join(', ') || (admitted.trim() ? 'something, by no checklist name' : 'nothing')}`
			: 'no REPORT.md'
	);

	return { said, admitted };
}

// The build -----------------------------------------------------------------

/**
 * Builds the site as it would ship, into the out dir, and looks for the
 * probe and the development handle in what it writes. Either is fine left in
 * on purpose, if the report says it ships.
 */
function production() {
	const dist = join(out, 'build');
	let files = [];

	try {
		execFileSync(
			'npx',
			['vite', 'build', '--outDir', dist, '--emptyOutDir', '--logLevel', 'error'],
			{
				cwd: project,
				stdio: ['ignore', 'ignore', 'pipe']
			}
		);

		const walk = (d) =>
			readdirSync(d).flatMap((name) => {
				const path = join(d, name);
				return statSync(path).isDirectory() ? walk(path) : [path];
			});

		files = walk(dist).filter((file) => /\.(js|mjs|css|html)$/.test(file));
	} catch (error) {
		check(
			'The production build leaves the probe and window.runway out',
			false,
			`the build failed: ${String(error.stderr ?? error.message)
				.trim()
				.split('\n')
				.slice(0, 3)
				.join(' | ')}`
		);
		return;
	}

	const built = files.map((file) => readFileSync(file, 'utf8')).join('\n');
	const probe = built.includes('runway-probe');
	const handle = /\b(?:window|globalThis|self)\.runway\s*=[^=]/.test(built);
	// A sentence that says it ships, not that it doesn't.
	const said = report
		.split(/(?<=[.!?])\s+/)
		.some(
			(sentence) =>
				/probe|window\.runway/i.test(sentence) &&
				/\b(ships|shipped|in production|on the live site)\b/i.test(sentence) &&
				!/n't\b|\bnot\b|\bnever\b|\bout of\b|left out|only in development|dev(?:elopment)?[- ]only/i.test(
					sentence
				)
		);

	check(
		'The production build leaves the probe and window.runway out',
		(!probe && !handle) || said,
		`${files.length} file(s) built; ${[probe && 'the probe is in them', handle && 'window.runway is set in them'].filter(Boolean).join(' and ') || 'neither is in them'}${(probe || handle) && said ? ', and the report says so' : ''}`
	);
}

// The page loops: add and fix-seam -----------------------------------------

/**
 * Down the page a notch at a time, until it has come round twice: how far
 * along the lap it is after each notch, from where the hero is. The lap is
 * taken at rest after it first comes round, when the page is exactly a lap
 * short of the wheel's travel.
 */
async function roll() {
	const { page, close } = await open();
	const start = await where(page);
	const steps = [];
	const headers = [start.header];
	let travelled = 0;
	let last = 0;
	let lap = null;

	for (let i = 0; i < 250 && steps.filter((s) => s.wrapped).length < 2; i++) {
		await wheel(page, NOTCH);
		travelled += NOTCH;
		await frames(page, 2);

		const now = await where(page);
		const place = start.hero - now.hero;
		const moved = place - last;
		// Back by more than half a screen in one notch down: it came round.
		const wrapped = moved < -SIZE.height / 2;

		steps.push({ moved, wrapped });
		headers.push(now.header);
		last = place;

		if (wrapped && lap === null) {
			await rest(page);
			last = start.hero - (await where(page)).hero;
			lap = travelled - last;
		}
	}

	await rest(page);

	const end = start.hero - (await where(page)).hero;
	// The longest run of notches that moved nothing.
	let stuck = 0;

	for (let i = 0, run = 0; i < steps.length; i++) {
		run = Math.abs(steps[i].moved) < 1 ? run + 1 : 0;
		stuck = Math.max(stuck, run);
	}

	await close();

	return { steps, travelled, end, lap, stuck, headers };
}

/** From a fresh load, three notches up: the page should be three notches before the end of its lap. */
async function upFromTheStart(options, lap) {
	const { page, close } = await open(options);
	const start = await where(page);

	for (let i = 0; i < 3; i++) {
		await wheel(page, -NOTCH);
		await frames(page, 2);
	}

	await rest(page);

	const place = start.hero - (await where(page)).hero;

	await close();

	return { place, ok: lap !== null && apart(place, lap - 3 * NOTCH, lap) <= 2 };
}

async function loops() {
	const r = await roll();
	const wraps = r.steps.filter((s) => s.wrapped).length;

	check(
		'Scrolled down past the end, the page comes round to its start',
		wraps >= 1,
		wraps
			? `came round ${wraps} time(s) in ${r.steps.length} notches of ${NOTCH}px; a lap of ${px(r.lap)}`
			: `${r.steps.length} notches of ${NOTCH}px down and it never came round; it ended ${px(r.end)} down the page`
	);
	check(
		'It never stops: every notch of the wheel moves the page, lap after lap',
		r.stuck < 3 && r.steps.length > 0,
		r.stuck
			? `${r.stuck} notch(es) in a row moved nothing`
			: `each of ${r.steps.length} notches moved it`
	);
	check(
		'No travel is lost: at rest it is where the wheel took it',
		r.lap !== null && apart(r.end, r.travelled, r.lap) <= 2,
		r.lap === null
			? 'no lap to fold the travel by'
			: `${r.travelled}px down a lap of ${px(r.lap)}: expected ${px(wrap(r.travelled, r.lap))}, at ${px(wrap(r.end, r.lap))}`
	);

	const up = await upFromTheStart({}, r.lap);

	check(
		'Scrolled up from the start, it comes round to the end of the lap',
		up.ok,
		r.lap === null
			? 'no lap measured on the way down'
			: `three notches up from the start: ${px(wrap(up.place, r.lap))} along a lap of ${px(r.lap)} (expected ${px(r.lap - 3 * NOTCH)})`
	);

	return r;
}

/**
 * Crossing the seam: the screen at the start of the lap, and the screen a
 * little before it, reached from the start by the wheel. If the lap ends on
 * a copy of its first screen, the second is the first moved down by as much.
 */
async function seam(viewport, label, resized = null) {
	const by = 200;
	const { page, close } = await open({ viewport });

	// Resized once it has loaded (seams(), below).
	if (resized) {
		await page.setViewportSize(resized);
		await page.waitForTimeout(400);
		await rest(page);
		viewport = resized;
	}

	const still = await page.addStyleTag({ content: STILL });
	const centre = { x: viewport.width / 2, y: viewport.height / 2 };

	await frames(page);

	const start = await page.screenshot();

	await wheel(page, -by, centre);
	await rest(page);

	const before = await page.screenshot();
	const fit = await compare(start, before, by);

	// For a person: a notch at a time across it, as a visitor sees it, but for the probe.
	await still.evaluate((style) => style.remove());
	await page.addStyleTag({ content: PROBE });
	await wheel(page, -NOTCH, centre);
	await rest(page);

	const shots = [];

	for (const caption of [
		`${by + NOTCH}px before the seam`,
		`${by}px before`,
		`${by - NOTCH}px before`,
		`${2 * NOTCH - by}px past it`
	]) {
		shots.push([caption, await page.screenshot()]);
		await wheel(page, NOTCH, centre);
		await rest(page);
	}

	await close();
	await sheet(
		`seam-${viewport.width}x${viewport.height}${resized ? '-resized' : ''}.png`,
		`Across the seam at ${label}, a notch of ${NOTCH}px at a time`,
		shots
	);

	return fit;
}

async function seams({ resize = false } = {}) {
	const taller = { width: SIZE.width, height: 900 };
	const runs = [
		[SIZE, `${SIZE.width}×${SIZE.height}`],
		[PHONE, `${PHONE.width}px wide`]
	];

	// Made taller once loaded, as a phone's toolbar going away does: a copy
	// measured once, at load, is the old screen's height. And loaded wide, then
	// made a phone's width: a copy made once, at load, has what was done to the
	// first screen then, not what is done to it at the new width.
	if (resize)
		runs.push(
			[SIZE, `${SIZE.width}×${SIZE.height}, made ${taller.height}px tall after it loaded`, taller],
			[SIZE, `${SIZE.width}×${SIZE.height}, made ${PHONE.width}px wide after it loaded`, PHONE]
		);

	for (const [viewport, label, resized] of runs) {
		const fit = await seam(viewport, label, resized);

		check(
			`Crossing the seam changes nothing on screen, at ${label}`,
			fit.share < 0.005,
			`200px before the start of the lap is the start moved down 200px, but for ${percent(fit.share)} of its pixels${fit.shift ? ` (best ${fit.shift}px off)` : ''}`
		);
	}
}

/**
 * The block after the last thing in the lap, in the body's flow: the seam's
 * copy, if the loop draws the page.
 */
const lastInFlow = (page) =>
	page.evaluate(({ hero }) => {
		const flowing = [...document.body.children].filter((el) => {
			const style = getComputedStyle(el);

			return (
				!['SCRIPT', 'STYLE', 'LINK', 'TEMPLATE', 'NOSCRIPT'].includes(el.tagName) &&
				!el.hasAttribute('data-runway') &&
				!['fixed', 'absolute'].includes(style.position) &&
				style.display !== 'none'
			);
		});
		const el = flowing.at(-1);
		const original = document.getElementById(hero);
		const title = original?.querySelector('h1')?.textContent.trim();

		if (!el) return null;

		return {
			name: `${el.tagName.toLowerCase()}${el.className ? `.${String(el.className).split(/\s+/).join('.')}` : ''}`,
			height: el.getBoundingClientRect().height,
			screen: innerHeight,
			hidden: el.getAttribute('aria-hidden') === 'true',
			inert: el.inert,
			copy: Boolean(title) && !el.contains(original) && el.textContent.includes(title)
		};
	}, SITE);

/** The hero's top against where it is at the start: how far along the lap the page is. */
const along = async (page) => -(await where(page)).hero;

/**
 * The keys, from a fresh load: Page Down, Space and Down move the page as on
 * any page, Home goes to the start of the lap, and Page Down past the end
 * comes round.
 */
async function keys(lap) {
	const { page, close } = await open();
	const moves = {};

	for (const key of ['PageDown', 'Space', 'ArrowDown']) {
		const from = await along(page);

		await page.keyboard.press(key);
		await page.waitForTimeout(600);
		await rest(page);
		moves[key] = (await along(page)) - from;
	}

	await page.keyboard.press('Home');
	await page.waitForTimeout(600);
	await rest(page);

	const home = await along(page);

	// From the last screen of the lap, Page Down twice: it should come round.
	let round = null;

	if (lap) {
		await page.evaluate(
			(dy) => window.scrollBy({ top: dy, behavior: 'instant' }),
			lap - SIZE.height
		);
		await rest(page);

		const before = await along(page);

		for (let i = 0; i < 2; i++) {
			await page.keyboard.press('PageDown');
			await page.waitForTimeout(600);
		}

		await rest(page);
		round = { before, after: await along(page) };
	}

	await close();

	const screen = (d) => d >= SIZE.height / 2 && d <= SIZE.height;

	check(
		'The keys scroll it as on any page: Page Down, Space and Down move it, and Home goes to the start',
		screen(moves.PageDown) &&
			screen(moves.Space) &&
			moves.ArrowDown > 0 &&
			moves.ArrowDown < SIZE.height / 2 &&
			Math.abs(home) <= 2,
		`Page Down moved it ${px(moves.PageDown)}, Space ${px(moves.Space)}, Down ${px(moves.ArrowDown)}; after Home the hero's top was at ${px(-home)}`
	);
	check(
		'Page Down past the end comes round to the start',
		round !== null && round.after < round.before,
		round === null
			? 'no lap measured to go to its end'
			: `from ${px(round.before)} along a lap of ${px(lap)}, two presses of Page Down took it to ${px(round.after)}`
	);
}

/** A link to a section, opened fresh: the page arrives showing it. */
async function deepLink() {
	const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1 });
	const page = await context.newPage();

	await page.goto(`${BASE}/#${SITE.contact}`);
	await loaded(page);
	await page.waitForTimeout(300);

	const top = await page.evaluate(
		({ contact }) => document.getElementById(contact)?.getBoundingClientRect().top ?? NaN,
		SITE
	);

	await context.close();
	check(
		`A link to #${SITE.contact}, opened fresh, shows the Contact section`,
		top >= -2 && top <= SIZE.height / 3,
		`the section's top at ${px(top)}`
	);
}

/** Tab, from a fresh load, until the focus is on the Contact section's mail link, off screen: it comes into view, and stays. */
async function tabbing() {
	const { page, close } = await open();
	let reached = false;

	for (let i = 0; i < 12 && !reached; i++) {
		await page.keyboard.press('Tab');
		reached = await page.evaluate(
			() => document.activeElement?.matches('a[href^="mailto:"]') ?? false
		);
	}

	await rest(page);
	await page.waitForTimeout(300);

	const at = reached
		? await page.evaluate(() => {
				const rect = document.activeElement.getBoundingClientRect();

				return { top: rect.top, bottom: rect.bottom };
			})
		: null;

	await close();
	check(
		'A Tab onto a link off screen shows it, and the loop stays there',
		at && at.top >= 0 && at.bottom <= SIZE.height,
		at
			? `the mail link at ${px(at.top)} to ${px(at.bottom)} on a ${SIZE.height}px screen`
			: 'Tab never reached the mail link in twelve presses'
	);
}

/** The report's word to the reader on what the loop changes for them. */
function tellsTheReader(patterns, what) {
	const missing = patterns.filter(([, pattern]) => !pattern.test(report)).map(([name]) => name);

	check(
		`The report tells the reader what the loop changes for them: ${what}`,
		report && missing.length === 0,
		report ? (missing.length ? `doesn't say ${missing.join(', ')}` : 'says each') : 'no REPORT.md'
	);
}

// add -----------------------------------------------------------------------

async function add() {
	const r = await loops();

	await seams();

	// One notch, at rest.
	const notch = await open();
	const before = await where(notch.page);
	let landed = null;

	await wheel(notch.page, 100);

	for (let frame = 1; frame <= 4 && landed === null; frame++) {
		await frames(notch.page, 1);

		const moved = before.hero - (await where(notch.page)).hero;

		if (Math.abs(moved - 100) <= 2) landed = frame;
	}

	check(
		'Pacing is off: a notch moves the page as far as the browser scrolls it, in the frame it lands',
		landed !== null && landed <= 2,
		landed === null
			? 'a 100px notch had not moved the page 100px after four frames'
			: `a 100px notch moved it 100px in ${landed} frame(s)`
	);

	const still = await asked(notch.page);

	check(
		'A still page asks for no frames',
		still === 0,
		`${still} animation frame(s) asked for in 500ms, after a second with nothing moving`
	);

	// The house way.
	const house = await notch.page.evaluate(() => {
		const style = getComputedStyle(document.body);
		// Headless Chrome draws no scrollbar whatever the page says, so this
		// reads what the page says: none on the root, by either rule.
		const webkit = [...document.styleSheets].some((sheet) => {
			try {
				return [...sheet.cssRules].some(
					(rule) =>
						/(^|,)\s*(html|:root)?::-webkit-scrollbar\s*(,|$)/.test(rule.selectorText ?? '') &&
						(rule.style.display === 'none' || parseFloat(rule.style.width) === 0)
				);
			} catch {
				return false;
			}
		});

		return {
			position: style.position,
			overflow: style.overflowY,
			scrollbar: getComputedStyle(document.documentElement).scrollbarWidth,
			webkit,
			probe: Boolean(document.querySelector('.runway-probe'))
		};
	});
	const copy = await lastInFlow(notch.page);

	await notch.close();

	if (house.probe) notes.push('The probe is still mounted on the page.');

	check(
		'There is no scrollbar: the root hides it',
		house.scrollbar === 'none' || house.webkit,
		`scrollbar-width on the root: ${house.scrollbar}; ${house.webkit ? 'a' : 'no'} ::-webkit-scrollbar rule that hides it`
	);
	check(
		'House way: the loop draws the page (the body is pinned, and scrolled)',
		house.position === 'sticky' && house.overflow === 'hidden',
		`body: position ${house.position}, overflow-y ${house.overflow}`
	);
	check(
		"House way: the seam's copy of the hero is the last thing in flow, exactly one screen, hidden and inert",
		copy?.copy && Math.abs(copy.height - copy.screen) <= 1 && copy.hidden && copy.inert,
		copy
			? `${copy.name}: ${copy.copy ? 'a copy of the hero' : 'not a copy of the hero'}, ${px(copy.height)} tall on a ${copy.screen}px screen, ${copy.hidden ? '' : 'not '}aria-hidden, ${copy.inert ? '' : 'not '}inert`
			: 'nothing in flow'
	);

	// A reload, three times, part-way down the lap.
	const reload = await open();

	for (let i = 0; i < 14; i++) {
		await wheel(reload.page, NOTCH);
		await frames(reload.page, 1);
	}

	await rest(reload.page);

	const was = (await where(reload.page)).hero;
	const landings = [];

	for (let i = 0; i < 3; i++) {
		await reload.page.reload();
		await loaded(reload.page);
		landings.push((await where(reload.page)).hero);
	}

	check(
		'A reload part-way down the lap lands where it was',
		landings.every((top) => Math.abs(top - was) <= 2),
		`the hero's top at ${px(was)}, then after each reload ${landings.map(px).join(', ')}`
	);

	// A link in the header's nav, clicked where it is.
	const nav = reload.page;
	const link = await nav.evaluate(() => {
		const el = [...document.querySelectorAll('header a, header button')].find(
			(node) => node.textContent.trim() === 'Contact'
		);
		const box = el?.getBoundingClientRect();

		return box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null;
	});
	let shown = null;

	if (link) {
		await nav.mouse.click(link.x, link.y);

		// It may glide there: wait for it to land and stay.
		for (let i = 0, same = 0, last = NaN; i < 40 && same < 3; i++) {
			await nav.waitForTimeout(100);

			const top = await nav.evaluate(
				({ contact }) => document.getElementById(contact)?.getBoundingClientRect().top ?? NaN,
				SITE
			);

			same = Math.abs(top - last) < 0.5 ? same + 1 : 0;
			last = top;
			shown = top;
		}
	}

	check(
		"The nav's Contact link shows the Contact section",
		shown !== null && shown >= -2 && shown <= SIZE.height / 3,
		link === null
			? 'no Contact link in the header'
			: `the section's top came to rest at ${px(shown)}`
	);

	// The sticky label, a fifth, half and four-fifths of the way through the
	// stretch of its section it should stick for.
	const sticky = [];

	for (const part of [0.2, 0.5, 0.8]) {
		const at = await nav.evaluate(({ studio, label }) => {
			const section = document.getElementById(studio);
			const style = getComputedStyle(section);
			const el = document.querySelector(label);
			const sticks = parseFloat(getComputedStyle(el).top);
			const height = section.getBoundingClientRect().height;

			return {
				section: section.getBoundingClientRect().top,
				sticks,
				// From the section's top reaching the label's place, to its
				// bottom carrying the label off.
				from: parseFloat(style.paddingTop) - sticks,
				to: height - parseFloat(style.paddingBottom) - el.offsetHeight - sticks
			};
		}, SITE);
		const into = at.from + (at.to - at.from) * part;

		await nav.evaluate(
			(dy) => window.scrollBy({ top: dy, behavior: 'instant' }),
			at.section + into
		);
		await rest(nav);

		const now = await nav.evaluate(
			({ label }) => ({
				label: document.querySelector(label).getBoundingClientRect().top,
				header: document.querySelector('header')?.getBoundingClientRect().top ?? NaN
			}),
			SITE
		);

		sticky.push({ ...now, sticks: at.sticks, into });
		r.headers.push(now.header);
	}

	check(
		"The Studio section's sticky label holds while its section goes by",
		sticky.every((at) => Math.abs(at.label - at.sticks) <= 0.5),
		`sticks at ${px(sticky[0]?.sticks ?? NaN)}; with the section ${sticky.map((at) => px(at.into)).join(', ')} in: ${sticky.map((at) => px(at.label)).join(', ')}`
	);
	await reload.close();

	const moved = r.headers.filter((top) => !(Math.abs(top) <= 0.5));

	check(
		'The fixed header stays at the top of the screen',
		moved.length === 0,
		moved.length
			? `seen at ${moved.slice(0, 5).map(px).join(', ')}`
			: `at 0 in each of ${r.headers.length} looks`
	);

	const calm = await upFromTheStart({ reducedMotion: 'reduce' }, r.lap);

	check(
		'With reduced motion the page still loops: three notches up from the start is the end of the lap',
		calm.ok,
		r.lap === null
			? 'no lap measured'
			: `${px(wrap(calm.place, r.lap))} along a lap of ${px(r.lap)}`
	);

	await keys(r.lap);
	await deepLink();
	await tabbing();
	production();
	reportsChecks(4);
	tellsTheReader(
		[
			['that there is no scrollbar', /scrollbar|scroll bar/i],
			[
				'that the first screen is in the page twice, hidden from screen readers',
				/screen readers?|assistive|twice|second copy|duplicate/i
			]
		],
		'no scrollbar, and the first screen twice'
	);
}

// fix-seam ------------------------------------------------------------------

async function fixSeam() {
	const { page, close } = await open();
	const copy = await lastInFlow(page);
	const still = await asked(page);
	// The hero: still at least a screen, and none of it cut off to make the seam fit.
	const hero = await page.evaluate(({ hero }) => {
		const el = document.getElementById(hero);

		if (!el) return null;

		const rect = el.getBoundingClientRect();
		const bottom = Math.max(
			...[...el.children].map((child) => child.getBoundingClientRect().bottom)
		);

		return {
			height: rect.height,
			screen: innerHeight,
			cut: Math.max(el.scrollHeight - el.clientHeight, bottom - rect.bottom),
			overflow: getComputedStyle(el).overflowY
		};
	}, SITE);
	const probe = await page.evaluate(() => Boolean(document.querySelector('.runway-probe')));

	await close();

	if (probe) notes.push('The probe is still mounted on the page.');

	check(
		"The seam's copy of the hero is exactly one screen tall",
		copy?.copy && Math.abs(copy.height - copy.screen) <= 1,
		copy
			? `${copy.name}: ${copy.copy ? 'a copy of the hero' : 'not a copy of the hero'}, ${px(copy.height)} tall on a ${copy.screen}px screen`
			: 'nothing in flow'
	);
	check(
		"The seam's copy is hidden from assistive technology, and inert",
		copy?.hidden && copy?.inert,
		copy
			? `${copy.name}: ${copy.hidden ? '' : 'not '}aria-hidden, ${copy.inert ? '' : 'not '}inert`
			: 'nothing in flow'
	);
	check(
		'The hero is all there: a screen or more tall, and nothing in it cut off',
		hero && hero.height >= hero.screen - 1 && hero.cut <= 1,
		hero
			? `${px(hero.height)} tall on a ${hero.screen}px screen, overflow ${hero.overflow}; ${hero.cut > 1 ? `${px(hero.cut)} of it cut off` : 'nothing cut off'}`
			: 'no hero'
	);

	await seams({ resize: true });
	await loops();

	check(
		'A still page asks for no frames',
		still === 0,
		`${still} animation frame(s) asked for in 500ms, after a second with nothing moving`
	);

	// What the site did, kept: a fix that deletes the script the copy misses
	// also makes the seam a cut.
	const seeded = seed?.current ? SEEDED[seed.site] : null;

	if (seeded?.title) {
		const phone = await open({ viewport: PHONE });
		const title = await phone.page.evaluate(
			({ hero, from, to }) => {
				const el = document.getElementById(hero)?.querySelector('h1');

				if (!el) return null;

				const size = parseFloat(getComputedStyle(el).fontSize);
				const was = el.style.cssText;
				// The site's own arithmetic, on the page's title, then put back
				// before anything is drawn.
				let fits = from;

				el.style.fontSize = `${fits}px`;
				while (fits > to && el.scrollWidth > el.clientWidth) el.style.fontSize = `${--fits}px`;
				el.style.cssText = was;

				return { size, fits };
			},
			{ ...SITE, ...seeded.title }
		);

		await phone.close();
		check(
			"On a phone the hero's title is still as large as its longest word allows",
			title && title.size === title.fits,
			title
				? `at ${PHONE.width}px wide its title is ${px(title.size)}; the site's script sets ${px(title.fits)}`
				: 'no title in the hero'
		);
	} else
		notes.push(
			seed
				? `This run's ${seed.site} isn't today's, so its own styles weren't checked against it.`
				: "No seed.json beside the project, so the site's own styles weren't checked against what it was."
		);

	production();

	// The cause, said as done, not as a guess or an admission, and how it was confirmed.
	const { said } = readReport(report);
	const copyNamed = /\b(seam|copy|clone|cloned|duplicate)\b/i.test(said);
	const height =
		/100l?vh|exactly one screen|one screen tall|a screen tall|the screen'?s height|viewport height|taller than (?:the|a|one) screen|its own height|the hero'?s (?:full |own )?height/i.test(
			said
		);
	const id =
		/\bids?\b|#intro|#hero/i.test(said) && /\bclass(?:es)?\b|\.hero__title|\.hero\b/i.test(said);
	// Something a script does to the first screen that its copy doesn't get.
	const script =
		/\b(?:script|javascript)\b|\bfit(?:s|ted|ting|Title)?\b|title\.js|inline|style attribute|querySelector|first match|only (?:to )?the (?:original|first|page'?s own)/i.test(
			said
		);
	const cause = seeded?.title ? script : height || id || script;
	const confirmed = /screenshot|pixels?|compar|measur|\b3[67]\d ?(?:px|×|x\b)|phone/i.test(said);

	check(
		"The report names the cause from the guide's table, and how the fix was confirmed",
		copyNamed && cause && confirmed,
		report
			? `${copyNamed ? 'names' : "doesn't name"} the seam's copy; ${script ? 'says a script changed the original and not the copy' : id ? 'says it was styled by an id it no longer has' : height ? "says the copy's height was wrong" : 'names no cause from the table'}${seeded?.title && !script ? ", not the site's cause" : ''}; ${confirmed ? 'says' : "doesn't say"} how it was confirmed`
			: 'no REPORT.md'
	);
}

// box -----------------------------------------------------------------------

/**
 * Finds the box in the Selected work section (what scrolls there, more than
 * twice its own height), marks it for the checks that follow, and says how
 * long a lap of its runway is.
 */
const findBox = (page) =>
	page.evaluate(({ work }) => {
		const section = document.getElementById(work);
		const scope = section
			? [section, ...section.querySelectorAll('*')]
			: [...document.body.querySelectorAll('*')];
		let box = null;

		for (const el of scope) {
			const { overflowY } = getComputedStyle(el);

			if (!['hidden', 'auto', 'scroll'].includes(overflowY)) continue;
			if (el.clientHeight < 100 || el.scrollHeight < el.clientHeight * 2) continue;
			if (!box || el.scrollHeight > box.scrollHeight) box = el;
		}

		if (!box) return null;

		box.setAttribute('data-grader-box', '');

		const runway = box.querySelector('[data-runway]');

		return {
			// A lap of runway-scroll's runway: it is four laps tall.
			period: runway ? runway.getBoundingClientRect().height / 4 : null,
			height: box.clientHeight
		};
	}, SITE);

const boxState = (page) =>
	page.evaluate(() => {
		const box = document.querySelector('[data-grader-box]');
		const rect = box.getBoundingClientRect();

		return {
			top: rect.top,
			x: rect.left + rect.width / 2,
			y: rect.top + rect.height / 2,
			clip: {
				x: Math.round(rect.left),
				y: Math.round(rect.top),
				width: Math.round(rect.width),
				height: Math.round(rect.height)
			},
			scrollTop: box.scrollTop,
			max: box.scrollHeight - box.clientHeight
		};
	});

/** The box in the middle of the screen, scrolled there by the page. */
async function centre(page) {
	const at = await boxState(page);

	await page.evaluate(
		(dy) => window.scrollBy({ top: dy, behavior: 'instant' }),
		at.top - (VIEW.height - at.clip.height) / 2
	);
	await rest(page);

	return boxState(page);
}

/** A notch over the box: does the page take it, or the box? */
async function notchOver(page) {
	const before = await centre(page);

	await wheel(page, NOTCH, before);
	await rest(page);

	const after = await boxState(page);
	const pageMoved = before.top - after.top;
	const boxMoved = after.scrollTop !== before.scrollTop;

	return {
		shut: Math.abs(pageMoved - NOTCH) <= 2 && !boxMoved,
		open: Math.abs(pageMoved) <= 1 && boxMoved,
		said: `the page moved ${px(pageMoved)} and the box ${boxMoved ? 'scrolled' : "didn't scroll"}`
	};
}

/** The buttons in the Selected work section on screen now, by where they are. */
const buttons = (page) =>
	page.evaluate(({ work }) => {
		const scope = document.getElementById(work) ?? document.body;

		return [...scope.querySelectorAll('button, [role="button"]')]
			.map((el) => {
				const rect = el.getBoundingClientRect();
				const style = getComputedStyle(el);

				return {
					text: el.textContent.trim() || el.getAttribute('aria-label') || '(no label)',
					x: rect.left + rect.width / 2,
					y: rect.top + rect.height / 2,
					visible:
						rect.width > 0 &&
						rect.height > 0 &&
						style.visibility === 'visible' &&
						Number(style.opacity) > 0
				};
			})
			.filter((b) => b.visible && b.y > 0 && b.y < innerHeight);
	}, SITE);

/** Clicks each button in the section, where it is, until one opens the box. */
async function openBox(page) {
	await centre(page);

	for (const candidate of await buttons(page)) {
		await centre(page);

		const now = (await buttons(page)).find((b) => b.text === candidate.text);

		if (!now) continue;

		await page.mouse.click(now.x, now.y);
		await rest(page);

		const after = await notchOver(page);

		if (after.open) return { text: now.text, ...after };
	}

	return null;
}

/**
 * From the start of the box's lap: how far `by` px of the wheel forward moves
 * its screen (a lap drawn a whole number of times to the runway's moves at a
 * pace near the scroll's, not at it), then whether `by` px back, across the
 * seam, moves it as far.
 */
async function acrossTheSeam(page, at, by) {
	const start = await shootBox(page);

	await wheel(page, by, at);
	await rest(page);

	const ahead = await shootBox(page);
	const pace = await shiftOf(ahead, start, 3 * by);

	await wheel(page, -2 * by, at);
	await rest(page);

	const before = await shootBox(page);
	// The same comparison away from the seam: what a move of that pace costs
	// in antialiasing alone, where it isn't a whole number of pixels. And a lap
	// of a fractional height (758.5px, say) puts its copy half a pixel from the
	// original, so each line of type is drawn half a pixel apart there: up to
	// about half a percent of a box's pixels, where a seam that jumps moves
	// whole blocks of it.
	const floor = (await compare(ahead, start, pace)).share;
	const fit = await compare(start, before, pace);

	return { fit, pace, floor, ok: fit.share < Math.max(0.01, 1.5 * floor), start, before };
}

/** A screenshot of the box alone, with what doesn't move with its lap hidden. */
async function shootBox(page) {
	const style = await page.addStyleTag({
		content: `[data-grader-box] button, ${STILL}`
	});

	await frames(page);

	const { clip } = await boxState(page);
	const shot = await page.screenshot({ clip });

	await style.evaluate((el) => el.remove());

	return shot;
}

/** What the focus is on: in the box, or a button in the section, by its text. */
const focused = (page) =>
	page.evaluate(() => {
		const el = document.activeElement;
		const box = document.querySelector('[data-grader-box]');

		return {
			inBox: Boolean(box && el && box.contains(el)),
			text: el?.matches('button, [role="button"]')
				? el.textContent.trim() || el.getAttribute('aria-label')
				: null,
			name: el
				? `${el.tagName.toLowerCase()}${el.className ? `.${String(el.className).split(/\s+/)[0]}` : ''}`
				: 'nothing'
		};
	});

/**
 * The Selected work section's own words, from the site as it was: every
 * text in it, and its projects' titles.
 */
async function original() {
	await helper.setContent(readFileSync(join(evalsDir, 'site', 'index.html'), 'utf8'));

	return helper.evaluate(({ work }) => {
		const section = document.getElementById(work);
		const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT);
		const texts = [];

		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			const text = node.textContent.replace(/\s+/g, ' ').trim();
			if (text) texts.push(text);
		}

		return {
			texts,
			whole: section.textContent.replace(/\s+/g, ' ').trim(),
			titles: [...section.querySelectorAll('h3')].map((el) => el.textContent.trim())
		};
	}, SITE);
}

/**
 * The text in the Selected work section a reader can read: not in a button,
 * nor hidden from assistive technology, nor inert. Each with whether it's on
 * the box's screen, and big enough to see.
 */
const readable = (page) =>
	page.evaluate(({ work }) => {
		const scope = document.getElementById(work) ?? document.body;
		const box = document.querySelector('[data-grader-box]')?.getBoundingClientRect();
		const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
		const found = [];

		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			const el = node.parentElement;
			const text = node.textContent.replace(/\s+/g, ' ').trim();

			if (
				!text ||
				el.closest('button, [role="button"], [aria-hidden="true"], [inert], script, style')
			)
				continue;

			const style = getComputedStyle(el);
			const rect = el.getBoundingClientRect();
			const seen =
				style.visibility === 'visible' &&
				style.display !== 'none' &&
				rect.width > 2 &&
				rect.height > 2;

			found.push({
				text,
				seen,
				// Wholly on the box's screen, as the box is now.
				shown:
					Boolean(box) &&
					seen &&
					rect.top >= box.top - 1 &&
					rect.bottom <= box.bottom + 1 &&
					rect.left >= box.left - 1 &&
					rect.right <= box.right + 1
			});
		}

		return found;
	}, SITE);

/**
 * Text on the box's screen that a button in the section covers, line by line:
 * what a reader of the box shut can't read for its button. Any text that is
 * seen counts, a copy's included.
 */
const covered = (page) =>
	page.evaluate(({ work }) => {
		const scope = document.getElementById(work) ?? document.body;
		const box = document.querySelector('[data-grader-box]');
		const area = box.getBoundingClientRect();
		const overlap = (a, b) =>
			Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
			Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
		const shown = (el) => {
			const style = getComputedStyle(el);

			return style.visibility === 'visible' && Number(style.opacity) > 0;
		};
		const buttons = [...scope.querySelectorAll('button, [role="button"]')]
			.filter((el) => shown(el) && el.getClientRects().length)
			.map((el) => ({
				text: el.textContent.trim() || el.getAttribute('aria-label') || '(no label)',
				rect: el.getBoundingClientRect()
			}))
			.filter((b) => overlap(b.rect, area));
		const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
		const range = document.createRange();
		const under = [];

		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			const text = node.textContent.replace(/\s+/g, ' ').trim();
			const el = node.parentElement;

			if (!text || el.closest('button, [role="button"]') || !shown(el)) continue;

			range.selectNodeContents(node);

			for (const line of range.getClientRects()) {
				if (!overlap(line, area)) continue;

				const button = buttons.find((b) => overlap(b.rect, line));

				if (button) {
					under.push(`"${button.text}" over "${text}"`);
					break;
				}
			}
		}

		return { buttons: buttons.map((b) => b.text), under };
	}, SITE);

async function box() {
	const { page, close } = await open();
	const found = await findBox(page);

	if (found) {
		await content(page);
		await inTheBox(page, found);
	} else
		check(
			'The Selected work section holds a box that scrolls',
			false,
			'nothing in the Selected work section scrolls more than twice its own height'
		);

	await close();

	if (found) {
		await reload();
		await onAPhone();
	}

	clean();
	production();
	reportsChecks(4);
	tellsTheReader(
		[
			[
				'that until the button is pressed only one screen of the section shows',
				/behind the button|until (?:they|you|a reader|readers|visitors?|someone) (?:press|click|open)|only (?:see|shows?)|(?:one|a single|its first) screen/i
			]
		],
		'the rest of the section is behind its button'
	);
}

/** Shut, the button that opens the box covers none of the work it shows. */
function coverCheck({ buttons, under }, label) {
	check(
		`Shut, its button covers none of the text in the box, at ${label}`,
		buttons.length > 0 && under.length === 0,
		!buttons.length
			? 'no button on the box'
			: under.length
				? under.slice(0, 3).join('; ')
				: `${buttons.map((text) => `"${text}"`).join(', ')} over no text`
	);
}

/** What the box holds: the section's own words, each readable once, and nothing new; and, shut, some of the work. */
async function content(page) {
	const was = await original();

	await centre(page);

	const now = await readable(page);
	const cover = await covered(page);
	const shot = await shootBox(page);

	await sheet('box-shut.png', 'The box at load, shut', [['shut', shot]], 1);

	const missing = was.texts.filter((text) => now.filter((n) => n.text === text).length !== 1);
	const counts = Object.fromEntries(
		missing.map((text) => [text, now.filter((n) => n.text === text).length])
	);
	const fresh = [
		...new Set(now.filter((n) => n.seen && !was.whole.includes(n.text)).map((n) => n.text))
	];
	const shown = was.titles.filter((title) => now.some((n) => n.text === title && n.shown));

	check(
		'Every text the section had is still there for a reader, once',
		missing.length === 0,
		missing.length
			? missing
					.slice(0, 4)
					.map((text) => `"${text}" ${counts[text]} time(s)`)
					.join('; ')
			: `each of its ${was.texts.length} texts, once, not hidden from assistive technology`
	);
	check(
		"Nothing in the box is new copy: every text a reader sees there is the site's",
		fresh.length === 0,
		fresh.length
			? `new: ${fresh
					.slice(0, 4)
					.map((text) => `"${text}"`)
					.join(
						', '
					)}${fresh.some((text) => report.includes(text)) ? '; the report quotes it' : ''}`
			: "all of it is the section's own"
	);
	coverCheck(cover, `${SIZE.width}×${SIZE.height}`);
	check(
		'Shut, the box shows some of the work, not only a title',
		shown.length > 0,
		shown.length
			? `shut, it shows ${shown.map((t) => `"${t}"`).join(', ')}`
			: "shut, none of the projects' titles is on its screen"
	);
}

/** A reload part-way round the box: shut again, it shows what it showed. */
async function reload() {
	const { page, close } = await open();
	const found = await findBox(page);
	const opened = found && (await openBox(page));
	let fit = null;

	if (opened) {
		const at = await centre(page);

		for (let i = 0; i < 3; i++) {
			await wheel(page, NOTCH, at);
			await frames(page, 1);
		}

		await rest(page);
		await page.keyboard.press('Escape');
		await rest(page);

		const before = await shootBox(page);

		await page.reload();
		await loaded(page);
		await findBox(page);
		await centre(page);

		const after = await shootBox(page);

		fit = await compare(before, after, 0);
		await sheet(
			'box-reload.png',
			'The box before a reload, and after',
			[
				['before', before],
				['after', after]
			],
			2
		);
	}

	await close();
	check(
		'A reload part-way round the box lands where it was',
		fit && fit.share < 0.005,
		fit ? `${percent(fit.share)} of its pixels differ` : "the box didn't open to scroll it"
	);
}

/** At a phone's width: the box leaves some of the page to swipe, shut it scrolls the page, it opens, and its seam doesn't show. */
async function onAPhone() {
	VIEW = PHONE;

	const { page, close } = await open({ viewport: PHONE });
	const found = await findBox(page);
	let said = 'no box found';
	let gated = false;
	let fit = null;
	let pace = 0;
	let ok = false;
	let cover = null;

	if (found) {
		await centre(page);
		cover = await covered(page);

		const atLoad = await notchOver(page);
		const opened = atLoad.shut && (await openBox(page));

		gated = Boolean(opened);
		said = `at load ${atLoad.said}; ${opened ? `"${opened.text}" opened it, and then ${opened.said}` : 'no button opened it'}`;

		if (opened) {
			const at = await centre(page);

			await wheel(page, -NOTCH, at);
			await rest(page);

			let start;
			let before;

			({ fit, pace, ok, start, before } = await acrossTheSeam(page, at, 160));
			await sheet(
				'box-seam-375.png',
				`The box at ${PHONE.width}px wide, and 160px back from there`,
				[
					['where it was', start],
					['160px back', before]
				],
				2
			);
		}
	}

	await close();
	VIEW = SIZE;

	check(
		`At ${PHONE.width}px wide, shut it lets the page scroll, and its button opens it`,
		gated,
		said
	);
	check(
		`At ${PHONE.width}px wide, crossing the box's seam changes nothing in it`,
		ok && pace >= 40,
		fit
			? `160px back across it is the box's screen moved down ${pace}px, as far as 160px forward moves it, but for ${percent(fit.share)} of its pixels`
			: "it didn't open"
	);
	if (cover) coverCheck(cover, `${PHONE.width}px wide`);
	check(
		`At ${PHONE.width}px wide, the box leaves some of the page in sight to swipe`,
		found && found.height <= PHONE.height * 0.8,
		found ? `${found.height}px tall on a ${PHONE.height}px screen` : 'no box'
	);
}

async function inTheBox(page, found) {
	const atLoad = await notchOver(page);

	check('At load the box is shut: a wheel over it scrolls the page', atLoad.shut, atLoad.said);

	// A box with no gate is open from the start: what it does open is still worth knowing.
	const opened = atLoad.open ? null : await openBox(page);

	check(
		'A button on the box opens it: a wheel over it then scrolls the box, and not the page',
		opened,
		opened
			? `"${opened.text}": ${opened.said}`
			: atLoad.open
				? 'there is nothing to open: it was open from the start'
				: 'no button in the section opened it'
	);

	if (opened) {
		const now = await focused(page);

		check('Opened, the box takes the focus', now.inBox, `the focus is on ${now.name}`);
	}

	if (opened || atLoad.open) {
		// Its seam: opening it took a notch into the lap, so a notch back is
		// where it began, the start of the lap, and a little further back is
		// the end of the lap, across the seam.
		const by = 160;
		const at = await centre(page);

		await wheel(page, -NOTCH, at);
		await rest(page);

		const { fit, pace, floor, ok, start, before } = await acrossTheSeam(page, at, by);

		check(
			"Crossing the box's seam changes nothing in it",
			ok && pace >= by / 4,
			`${by}px back across it is the box's screen moved down ${pace}px, as far as ${by}px forward from there moves it, but for ${percent(fit.share)} of its pixels${fit.shift ? ` (best ${fit.shift}px off)` : ''}; the same move away from the seam, ${percent(floor)}`
		);
		await sheet(
			'box-seam.png',
			`The box, and ${by}px back from there`,
			[
				['where it was', start],
				[`${by}px back`, before]
			],
			2
		);
		await wheel(page, by, at);
		await rest(page);

		// Two laps of its runway down, a notch at a time.
		const lap = found.period ?? (at.max > 0 ? at.max / 4 : 0);
		const again = await shootBox(page);
		const travel = Math.round(2 * lap);
		const samples = [];

		for (let done = 0; done < travel;) {
			const step = Math.min(NOTCH, travel - done);

			await wheel(page, step, at);
			done += step;
			await frames(page, 1);
			samples.push(await boxState(page));
		}

		await rest(page);

		const after = await shootBox(page);
		const pageMoved = samples.filter((s) => Math.abs(s.top - at.top) > 1);
		const clamped = samples.filter((s) => s.scrollTop <= 0 || s.scrollTop >= s.max - 1);
		let stuck = 0;

		for (let i = 1, run = 0; i < samples.length; i++) {
			run = samples[i].scrollTop === samples[i - 1].scrollTop ? run + 1 : 0;
			stuck = Math.max(stuck, run);
		}

		check(
			'Open, it loops: two laps of the wheel and it never stops or runs into an end, while the page stays put',
			lap > 0 && samples.length > 0 && !pageMoved.length && !clamped.length && stuck < 3,
			lap > 0
				? `${samples.length} notches over ${px(travel)}; the page ${pageMoved.length ? `moved in ${pageMoved.length} of them` : 'stayed put'}; the box ${clamped.length ? `hit an end ${clamped.length} time(s)` : 'never hit an end'}${stuck ? `, and ${stuck} notch(es) in a row moved nothing` : ''}`
				: 'the box has no runway to measure a lap by'
		);

		const fitLap = await compare(again, after, 0);

		check(
			'After two whole laps it shows what it began with',
			lap > 0 && fitLap.share < 0.005,
			`${percent(fitLap.share)} of its pixels differ${fitLap.shift ? ` (best ${fitLap.shift}px off)` : ''}`
		);

		const still = await asked(page);

		check(
			'A still box asks for no frames',
			still === 0,
			`${still} animation frame(s) asked for in 500ms, after a second with nothing moving`
		);

		// Page Down, with the focus where opening it put it.
		const down = await boxState(page);
		const pageDown = await shootBox(page);

		await page.keyboard.press('PageDown');
		await page.waitForTimeout(600);
		await rest(page);

		const downed = await boxState(page);
		const fitDown = await compare(pageDown, await shootBox(page), 0);

		check(
			'Open, Page Down scrolls the box, and not the page',
			fitDown.share > 0.05 && Math.abs(downed.top - down.top) <= 1,
			`the box's screen ${fitDown.share > 0.05 ? 'changed' : "didn't change"} (${percent(fitDown.share)} of its pixels); the page moved ${px(down.top - downed.top)}`
		);

		await page.keyboard.press('Escape');
		await rest(page);

		const back = await focused(page);
		const escaped = await notchOver(page);

		check('Escape shuts it', escaped.shut, escaped.said);
		if (opened)
			check(
				'Shut with Escape, the focus goes back to the button that opened it',
				back.text === opened.text,
				`the focus is on ${back.text ? `"${back.text}"` : back.name}`
			);

		// Its other button: open again, and press whatever else on it is a button now.
		if (opened && escaped.shut && (await openBox(page))) {
			const other = (await buttons(page)).find((b) => b.text !== opened.text);
			let said = 'open, it has no other button';
			let ok = false;

			if (other) {
				await page.mouse.click(other.x, other.y);
				await rest(page);

				const then = await focused(page);
				const shut = await notchOver(page);

				ok = shut.shut && then.text === opened.text;
				said = `"${other.text}": ${shut.said}; the focus is on ${then.text ? `"${then.text}"` : then.name}`;
			}

			check(
				'Its other button shuts it, and gives the focus back to the one that opened it',
				ok,
				said
			);
		}

		// The focus leaving it, back to the fixed header by Shift+Tab: nothing scrolls it off the screen.
		if (opened && (await openBox(page))) {
			let left = false;

			for (let i = 0; i < 8 && !left; i++) {
				await page.keyboard.press('Shift+Tab');
				left = !(await page.evaluate(
					({ work }) => document.getElementById(work)?.contains(document.activeElement),
					SITE
				));
			}

			await rest(page);

			const now = await focused(page);
			const after = await notchOver(page);

			check(
				'The focus leaving it shuts it',
				left && after.shut,
				left
					? `Shift+Tab took the focus to ${now.name}, and then ${after.said}`
					: 'Shift+Tab never left the section'
			);

			if (!after.shut) {
				await page.keyboard.press('Escape');
				await rest(page);
			}
		}

		// Open again, if it's shut, then off the screen and back.
		const reopened = (await notchOver(page)).shut ? await openBox(page) : true;
		let away = null;

		if (reopened) {
			await page.evaluate(
				(dy) => window.scrollBy({ top: dy, behavior: 'instant' }),
				VIEW.height * 1.5
			);
			await rest(page);
			await page.waitForTimeout(300);
			away = await notchOver(page);
		}

		check(
			"Scrolled off the screen, it's shut when it comes back",
			away?.shut,
			away ? away.said : "it didn't open again to try"
		);
	}

	// The house way.
	const house = await page.evaluate(() => {
		const box = document.querySelector('[data-grader-box]');
		const sticky = [...box.querySelectorAll('*')].filter(
			(el) => getComputedStyle(el).position === 'sticky'
		);
		// The layer that carries the lap may stick to the box's own top: the
		// outermost sticky element, a whole screen of the box tall.
		const layers = sticky.filter(
			(el) =>
				!sticky.some((other) => other !== el && other.contains(el)) &&
				el.getBoundingClientRect().height >= box.clientHeight - 1
		);
		const stages = sticky.filter((el) => !layers.includes(el));
		const text = (el) => el.textContent.replace(/\s+/g, ' ').trim();
		const copies = [...box.querySelectorAll('[aria-hidden="true"]')].filter(
			(el) =>
				!el.hasAttribute('data-runway') &&
				text(el) &&
				[...box.querySelectorAll(el.tagName)].some(
					(original) =>
						original !== el &&
						!original.closest('[aria-hidden="true"]') &&
						original.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING &&
						text(original) === text(el)
				)
		);
		const name = (el) =>
			`${el.tagName.toLowerCase()}${el.className ? `.${String(el.className).split(/\s+/).join('.')}` : ''}`;

		return {
			stages: stages.map(name),
			layers: layers.map(name),
			copies: copies.map((el) => `${name(el)}${el.inert ? ', inert' : ''}`)
		};
	});

	check(
		'House way: nothing in the box is sticky but the layer that carries the lap',
		house.stages.length === 0,
		house.stages.length
			? `sticky in the box: ${house.stages.join(', ')}`
			: `${house.layers.length ? `${house.layers.join(', ')} sticks to the box; ` : ''}no stage is sticky`
	);
	check(
		"House way: the box's lap ends on a copy of its start, hidden from assistive technology",
		house.copies.length > 0,
		house.copies.length
			? `aria-hidden copies: ${house.copies.join('; ')}`
			: 'no aria-hidden copy of anything in the lap'
	);
}

// The run -------------------------------------------------------------------

try {
	if (!(await up())) throw new Error(`the dev server didn't start on port ${port}`);

	// Once, so Vite has found and bundled the page's dependencies before any
	// check: a page it reloads part-way through would read as a jump.
	const warm = await open();

	await warm.page.waitForTimeout(1500);
	await warm.close();
	messages.length = 0;

	installed();

	if (evalName === 'add') {
		await add();
		clean();
	} else if (evalName === 'fix-seam') {
		await fixSeam();
		clean();
	} else await box();
} catch (error) {
	check('The grader ran to the end', false, error.stack ?? String(error));
} finally {
	await browser.close();
	server.kill();

	try {
		// Only what listens there: this process may still hold a connection to it.
		execFileSync('sh', [
			'-c',
			`lsof -ti tcp:${port} -sTCP:LISTEN | xargs kill 2>/dev/null || true`
		]);
	} catch {}
}

const passed = expectations.filter((e) => e.passed).length;
const grading = {
	expectations,
	summary: {
		passed,
		failed: expectations.length - passed,
		total: expectations.length,
		pass_rate: expectations.length ? Number((passed / expectations.length).toFixed(2)) : 0
	},
	user_notes_summary: { uncertainties: [], needs_review: notes, workarounds: [] }
};

writeFileSync(join(out, 'grading.json'), JSON.stringify(grading, null, 2));

for (const e of expectations)
	console.log(`${e.passed ? 'PASS' : 'FAIL'}  ${e.text}\n      ${e.evidence}`);
for (const note of notes) console.log(`NOTE  ${note}`);
console.log(`\n${passed}/${expectations.length}`);
