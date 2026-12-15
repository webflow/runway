import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LAP_VH, LOOPS, RUNWAY_PX } from '../src/loop';

// What the package tells an integrating agent has to stay true: the guide
// loads, every link, path, export, option and number it names is real, and no
// prompt is shown before it has been run.

interface Prompt {
	id: string;
	title: string;
	text: string;
	proven: string | null;
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const skill = join(root, 'skills', 'runway-scroll');
const read = (...path: string[]) => readFileSync(join(...path), 'utf8');

const pkg = JSON.parse(read(root, 'package.json')) as {
	name: string;
	version: string;
	files: string[];
	exports: Record<string, string | Record<string, string>>;
};
const readme = read(root, 'README.md');
const prompts = (JSON.parse(read(skill, 'assets', 'prompts.json')) as { prompts: Prompt[] })
	.prompts;
const snippet = read(skill, 'assets', 'agents-snippet.md');

const markdown = [
	'SKILL.md',
	...readdirSync(join(skill, 'references'))
		.filter((file) => file.endsWith('.md'))
		.map((file) => join('references', file)),
	join('assets', 'agents-snippet.md')
];
const main = read(skill, 'SKILL.md');
const guide = [...markdown.map((file) => read(skill, file)), ...prompts.map((p) => p.text)].join(
	'\n'
);

const [, frontmatter = '', body = ''] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(main) ?? [];
const field = (name: string) =>
	(new RegExp(`^\\s*${name}: (.*)$`, 'm').exec(frontmatter)?.[1] ?? '').replace(
		/^(['"])(.*)\1$/,
		'$2'
	);

/** A heading's anchor, as GitHub and most renderers make it. */
const slug = (heading: string) =>
	heading
		.toLowerCase()
		.replace(/[^\w\s-]/g, '')
		.trim()
		.replace(/\s+/g, '-');
const anchors = (text: string) =>
	[...text.matchAll(/^#{1,6} (.+)$/gm)].map((m) => slug(m[1]!.replace(/`/g, '')));

/** Every file under a folder, as paths relative to the repository. */
const walk = (dir: string): string[] =>
	readdirSync(join(root, dir)).flatMap((name) => {
		const path = join(dir, name);
		return statSync(join(root, path)).isDirectory() ? walk(path) : [path];
	});

/** The source behind a package entry: `@webflow/runway-scroll/probe` is `src/probe.ts`. */
function load(specifier: string): Promise<Record<string, unknown>> {
	const name =
		specifier === '@webflow/runway-scroll'
			? 'index'
			: specifier.slice('@webflow/runway-scroll/'.length);
	return import(join(root, 'src', `${name}.ts`)) as Promise<Record<string, unknown>>;
}

/** The fields of an interface in the source, by name. */
function fieldsOf(source: string, name: string): string[] {
	const [, members = ''] = new RegExp(`interface ${name} \\{([\\s\\S]*?)\\n\\}`).exec(source) ?? [];
	const fields = [...members.matchAll(/^\t(\w+)\??:/gm)].map((m) => m[1]!);
	expect(fields.length, name).toBeGreaterThan(0);
	return fields;
}

/** The code in the fenced blocks of a Markdown file, for the languages given. */
const fences = (text: string, langs: string[]) =>
	[...text.matchAll(/^[ \t]*```(\w*)\n([\s\S]*?)^[ \t]*```$/gm)]
		.filter((m) => langs.includes(m[1]!))
		.map((m) => m[2]!);

/** At `i`, a string, a template literal or a comment starts. */
const opens = (code: string, i: number) =>
	code[i] === "'" ||
	code[i] === '"' ||
	code[i] === '`' ||
	(code[i] === '/' && (code[i + 1] === '/' || code[i + 1] === '*'));

/** From the start of a string, a template literal or a comment, the index of its last character. */
function skip(code: string, i: number): number {
	if (code[i] === '/' && code[i + 1] === '/') {
		const end = code.indexOf('\n', i);
		return end === -1 ? code.length - 1 : end - 1;
	}
	if (code[i] === '/') return code.indexOf('*/', i + 2) + 1;
	for (let j = i + 1; j < code.length; j++) {
		if (code[j] === '\\') j++;
		else if (code[j] === code[i]) return j;
	}
	return code.length - 1;
}

/** From the index of an opening bracket, the index of the one that closes it, or -1. */
function close(code: string, open: number): number {
	let depth = 0;
	for (let i = open; i < code.length; i++) {
		if (opens(code, i)) i = skip(code, i);
		else if ('({['.includes(code[i]!)) depth++;
		else if (')}]'.includes(code[i]!) && --depth === 0) return i;
	}
	return -1;
}

/** The keys an object literal sets at its first level, from the index of its `{`. */
function keysAt(code: string, open: number): string[] {
	const end = close(code, open);
	expect(end, code.slice(open, open + 60)).toBeGreaterThan(open);
	const keys: string[] = [];
	let start = open + 1;
	for (let i = open + 1; i <= end; i++) {
		if (i < end && opens(code, i)) i = skip(code, i);
		else if (i < end && '({['.includes(code[i]!)) i = close(code, i);
		else if (code[i] === ',' || i === end) {
			const part = code
				.slice(start, i)
				.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '')
				.trim();
			if (part) keys.push(/^(\.\.\.)?[\w$]+/.exec(part)?.[0] ?? part);
			start = i + 1;
		}
	}
	return keys;
}

/** The keys of each object literal handed straight to a call, e.g. `new RunwayScroll(`. */
function objectsIn(code: string, call: RegExp): string[][] {
	const found: string[][] = [];
	for (const m of code.matchAll(new RegExp(call.source, 'g'))) {
		const open = m.index! + m[0].length - 1;
		const end = close(code, open);
		for (let i = open + 1; i < end; i++) {
			if (opens(code, i)) i = skip(code, i);
			else if (code[i] === '{') {
				found.push(keysAt(code, i));
				i = close(code, i);
			} else if ('(['.includes(code[i]!)) i = close(code, i);
		}
	}
	return found;
}

describe('SKILL.md', () => {
	it('has frontmatter any YAML loader reads', () => {
		const lines = frontmatter.split('\n').filter((line) => line.trim());
		expect(lines.length).toBeGreaterThan(0);
		for (const line of lines) {
			const [, value] = /^\s*[\w-]+:(?: (.*))?$/.exec(line) ?? [];
			expect(/^\s*[\w-]+:(?: .*)?$/.test(line), line).toBe(true);
			// An unquoted value ends at ": " or " #", or fails to parse.
			if (value && !/^['"]/.test(value)) expect(value, line).not.toMatch(/: | #|^[[{>|*&!%@`]/);
		}
	});

	it('has the fields the Agent Skills spec asks for', () => {
		expect(field('name')).toBe('runway-scroll');
		expect(field('name')).toBe(pkg.name.split('/').pop());
		expect(skill.split(sep).at(-1)).toBe(field('name'));
		expect(field('description').length).toBeGreaterThan(0);
		expect(field('description').length).toBeLessThanOrEqual(1024);
	});

	it('names the version of the library it was written for', () => {
		expect(field('library')).toBe(pkg.name);
		expect(field('library-version')).toBe(pkg.version);
	});

	it('stays short enough to be read whole', () => {
		expect(body.split('\n').length).toBeLessThan(500);
	});

	it('ships in the package', () => {
		expect(pkg.files).toContain('skills');
	});
});

describe('the guide', () => {
	it.each(markdown)('%s links to files and sections that exist, inside the guide', (file) => {
		const text = read(skill, file);
		const links = [...text.matchAll(/\]\(([^)\s]+)\)/g)]
			.map((m) => m[1]!)
			.filter((href) => !/^[a-z]+:/.test(href));

		for (const href of links) {
			const [path = '', anchor] = href.split('#');
			const target = path ? resolve(skill, dirname(file), path) : join(skill, file);

			expect(
				relative(skill, target).startsWith('..'),
				`${file} links out of the guide: ${href}`
			).toBe(false);
			expect(existsSync(target), `${file} links to ${href}`).toBe(true);
			if (anchor)
				expect(anchors(readFileSync(target, 'utf8')), `${file} links to ${href}`).toContain(anchor);
		}
	});

	it('names only files the package ships', () => {
		const built = new Set(
			Object.values(pkg.exports).flatMap((entry) =>
				typeof entry === 'string' ? [entry] : Object.values(entry)
			)
		);
		const paths = new Set(
			[
				...`${guide}\n${readme}`.matchAll(/node_modules\/@webflow\/runway-scroll\/([\w./-]*[\w/])/g)
			].map((m) => m[1]!)
		);
		expect(paths.size).toBeGreaterThan(0);

		for (const path of paths) {
			const shipped =
				path === 'README.md' ||
				pkg.files.some(
					(entry) =>
						entry === path ||
						path.startsWith(`${entry}/`) ||
						// A folder, some of whose files ship.
						(path.endsWith('/') && entry.startsWith(path))
				);
			expect(shipped, `${path} is in package.json "files"`).toBe(true);

			if (path.startsWith('dist/')) expect(built, path).toContain(`./${path}`);
			else expect(existsSync(join(root, path)), path).toBe(true);
		}
	});

	it('imports what the entries export', async () => {
		const imports = [
			...`${guide}\n${readme}`.matchAll(
				/import \{([^}]+)\} from '(@webflow\/runway-scroll(?:\/[a-z]+)?)'/g
			)
		];
		expect(imports.length).toBeGreaterThan(0);

		for (const [, names, specifier] of imports) {
			const entry = await load(specifier!);
			for (const name of names!.split(',').map((n) => n.trim()))
				expect(entry, `${name} from ${specifier}`).toHaveProperty(name);
		}
	});

	it('gives only the options the types have', () => {
		const runway = read(root, 'src', 'runway.ts');
		const probe = read(root, 'src', 'probe.ts');
		const options = fieldsOf(runway, 'RunwayOptions');
		const glide = fieldsOf(runway, 'Glide');
		const probeOptions = fieldsOf(probe, 'ProbeOptions');
		const engineOptions = fieldsOf(read(root, 'src', 'engine.ts'), 'EngineOptions');

		const code = [...markdown.map((file) => read(skill, file)), readme]
			.flatMap((text) => fences(text, ['js', 'ts']))
			.join('\n');
		const checks: [RegExp, string[], string][] = [
			[/new RunwayScroll\(/, options, 'RunwayOptions'],
			[/new RunwayEngine\(/, engineOptions, 'EngineOptions'],
			[/mountProbe\(/, probeOptions, 'ProbeOptions'],
			[/\b(?:runway|engine)\.scrollTo(?:Px)?\(/, glide, 'Glide']
		];

		for (const [call, fields, type] of checks) {
			const objects = objectsIn(code, call);
			expect(objects.length, type).toBeGreaterThan(0);
			for (const keys of objects)
				for (const key of keys) expect(fields, `${key} in ${type}`).toContain(key);
		}
	});

	it('quotes the numbers the library uses', () => {
		const words = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

		expect(guide).toContain(`${LAP_VH} loop-vh`);
		expect(guide).toContain(`${words[LAP_VH / 100]} screens`);
		// The runway's length, said as the library keeps it.
		const million = { 1_000_000: 'a million' }[RUNWAY_PX];
		expect(guide).toContain(`runway ${million} pixels`);
		for (const [phrase, count] of guide.matchAll(
			/\brunway ([\w ]+?) (?:pixels|px) (?:tall|long)\b/g
		))
			expect(count, phrase).toBe(million);
		// The probe's column is the runway in as many bands as its fewest laps: quarters.
		expect(LOOPS).toBe(4);
		expect(guide).toContain('the whole runway in quarters');
		// A number of loop-vh said of a lap is the lap's.
		for (const m of guide.matchAll(/\b(\d+) loop-vh\b/g))
			if (/\blap\b[^.]*$/.test(guide.slice(Math.max(0, m.index! - 40), m.index)))
				expect(Number(m[1]), m[0]).toBe(LAP_VH);

		// The probe's readout: which of the runway's laps the scroller is on, of an even count.
		for (const [readout, on, laps] of guide.matchAll(/\d+vh · \w+ · (\d+)\/(\d+)/g)) {
			expect(Number(laps) % 2, readout).toBe(0);
			expect(Number(on), readout).toBeLessThanOrEqual(Number(laps));
		}

		// Whatever the guide says in milliseconds is a time the engine or the probe keeps.
		const times = new Set(
			[read(root, 'src', 'core.ts'), read(root, 'src', 'probe.ts')].flatMap((source) =>
				[...source.matchAll(/^const \w+_MS = (\d+);$/gm)].map((m) => Number(m[1]))
			)
		);
		expect(times.size).toBeGreaterThan(0);
		for (const [phrase, ms] of guide.matchAll(/\b(\d+) ms\b/g))
			expect(times, phrase).toContain(Number(ms));
	});

	// npm has the family's packages under @webflow/ only, and anyone can publish the short names: an
	// agent sent to one could install someone else's. The doc comments in src/ ship too.
	it('names the packages under their scope', () => {
		const short = '(?:pjax-max|scrubreel|runway-scroll|viewlines|gridstone)';
		const unscoped = new RegExp(
			[
				`\\b(?:from|import|require)\\s*\\(?\\s*['"\`]${short}(?=['"\`/])`,
				`\\b(?:npm|pnpm|yarn|bun) (?:i|install|add)\\b[^\\n\`;,]*?\\s${short}(?![\\w/-])`,
				`(?:unpkg\\.com|jsdelivr\\.net/npm|esm\\.sh|node_modules)/${short}(?![\\w-])`,
				`(?<![\\w/@.-])${short}/\\w+`
			].join('|'),
			'g'
		);
		const files = [
			...walk(join('skills', 'runway-scroll')),
			...walk('src').filter((file) => !file.endsWith('.test.ts')),
			'README.md',
			'AGENTS.md'
		];
		for (const file of files) expect(read(root, file).match(unscoped), file).toBeNull();
	});

	// runway-scroll needs no GSAP, so nothing it ships names it, nor any release that isn't out but
	// its own.
	it('names no GSAP, and no prerelease but its own', () => {
		const files = [
			...walk(join('skills', 'runway-scroll')),
			'README.md',
			...(existsSync(join(root, 'AGENTS.md')) ? ['AGENTS.md'] : [])
		];
		for (const file of files) {
			const text = read(root, file);
			expect(text, file).not.toMatch(/gsap/i);
			for (const [named] of text.matchAll(/\b\d+\.\d+\.\d+-[0-9a-z][\w.-]*/gi))
				expect(named, `${file}: ${named}`).toBe(pkg.version);
		}
	});
});

describe('prompts.json', () => {
	it('has an id, a title and a text for each prompt', () => {
		expect(prompts.length).toBeGreaterThan(0);
		expect(new Set(prompts.map((p) => p.id)).size).toBe(prompts.length);
		for (const prompt of prompts) {
			expect(prompt.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
			expect(prompt.title.length).toBeGreaterThan(0);
			expect(prompt.text.length).toBeGreaterThan(0);
			// The docs site's origin is the one thing a prompt may leave open.
			for (const placeholder of prompt.text.match(/\{[^}]*\}/g) ?? [])
				expect(placeholder, prompt.id).toBe('{docs}');
		}
	});

	it('dates a prompt only once it has been run', () => {
		for (const prompt of prompts)
			if (prompt.proven !== null) expect(prompt.proven, prompt.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
	});

	it('points every prompt at the guide', () => {
		for (const prompt of prompts)
			expect(prompt.text, prompt.id).toContain(
				'node_modules/@webflow/runway-scroll/skills/runway-scroll/'
			);
	});

	it('names the package to install, where it says to install', () => {
		const installing = prompts.filter((p) => p.text.includes("isn't installed"));
		expect(installing.length).toBeGreaterThan(0);
		for (const prompt of installing)
			expect(prompt.text, prompt.id).toContain(`isn't installed, install ${pkg.name}.`);
	});

	// The runs that prove a prompt: evals/.
	it('is what evals/evals.json runs, word for word around what the person fills in', () => {
		const { evals } = JSON.parse(read(root, 'evals', 'evals.json')) as {
			evals: { name: string; prompt_id: string; prompt: string; site: string }[];
		};
		expect(evals.length).toBeGreaterThan(0);

		for (const run of evals) {
			const shipped = prompts.find((p) => p.id === run.prompt_id);
			expect(shipped, `${run.name} runs a prompt that ships`).toBeDefined();

			// The text between the [brackets] a person replaces, in order.
			let from = 0;
			for (const part of shipped!.text.split(/\[[^\]]*\]/)) {
				const at = run.prompt.indexOf(part, from);
				expect(at, `${run.name}: "${part.slice(0, 60)}…"`).toBeGreaterThanOrEqual(from);
				from = at + part.length;
			}
			// And the brackets themselves are filled in.
			expect(run.prompt, run.name).not.toMatch(/\[[^\]]*\]/);
			expect(existsSync(join(root, 'evals', run.site, 'index.html')), run.site).toBe(true);
		}

		// Every prompt that ships has a run that can prove it.
		for (const prompt of prompts)
			expect(
				evals.map((run) => run.prompt_id),
				prompt.id
			).toContain(prompt.id);
	});
});

describe('README.md', () => {
	it('shows only prompts that have been run, word for word', () => {
		const shown = [...readme.matchAll(/^> (.+)$/gm)].map((m) => m[1]!);
		const proven = prompts.filter((p) => p.proven !== null).map((p) => p.text);

		for (const text of shown) expect(proven, 'a proven prompt in the README').toContain(text);
		for (const prompt of prompts.filter((p) => p.proven === null)) {
			const opening = prompt.text.split(/(?<=[.:]) /)[0]!;
			expect(readme, prompt.id).not.toContain(opening);
		}
	});

	it('points at the guide', () => {
		expect(readme).toContain('node_modules/@webflow/runway-scroll/skills/runway-scroll/');
		expect(readme).toContain('skills/runway-scroll/assets/prompts.json');
	});

	it("shows the snippet for a project's AGENTS.md word for word", () => {
		expect(fences(readme, ['md'])).toContain(snippet);
	});
});
