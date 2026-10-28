// Sets up the projects a prompt run works in, outside the repo so the agent
// can't find the source it's being tested without:
//
//   pnpm build && node evals/prepare.mjs <workspace dir> [iteration]
//
// <workspace>/packages/     the package as `npm pack` makes it, and the same without its guide
// <workspace>/templates/    the eval sites with their dependencies, once per package
// <workspace>/iteration-N/<eval>/<with_skill|without_skill>/project/   a copy for each run, on its own port
// <workspace>/iteration-N/<eval>/<with_skill|without_skill>/seed.json   which site it was, for the grader
//
// The sites' own dependencies (vite, and playwright-core for the grader) are
// installed there, never in this repository.

import { execFileSync } from 'node:child_process';
import {
	cpSync,
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedOf } from './seed.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

if (!process.argv[2]) {
	console.error('usage: node evals/prepare.mjs <workspace dir> [iteration]');
	process.exit(1);
}

const workspace = resolve(process.argv[2]);
const iteration = `iteration-${process.argv[3] ?? 1}`;
// The baseline is this package without its guide: the engine as it is now,
// with only the README and the types to work from. BASELINE names another
// package to use instead, as npm pack takes one: a tarball, a folder, a
// version on npm.
const BASELINE = process.env.BASELINE;
const { evals } = JSON.parse(readFileSync(join(repo, 'evals', 'evals.json'), 'utf8'));
const run = (cmd, args, cwd, env) =>
	execFileSync(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'inherit'] })
		.toString()
		.trim();
const install = (dir, ...what) =>
	run('npm', ['install', '--silent', '--no-audit', '--no-fund', ...what], dir);

// The README less its section that hands the package to an agent: from its
// heading to the next one, but not one inside a code block (the AGENTS.md
// lines the section shows have a heading of their own).
const withoutAgentSection = (text) => {
	const lines = text.split('\n');
	const start = lines.indexOf('## Hand it to an agent');
	let end = start + 1;

	if (start === -1) throw new Error('the README has no section that hands the package to an agent');
	for (let fenced = false; end < lines.length && (fenced || !lines[end].startsWith('## ')); end++) {
		if (lines[end].startsWith('```')) fenced = !fenced;
	}
	return [...lines.slice(0, start), ...lines.slice(end)].join('\n');
};

if (!existsSync(join(repo, 'dist', 'index.js'))) throw new Error('run `pnpm build` first');

const packages = join(workspace, 'packages');

mkdirSync(packages, { recursive: true });

// The package, exactly as it would be published.
const tarball = join(
	packages,
	run('npm', ['pack', '--silent', '--pack-destination', packages], repo).split('\n').at(-1)
);
const bare = join(packages, 'without-skill.tgz');

// And the baseline: the same package less skills/, and less the README's
// section that hands it to an agent.
if (BASELINE) {
	const packed = ['pack', '--silent', '--ignore-scripts', '--pack-destination', packages, BASELINE];

	renameSync(join(packages, run('npm', packed, repo).split('\n').at(-1)), bare);
} else {
	const before = join(packages, 'before');
	const unpacked = join(before, 'package');
	const readme = join(unpacked, 'README.md');

	rmSync(before, { recursive: true, force: true });
	mkdirSync(before);
	run('tar', ['-xzf', tarball, '-C', before]);
	rmSync(join(unpacked, 'skills'), { recursive: true });
	writeFileSync(readme, withoutAgentSection(readFileSync(readme, 'utf8')));
	renameSync(
		join(
			unpacked,
			run('npm', ['pack', '--silent', '--ignore-scripts'], unpacked).split('\n').at(-1)
		),
		bare
	);
}

const templates = { with_skill: tarball, without_skill: bare };
const sites = [...new Set(evals.map((e) => e.site))];

for (const [config, pkg] of Object.entries(templates)) {
	for (const site of sites) {
		const dir = join(workspace, 'templates', config, site);

		rmSync(dir, { recursive: true, force: true });
		cpSync(join(repo, 'evals', 'site'), dir, { recursive: true });
		// A site other than the plain one is the plain one with some files replaced.
		if (site !== 'site') cpSync(join(repo, 'evals', site), dir, { recursive: true });
		install(dir);
		install(dir, pkg);
	}
}

let port = 5501;

for (const { name, site } of evals) {
	for (const config of Object.keys(templates)) {
		const project = join(workspace, iteration, name, config, 'project');
		const manifest = join(project, 'package.json');

		rmSync(project, { recursive: true, force: true });
		mkdirSync(dirname(project), { recursive: true });
		const template = join(workspace, 'templates', config, site);

		cpSync(template, project, { recursive: true, verbatimSymlinks: true });
		// Beside the project, not in it: what the site was before the agent touched it.
		writeFileSync(
			join(dirname(project), 'seed.json'),
			`${JSON.stringify({ site, seed: seedOf(site) }, null, '\t')}\n`
		);
		writeFileSync(manifest, readFileSync(manifest, 'utf8').replaceAll('5500', String(port)));

		// npm records the tarball by a path relative to the template; keep it true here.
		for (const file of [manifest, join(project, 'package-lock.json')]) {
			writeFileSync(
				file,
				readFileSync(file, 'utf8').replaceAll(
					`file:${relative(template, packages)}/`,
					`file:${relative(project, packages)}/`
				)
			);
		}
		console.log(`${name} ${config}: ${project} (port ${port})`);
		port += 1;
	}
}
