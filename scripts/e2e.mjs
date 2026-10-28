// Check the engine in a real browser: Loop Studio, driven in headless Chrome
// over the DevTools protocol. The unit tests cannot cover this. The folds happen
// inside an animation frame, against a scroller that clamps and restores and
// fires its own events, and only a page that renders has one of those.
//
// It runs three times: from the dev server, as the built single file opened
// from disk, and from the dev server again with WebKit's vendor, so the body is
// pinned fixed as it is in Safari. The second is not a formality. Only there do
// the web fonts arrive after the page is made, so only there does the lap
// change under a restored offset, which is how a reload that landed 98px off
// was found.
//
//   node scripts/e2e.mjs [--no-build] [--shots <dir>]
//
// It builds the library and the demo first (`--no-build` to skip), starts its
// own vite and its own Chrome on free ports, and takes both down again. Chrome
// is looked for in the usual places; set CHROME to the binary if it is not
// there. `--shots` saves a screenshot of the top of the lap and of the sticky
// label, for the things a number cannot say.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const demo = join(root, 'examples/vanilla');
const args = process.argv.slice(2);
const shots = args.includes('--shots') ? resolve(args[args.indexOf('--shots') + 1] ?? '.') : null;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const near = (a, b, tolerance = 1) => Math.abs(a - b) <= tolerance;
const wrap = (x, period) => ((x % period) + period) % period;

/** Wait for something to become true: a server to answer, a page to load. */
async function until(what, probe, timeout = 15000) {
	const deadline = Date.now() + timeout;
	for (;;) {
		try {
			const value = await probe();
			if (value) return value;
		} catch {
			// Not yet: a port not listening, a page between two documents.
		}
		if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
		await sleep(50);
	}
}

/** Quietly, unless it fails: then everything it said. */
function sh(cmd, cmdArgs, cwd = root) {
	try {
		execFileSync(cmd, cmdArgs, { cwd, stdio: 'pipe', encoding: 'utf8' });
	} catch (error) {
		console.error(`${cmd} ${cmdArgs.join(' ')} failed\n${error.stdout ?? ''}${error.stderr ?? ''}`);
		process.exit(1);
	}
}

function findChrome() {
	const candidates = [
		process.env.CHROME,
		'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
		'/Applications/Chromium.app/Contents/MacOS/Chromium',
		'/usr/bin/google-chrome',
		'/usr/bin/chromium',
		'/usr/bin/chromium-browser'
	];
	const chrome = candidates.find((path) => path && existsSync(path));
	if (chrome) return chrome;
	console.error('no Chrome found: set CHROME to the binary');
	process.exit(1);
}

const freePort = () =>
	new Promise((done, fail) => {
		const server = createServer();
		server.on('error', fail);
		server.listen(0, '127.0.0.1', () => {
			const { port } = server.address();
			server.close(() => done(port));
		});
	});

// ── one tab, and the few things asked of it ─────────────────────────────────

