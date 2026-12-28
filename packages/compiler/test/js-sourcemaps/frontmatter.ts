import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { transform } from '@astrojs/compiler-rs';
import { TraceMap, originalPositionFor } from '@jridgewell/trace-mapping';
import { getPositionFor, testJSSourcemap } from '../utils.ts';

describe('js-sourcemaps/frontmatter', () => {
	it('preserves distinct columns on the same line after stripping types', async () => {
		const statement = 'const tags: string[] = [tag`one`, tag`two`,\u2028tag`three`];';
		const { code, map } = await transform(`---\n${statement}\n---`, { sourcemap: 'external' });
		const tracer = new TraceMap(map);

		for (const tag of ['tag`one`', 'tag`two`', 'tag`three`']) {
			const generated = getPositionFor(code, tag);
			assert.ok(generated);
			const original = originalPositionFor(tracer, generated);
			assert.equal(original.line, 2);
			assert.equal(original.column, statement.indexOf(tag));
		}
	});

	it('frontmatter', async () => {
		const input = `---
nonexistent
---
`;
		const output = await testJSSourcemap(input, 'nonexistent');

		assert.deepStrictEqual(output, {
			source: 'index.astro',
			line: 2,
			column: 0,
			name: null,
		});
	});
});
