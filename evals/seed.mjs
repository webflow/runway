// What a run's site was before the agent touched it: a hash of the files that
// make it, the plain site's and any the eval's own site lays over them.
// prepare.mjs writes it beside each project, out of the agent's reach, and
// grade.mjs holds a run to what it knows of that site only when the hash is
// today's: a run prepared from an older site isn't graded by what this one does.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const evals = dirname(fileURLToPath(import.meta.url));

const files = (dir) =>
	readdirSync(dir).flatMap((name) => {
		if (name === 'node_modules') return [];
		const path = join(dir, name);
		return statSync(path).isDirectory() ? files(path) : [path];
	});

/** The hash of an eval site, by its folder's name under evals/. */
export function seedOf(site) {
	const hash = createHash('sha256');

	for (const dir of new Set(['site', site].map((name) => resolve(evals, name)))) {
		if (!existsSync(dir)) throw new Error(`no site at ${dir}`);
		for (const file of files(dir).sort()) {
			hash.update(relative(dir, file));
			hash.update(readFileSync(file));
		}
	}

	return hash.digest('hex').slice(0, 16);
}