async function openTab(cdp) {
	const target = await (await fetch(`${cdp}/json/new?about:blank`, { method: 'PUT' })).json();
	const socket = new WebSocket(target.webSocketDebuggerUrl);
	await new Promise((done, fail) => ((socket.onopen = done), (socket.onerror = fail)));
	let sequence = 0;
	const pending = new Map();
	socket.onmessage = ({ data }) => {
		const message = JSON.parse(data);
		const waiting = pending.get(message.id);
		if (!waiting) return;
		pending.delete(message.id);
		if (message.error) waiting.fail(new Error(JSON.stringify(message.error)));
		else waiting.done(message.result);
	};
	const send = (method, params = {}) =>
		new Promise((done, fail) => {
			const id = ++sequence;
			pending.set(id, { done, fail });
			socket.send(JSON.stringify({ id, method, params }));
		});
	const evaluate = async (expression) => {
		const { result, exceptionDetails } = await send('Runtime.evaluate', {
			expression,
			awaitPromise: true,
			returnByValue: true
		});
		if (exceptionDetails) {
			throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
		}
		return result.value;
	};
	/** Animation frames, in the page: the engine has ticked this many times since. */
	const frames = (n = 2) =>
		evaluate(
			`new Promise((done) => { let n = ${n}; const step = () => (--n > 0 ? requestAnimationFrame(step) : done(true)); requestAnimationFrame(step); })`
		);
	/** Long enough for a coast's quiet, then a frame to act on it: the page has rested. */
	const rest = async () => {
		await sleep(250);
		await frames(3);
	};
	/** A document that has loaded, its fonts with it, and is not the one before it. */
	const loaded = async () => {
		await until('the page to load', () =>
			evaluate(`!window.__leaving && document.readyState === 'complete'`)
		);
		await evaluate('document.fonts.ready.then(() => true)');
		await frames(4);
		await rest();
	};

	await send('Page.enable');
	await send('Emulation.setDeviceMetricsOverride', {
		width: 1200,
		height: 800,
		deviceScaleFactor: 1,
		mobile: false
	});
	return {
		send,
		evaluate,
		frames,
		rest,
		async go(url) {
			await send('Page.navigate', { url });
			await loaded();
		},
		/** A page of the harness's own, with nothing of the engine's in it. */
		async write(html) {
			const { frameId } = await send('Page.navigate', { url: 'about:blank' });
			await send('Page.setDocumentContent', { frameId, html });
			await frames(3);
		},
		async reload() {
			await evaluate('window.__leaving = true');
			await send('Page.reload');
			await loaded();
		},
		/** A real wheel notch over the middle of the page. Headless Chrome lands it in one step. */
		wheel: (deltaY) =>
			send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 600, y: 400, deltaX: 0, deltaY }),
		async shot(name) {
			if (!shots) return;
			mkdirSync(shots, { recursive: true });
			const { data } = await send('Page.captureScreenshot', { format: 'png' });
			writeFileSync(join(shots, name), Buffer.from(data, 'base64'));
		},
		async close() {
			await send('Target.closeTarget', { targetId: target.id }).catch(() => {});
			socket.close();
		}
	};
}

// ── what the page says about itself ─────────────────────────────────────────

/**
 * The window's offset, where the body is drawn, and the lap. Read again for
 * every check: whatever a check adds to the page in flow lengthens the lap.
 */
const STATE = `(() => {
	const body = document.body, html = document.documentElement;
	return {
		scrollY,
		place: body.scrollTop,
		period: body.scrollHeight - body.clientHeight,
		screen: body.clientHeight,
		inner: innerHeight,
		rootHeight: html.getBoundingClientRect().height,
		laps: Math.round(html.getBoundingClientRect().height / (body.scrollHeight - body.clientHeight)),
		max: html.scrollHeight - html.clientHeight,
		lap: document.getElementById('lap').offsetHeight,
		seam: document.getElementById('seam').offsetHeight
	};
})()`;

/** The runway's length the engine aims for (\`RUNWAY_PX\`, src/loop.ts). */
const RUNWAY_PX = 1_000_000;
/** The runway's middle, in px: a seam, half its laps down. */
const middle = (s) => (s.laps / 2) * s.period;
/** How far the window drifts from the middle before rest puts it back (`slackFor`, src/loop.ts). */
const slack = (s) => Math.max(s.period / 2, (s.laps / 4) * s.period - s.period / 2);

const topOf = (id) => `document.getElementById('${id}').getBoundingClientRect().top`;

/**
 * Chrome's old `window.find()` reveals nothing inside an `overflow: hidden`
 * box: not the body, not the window. That is the platform, and this is the
 * page that says so: the same pinned body, with no engine anywhere near it.
 * (The find bar is another path, a user scroll of the window, and the protocol
 * cannot press Ctrl+F: that one is checked by hand, in a Chrome with a head.)
 * Pinned as the engine pins it: sticky, or fixed as it is in WebKit.
 */
async function chromeRevealsInAPinnedBody(cdp, position) {
	const tab = await openTab(cdp);
	const filler = (n) => `<p style="height:400px">filler</p>`.repeat(n);
	await tab.write(
		`<!doctype html><html style="height:6000px;overflow:auto"><body style="margin:0;position:${position};top:0;left:0;right:0;height:100vh;overflow:hidden">${filler(10)}<p id="needle">needle</p>${filler(3)}</body></html>`
	);
	await tab.evaluate(`window.find('needle')`);
	await tab.frames(3);
	const top = await tab.evaluate(topOf('needle'));
	await tab.close();
	return top >= 0 && top < 800;
}

// ── the checks ──────────────────────────────────────────────────────────────

/**
 * WebKit's name for itself, in Chrome: what the engine pins the body by, so
 * the same checks drive the fixed pin it gives Safari and every browser on iOS.
 */
