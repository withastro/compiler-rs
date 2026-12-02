import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parse } from '@astrojs/compiler-rs';
import { applyEdits } from '@astrojs/compiler-rs/edits';

describe('applyEdits', () => {
	it('edits at AST offsets and keeps everything else byte for byte', () => {
		const source = `---
import Card   from "./Card.astro";
---
<!-- keep -->
<Card    title={title}>  <b>😀x</b>
</Card >
`;
		const { ast } = parse(source);
		const card = ast.body.find((node: any) => node.openingElement?.name.name === 'Card');
		const importEnd = ast.frontmatter.program.body[0].end;
		const result = applyEdits(source, [
			{ start: card.closingElement.name.start, end: card.closingElement.name.end, text: 'Panel' },
			{ start: card.openingElement.name.start, end: card.openingElement.name.end, text: 'Panel' },
			{ start: importEnd, end: importEnd, text: '\nconst a = 1;' },
		]);
		assert.equal(
			result.code,
			source
				.replace('<Card ', '<Panel ')
				.replace('</Card ', '</Panel ')
				.replace('";\n', '";\nconst a = 1;\n'),
		);
		assert.deepEqual(result.ast, parse(result.code).ast);
		assert.deepEqual(result.diagnostics, parse(result.code).diagnostics);
	});

	it('orders edits by position, then by array order', () => {
		assert.equal(
			applyEdits('<p>abc</p>', [
				{ start: 5, end: 6, text: 'C' },
				{ start: 3, end: 3, text: '1' },
				{ start: 3, end: 3, text: '2' },
				{ start: 3, end: 4, text: 'A' },
				{ start: 4, end: 4, text: '-' },
			]).code,
			'<p>12A-bC</p>',
		);
	});

	it('accepts edits that fix a source with parse errors', () => {
		assert.equal(applyEdits('<p>a', [{ start: 4, end: 4, text: '</p>' }]).code, '<p>a</p>');
	});

	it('throws if the result has parse errors', () => {
		assert.throws(() => applyEdits('<p>a</p>\n<p>b</p>', [{ start: 13, end: 17, text: '' }]), {
			name: 'Error',
			message: /^applyEdits: the result has parse errors: .* \(2:5\)$/,
		});
	});

	it('throws a TypeError for malformed edits', () => {
		const source = '<p>😀</p>';
		const cases: [unknown, RegExp][] = [
			[{}, /edits must be an array/],
			[[null], /edit 0 is not an object/],
			[[, { start: 0, end: 0, text: '' }], /edit 0 is not an object/],
			[[{ start: -1, end: 0, text: '' }], /edit 0 has an invalid range -1-0/],
			[[{ start: 2, end: 1, text: '' }], /edit 0 has an invalid range 2-1/],
			[[{ start: 0, end: 10, text: '' }], /edit 0 has an invalid range 0-10/],
			[[{ start: 0.5, end: 1, text: '' }], /edit 0 has an invalid range/],
			[[{ start: 4, end: 4, text: '' }], /edit 0 splits a surrogate pair/],
			[[{ start: 0, end: 0, text: 1 }], /edit 0 text is not a well-formed string/],
			[[{ start: 0, end: 0, text: '\ud83d' }], /edit 0 text is not a well-formed string/],
			[
				[
					{ start: 0, end: 3, text: '' },
					{ start: 1, end: 1, text: '' },
				],
				/edits 0 and 1 overlap/,
			],
		];
		for (const [edits, message] of cases) {
			assert.throws(() => applyEdits(source, edits as any), { name: 'TypeError', message });
		}
	});
});
