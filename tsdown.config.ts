import { defineConfig } from 'tsdown';

export default defineConfig({
	entry: {
		index: 'src/index.ts',
		probe: 'src/probe.ts',
		engine: 'src/engine.ts'
	},
	format: 'esm',
	platform: 'browser',
	// Native #private fields throughout.
	target: 'es2022',
	// No source maps: unminified, with its doc comments, the build already reads as the source.
	sourcemap: false,
	clean: true,
	dts: true
});