const AS_WEBKIT = `Object.defineProperty(Navigator.prototype, 'vendor', { get: () => 'Apple Computer, Inc.' })`;

async function drive(cdp, label, url, platformReveals, { webkit = false } = {}) {
	const tab = await openTab(cdp);
	if (webkit) await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: AS_WEBKIT });
	const pin = webkit ? 'fixed' : 'sticky';
	const results = [];
	const check = (name, pass, detail = '') => {
		results.push(pass);
		console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
	};
	const state = () => tab.evaluate(STATE);
	/** The window and the body agree about where the page is. */
	const agrees = (s) => near(wrap(s.scrollY, s.period), s.place);
	/** Put the page at a place along the lap, as the browser would: by scrolling the window. */
	const scrollToPlace = async (place) => {
		await tab.evaluate(`window.scrollBy(0, ${place} - document.body.scrollTop)`);
		await tab.frames(3);
	};

	console.log(`\n${label}`);
	await tab.go(url);

	// The pin, and the root as the runway.
	let s = await state();
	const pinned = await tab.evaluate(`(() => {
		const body = getComputedStyle(document.body);
		return {
			position: body.position,
			overflowY: body.overflowY,
			priority: document.body.style.getPropertyPriority('position'),
			top: document.body.getBoundingClientRect().top,
			width: document.body.getBoundingClientRect().width,
			screen: document.documentElement.clientWidth,
			runway: !!document.querySelector('[data-runway]')
		};
	})()`);
	check(
		`the body is pinned: ${pin}, hidden, and important about it`,
		pinned.position === pin && pinned.overflowY === 'hidden' && pinned.priority === 'important'
	);
	check(
		'it sits at the top of the screen, as wide as it',
		pinned.top === 0 && pinned.width === pinned.screen,
		`${pinned.width} of ${pinned.screen}`
	);
	check(
		'there is no runway element: the root is a million px tall, in an even number of laps',
		!pinned.runway &&
			near(s.rootHeight, s.laps * s.period) &&
			s.laps % 2 === 0 &&
			s.rootHeight >= RUNWAY_PX &&
			(s.laps === 4 || (s.laps - 2) * s.period < RUNWAY_PX),
		`root ${s.rootHeight}, ${s.laps} laps of ${s.period}`
	);
	check(
		'the lap is what the body scrolls, and the seam is one screen of it',
		s.period === s.lap && s.seam === s.screen,
		`lap ${s.lap}, seam ${s.seam}, screen ${s.screen}`
	);
	check(
		'a cold load lands by the middle of the runway, at the start of the lap',
		Math.abs(s.scrollY - middle(s)) <= slack(s) &&
			near(wrap(s.scrollY, s.period), 0) &&
			s.place === 0,
		`scrollY ${s.scrollY}, middle ${middle(s)}, place ${s.place}`
	);
	await tab.shot(`${label.replace(/\W+/g, '-')}-top.png`);

	// Wheel rolls: three laps down and four back, sampled every frame, as it is
	// painted: after all of that frame's callbacks, since an engine that wakes
	// from rest asks for its frame after whoever asked before it.
	await tab.evaluate(`(() => {
		window.__samples = [];
		window.__sampling = true;
		const sample = () =>
			__sampling &&
			setTimeout(() => {
				__samples.push([scrollY, document.body.scrollTop]);
				requestAnimationFrame(sample);
			});
		requestAnimationFrame(sample);
	})()`);
	const lap = s.period;
	let travelled = 0;
	const roll = async (notches, px) => {
		for (let i = 0; i < notches; i++) {
			await tab.wheel(px);
			travelled += px;
			await tab.frames(1);
		}
		await tab.frames(3);
	};
	await roll(90, 240);
	s = await state();
	const samples = await tab.evaluate('window.__samples');
	const worst = samples.reduce((most, [y, place]) => {
		const off = Math.abs(wrap(y, lap) - place);
		return Math.max(most, Math.min(off, lap - off));
	}, 0);
	check(
		'every frame, the body is drawn where the window is, folded',
		worst <= 1,
		`worst ${worst.toFixed(2)}px in ${samples.length} frames`
	);
	check(
		'no travel is lost across laps',
		near(s.place, wrap(travelled, lap)),
		`${(travelled / lap).toFixed(2)} laps, place ${s.place}`
	);
	const offsets = samples.map(([y]) => y);
	check(
		'the window is never clamped at an end of the runway',
		Math.min(...offsets) > 0 && Math.max(...offsets) < s.max,
		`${Math.min(...offsets)} to ${Math.max(...offsets)} of ${s.max}`
	);
	const rolled = s.scrollY;
	await tab.rest();
	s = await state();
	check(
		'at rest inside the slack, the window is left where it is: nothing is written',
		s.scrollY === rolled &&
			Math.abs(s.scrollY - middle(s)) <= slack(s) &&
			near(s.place, wrap(travelled, lap)),
		`scrollY ${rolled} then ${s.scrollY}`
	);
	// Out past the slack, a screen short of a jump a frame, then rest.
	const out = await tab.evaluate(`new Promise((done) => {
		let n = 0;
		const step = () => {
			scrollBy(0, innerHeight * 0.9);
			if (++n < ${Math.ceil((slack(s) + lap) / (s.inner * 0.9))}) requestAnimationFrame(step);
			else requestAnimationFrame(() => done(scrollY));
		};
		requestAnimationFrame(step);
	})`);
	const far = await state();
	await tab.rest();
	s = await state();
	check(
		'past it, at rest it is re-centered, by whole laps: the page has not moved',
		Math.abs(out - middle(s)) > slack(s) &&
			Math.abs(s.scrollY - middle(s)) <= lap / 2 + 1 &&
			near(s.place, far.place) &&
			agrees(s),
		`scrollY ${out} then ${s.scrollY}, middle ${middle(s)}`
	);
	// Counted from here on, as the wheel's travel was.
	travelled = s.place;
	// Frames asked for over half a second of stillness, by anything at all: the
	// engine, the probe, the page. The sampler above is stopped first, and it
	// asks for one more frame to see that it has been.
	await tab.evaluate('window.__sampling = false');
	await tab.frames(2);
	const asked = await tab.evaluate(`new Promise((done) => {
		const raf = window.requestAnimationFrame;
		let n = 0;
		window.requestAnimationFrame = (fn) => (n++, raf(fn));
		setTimeout(() => ((window.requestAnimationFrame = raf), done(n)), 500);
	})`);
	check('and still, nothing asks for a frame', asked === 0, `${asked} in 500ms`);
	const readout = await tab.evaluate(
		`document.querySelector('.runway-probe .readout').textContent`
	);
	check(
		'the probe shows where the page came to rest',
		parseInt(readout, 10) === Math.round((s.place / s.screen) * 100),
		readout
	);
	await roll(120, -240);
	s = await state();
	check('and back up past the start, the same', near(s.place, wrap(travelled, lap)));

	// A nav button glides to its section: the body is drawn somewhere new frame
	// after frame, and the window is left alone until the page has landed, then
	// put under it. Sampled after each frame's callbacks, the engine's first.
	await tab.rest();
	const glide = await tab.evaluate(`new Promise((done) => {
		const from = scrollY;
		const places = [];
		let windowMovedAt = -1;
		const sample = () => {
			places.push(document.body.scrollTop);
			if (windowMovedAt < 0 && scrollY !== from) windowMovedAt = places.length - 1;
			if (places.length < 100) requestAnimationFrame(sample);
			else done({ places, windowMovedAt });
		};
		document.querySelector('[data-to="contact"]').click();
		requestAnimationFrame(sample);
	})`);
	const moves = glide.places.filter((place, i) => i > 0 && place !== glide.places[i - 1]);
	const lastMove = glide.places.findLastIndex((place, i) => i > 0 && place !== glide.places[i - 1]);
	check(
		'a nav button glides there, a frame at a time',
		moves.length >= 20,
		`${moves.length} frames`
	);
	check(
		'and the window is left alone until the page has landed',
		glide.windowMovedAt > lastMove,
		`last move at ${lastMove}, window at ${glide.windowMovedAt}`
	);
	await tab.rest();
	s = await state();
	check(
		'it lands on its section, with the window under it',
		near(await tab.evaluate(topOf('contact')), 0) && agrees(s)
	);
	const followed = await tab.evaluate(
		`document.querySelector('.runway-probe .readout').textContent`
	);
	check(
		'and the probe followed it there',
		parseInt(followed, 10) === Math.round((s.place / s.screen) * 100),
		followed
	);

	// A band of the probe's fold, clicked, glides the page to its section as the
	// nav does, and is the band lit where it lands. Pressed by coordinates, with
	// the protocol's own mouse, which moves nothing into view first.
	const FOLD = `.runway-probe .heads + .track`;
	const bandOf = (id) =>
		tab.evaluate(`(() => {
			const band = [...document.querySelectorAll('${FOLD} .band')].find((b) => b.textContent === '${id}');
			const rect = band.getBoundingClientRect();
			return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
		})()`);
	const press = async ({ x, y }) => {
		for (const type of ['mousePressed', 'mouseReleased'])
			await tab.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
	};
	const lit = () => tab.evaluate(`document.querySelector('${FOLD} .band--live').textContent`);
	await tab.rest();
	const focused = `document.querySelector('[data-to="work"]')`;
	await tab.evaluate(`${focused}.focus({ preventScroll: true })`);
	const pressedAt = (await state()).place;
	await press(await bandOf('services'));
	const kept = await tab.evaluate(`document.activeElement === ${focused}`);
	await tab.frames(6);
	const underWay = (await state()).place;
	await sleep(1000);
	await tab.rest();
	s = await state();
	check(
		"a band of the probe's, clicked, glides the page to its section",
		!near(underWay, pressedAt) &&
			!near(underWay, s.place) &&
			near(await tab.evaluate(topOf('services')), 0) &&
			agrees(s),
		`from ${pressedAt} by ${underWay} to ${s.place}`
	);
	const landedOn = await lit();
	check('and that band is the one lit', landedOn === 'services', landedOn);
	check('and the focus is where it was before the press', kept);
	const over = await bandOf('work');
	await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: over.x, y: over.y });
	await sleep(400);
	const tint = await tab.evaluate(`(() => {
		const tags = [...document.querySelectorAll('${FOLD} .tag')];
		const color = (label) => getComputedStyle(tags.find((tag) => tag.textContent === label)).color;
		return { hovered: color('work'), lit: color('services'), other: color('studio') };
	})()`);
	await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 600, y: 400 });
	check(
		"hovered, a band's tag takes the lit band's color",
		tint.hovered === tint.lit && tint.other !== tint.lit,
		`${tint.hovered}, lit ${tint.lit}`
	);
	await tab.send('Emulation.setEmulatedMedia', {
		features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
	});
	await press(await bandOf('contact'));
	await tab.frames(2);
	check(
		'and where less motion is asked for, a band clicked cuts there',
		near(await tab.evaluate(topOf('contact')), 0)
	);
	await tab.send('Emulation.setEmulatedMedia', { features: [] });

	// Sticky and fixed, which a page moved by a transform cannot have.
	const work = await tab.evaluate(`(() => {
		const lapTop = ${topOf('lap')};
		return {
			top: ${topOf('work')} - lapTop,
			sticksAt: parseFloat(getComputedStyle(document.querySelector('.pinline')).top),
			nav: document.querySelector('.nav').getBoundingClientRect().height
		};
	})()`);
	const stuck = [];
	for (const into of [200, 500, 900]) {
		await scrollToPlace(work.top + into);
		stuck.push(
			await tab.evaluate(`({
				label: document.querySelector('.pinline').getBoundingClientRect().top,
				nav: document.querySelector('.nav').getBoundingClientRect().top
			})`)
		);
	}
	check(
		'position: sticky holds while its section goes by',
		stuck.every((at) => near(at.label, work.sticksAt, 0.5)),
		stuck.map((at) => at.label).join(', ')
	);
	check(
		'position: fixed stays on the screen',
		stuck.every((at) => at.nav === 0)
	);
	check('the sticky label sits flush under the nav', work.sticksAt === work.nav);
	await tab.shot(`${label.replace(/\W+/g, '-')}-sticky.png`);

	// A reload, before anything is added to the page: the lap must be the same
	// lap. Several, and every one of them: the browser restores its offset at no
	// fixed moment (before the fonts or after, on the page's first frame or
	// later), and the one order the engine got wrong turned up one time in three.
	await tab.rest();
	let before = await state();
	const landings = [];
	for (let i = 0; i < 6; i++) {
		await tab.reload();
		landings.push(await state());
	}
	check(
		'a reload mid-lap lands on the same picture, every time',
		landings.every(
			(at) =>
				near(at.place, before.place) &&
				agrees(at) &&
				Math.abs(at.scrollY - middle(at)) <= slack(at) + 1
		),
		`place ${before.place}, then ${landings.map((at) => at.place).join(', ')}`
	);

	// The lap is the page, pixel for pixel: what the browser's own arithmetic needs.
	before = await state();
	await tab.evaluate('window.scrollBy(0, innerHeight)');
	await tab.frames(3);
	s = await state();
	check(
		'a jump of one screen of window is one screen of page',
		near(wrap(s.place - before.place, s.period), before.inner),
		`moved ${wrap(s.place - before.place, s.period)}`
	);

	// The browser scrolls the body itself, and the loop goes where it went.
	await tab.evaluate(`document.getElementById('contact').scrollIntoView()`);
	await tab.frames(4);
	s = await state();
	check(
		'scrollIntoView is followed: the window agrees with the page',
		agrees(s) && near(await tab.evaluate(topOf('contact')), 0)
	);
	await tab.rest();
	const settled = await state();
	check(
		'and it is still there at rest',
		near(settled.place, s.place) &&
			Math.abs(settled.scrollY - middle(settled)) <= slack(settled) + 1
	);
	await tab.evaluate(`(() => {
		const link = document.createElement('a');
		link.href = '#studio';
		link.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
		document.body.append(link);
		link.click();
	})()`);
	await tab.frames(4);
	s = await state();
	check(
		'a #hash link lands on its section',
		agrees(s) && near(await tab.evaluate(topOf('studio')), 0)
	);
	await tab.evaluate(`(() => {
		const field = document.createElement('input');
		field.id = 'field';
		field.style.cssText = 'display:block;margin:40px';
		document.getElementById('services').append(field);
	})()`);
	await tab.rest();
	await tab.evaluate(`document.getElementById('field').focus()`);
	await tab.frames(4);
	s = await state();
	const field = await tab.evaluate(`(() => {
		const rect = document.getElementById('field').getBoundingClientRect();
		return { top: rect.top, bottom: rect.bottom };
	})()`);
	check(
		'focus shows a field, and the window follows',
		field.top >= 0 && field.bottom <= s.inner && agrees(s)
	);

	// `window.find`: held to what Chrome does without the engine, and no more.
	await scrollToPlace(0);
	await tab.evaluate(`window.find('Northwind')`);
	await tab.frames(4);
	const match = await tab.evaluate(`(() => {
		const selection = getSelection();
		return selection.rangeCount ? selection.getRangeAt(0).getBoundingClientRect().top : null;
	})()`);
	const revealed = match !== null && match >= 0 && match < 800;
	if (revealed || platformReveals) check('window.find shows its match', revealed);
	else
		console.log('  NOTE  window.find shows nothing in a pinned body, with or without the engine');
	await tab.evaluate('getSelection().removeAllRanges()');

	// The lap changes while nothing is moving: applied at rest, and the pixel kept.
	await scrollToPlace(1500);
	await tab.rest();
	before = await state();
	await tab.evaluate(`(() => {
		const more = document.createElement('div');
		more.style.height = '640px';
		document.getElementById('contact').append(more);
	})()`);
	await tab.rest();
	await tab.frames(2);
	s = await state();
	check(
		'content that grows lengthens the lap, and the runway with it',
		near(s.period, before.period + 640) && near(s.rootHeight, s.laps * s.period),
		`lap ${before.period} then ${s.period}`
	);
	check('and the page does not move for it', near(s.place, before.place) && agrees(s));

	// The browser carries the page to its top, as the iOS status-bar tap does:
	// a smooth scroll of the window to 0, from the middle of the runway, laps
	// a frame. A write on the way would stop the browser's scroll wherever it
	// had got to, so the engine's first write to the window, the cut, comes
	// once it is at 0, and the page lands on the start of the lap. Every write
	// is noted with the offset it was made at, until the window has been still
	// for a while.
	await scrollToPlace(1500);
	await tab.rest();
	const carried = await tab.evaluate(`new Promise((done) => {
		const write = window.scrollTo;
		const writes = [];
		window.scrollTo = function (...args) {
			writes.push(scrollY);
			return write.apply(this, args);
		};
		const from = scrollY;
		let last = NaN;
		let still = 0;
		let frames = 0;
		const sample = () =>
			setTimeout(() => {
				still = scrollY === last ? still + 1 : 0;
				last = scrollY;
				if (still < 20 && ++frames < 600) requestAnimationFrame(sample);
				else {
					window.scrollTo = write;
					done({ from, writes, frames });
				}
			});
		write.call(window, { top: 0, behavior: 'smooth' });
		requestAnimationFrame(sample);
	})`);
	s = await state();
	check(
		'carried to the top, the window is written nothing on the way down',
		carried.writes.length > 0 && carried.writes[0] <= 0,
		`from ${carried.from}, writes at ${carried.writes.join(', ') || 'none'}`
	);
	check(
		'and lands on the start of the lap, by the middle of the runway',
		s.place === 0 && agrees(s) && Math.abs(s.scrollY - middle(s)) <= slack(s),
		`place ${s.place}, scrollY ${s.scrollY}`
	);

	await tab.close();
	return results;
}

