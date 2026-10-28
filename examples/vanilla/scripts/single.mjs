// Inline the built stylesheet and module into one HTML file that opens from disk.
import { readFileSync, writeFileSync } from 'node:fs';

const dist = new URL('../dist/', import.meta.url);
let html = readFileSync(new URL('index.html', dist), 'utf8');
html = html.replace(
	/<link[^>]*rel="stylesheet"[^>]*href="\/(assets\/[^"]+\.css)"[^>]*>/,
	(_, path) => `<style>${readFileSync(new URL(path, dist), 'utf8')}</style>`
);
html = html.replace(
	/<script[^>]*type="module"[^>]*src="\/(assets\/[^"]+\.js)"[^>]*><\/script>/,
	(_, path) => `<script type="module">${readFileSync(new URL(path, dist), 'utf8')}</script>`
);
writeFileSync(new URL('../loop-demo.html', import.meta.url), html);
console.log(`loop-demo.html ${html.length} bytes`);