// ── stand it up, run it, take it down ───────────────────────────────────────

if (!existsSync(join(demo, 'node_modules/.bin/vite'))) {
	console.error('the demo has no vite: run `pnpm install` first');
	process.exit(1);
}
if (!args.includes('--no-build')) {
	console.log('building the library and the demo');
	sh('pnpm', ['build']);
	sh('pnpm', ['--dir', 'examples/vanilla', 'bundle']);
}
const built = join(demo, 'loop-demo.html');
if (!existsSync(built)) {
	console.error('no loop-demo.html: run without --no-build');
	process.exit(1);
}

const chrome = findChrome();
const profile = mkdtempSync(join(tmpdir(), 'runway-e2e-'));
const port = await freePort();
const started = [];
const gone = (child) =>
	new Promise((done) => (child.exitCode === null ? child.once('exit', done) : done()));
/**
 * Both children, and then the profile: Chrome goes on writing to it while it
 * shuts down, and its helpers for a moment after, so the removal waits for the
 * exit and tries again if it must. Never the reason a run fails: what is left
 * behind is a temporary directory, and the result has already been worked out.
 */
async function takeDown() {
	for (const child of started) child.kill();
	await Promise.all(started.map(gone));
	try {
		rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
	} catch {
		console.error(`could not remove ${profile}`);
	}
}
process.on('SIGINT', () => takeDown().finally(() => process.exit(130)));

let failed = 0;
let total = 0;
try {
	started.push(
		spawn(
			join(demo, 'node_modules/.bin/vite'),
			['--port', String(port), '--strictPort', '--host', '127.0.0.1'],
			{ cwd: demo, stdio: 'ignore' }
		)
	);
	started.push(
		spawn(
			chrome,
			[
				'--headless=new',
				// Any free port: Chrome writes the one it took into its profile.
				'--remote-debugging-port=0',
				`--user-data-dir=${profile}`,
				'--no-first-run',
				'--no-default-browser-check',
				'--window-size=1200,800',
				'about:blank'
			],
			{ stdio: 'ignore' }
		)
	);
	const server = `http://127.0.0.1:${port}/`;
	await until('vite', async () => (await fetch(server)).ok);
	const debugPort = await until("Chrome's debugging port", () => {
		const file = join(profile, 'DevToolsActivePort');
		return existsSync(file) && readFileSync(file, 'utf8').split('\n')[0];
	});
	const cdp = `http://127.0.0.1:${debugPort}`;
	await until('Chrome', async () => (await fetch(`${cdp}/json/version`)).ok);

	const reveals = {
		sticky: await chromeRevealsInAPinnedBody(cdp, 'sticky'),
		fixed: await chromeRevealsInAPinnedBody(cdp, 'fixed')
	};
	for (const [label, url, webkit] of [
		['dev server', server, false],
		['built file', pathToFileURL(built).href, false],
		["dev server, with WebKit's fixed pin", server, true]
	]) {
		const platformReveals = reveals[webkit ? 'fixed' : 'sticky'];
		const results = await drive(cdp, label, url, platformReveals, { webkit });
		total += results.length;
		failed += results.filter((pass) => !pass).length;
	}
} catch (error) {
	console.error(`\n${error.stack ?? error}`);
	failed += 1;
	total += 1;
} finally {
	await takeDown();
}

console.log(`\n${total - failed}/${total} passed`);
if (shots) console.log(`screenshots in ${shots}`);
process.exit(failed ? 1 : 0);
