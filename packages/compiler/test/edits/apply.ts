import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parse } from '@astrojs/compiler-rs';
import {
	applyEdits,
	type Edit,
	insertAfter,
	insertBefore,
	removeNode,
	replaceNode,
} from '@astrojs/compiler-rs/edits';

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
		const result = applyEdits(source, [
			replaceNode(card.closingElement.name, 'Panel'),
			replaceNode(card.openingElement.name, 'Panel'),
			insertAfter(ast.frontmatter.program.body[0], '\nconst a = 1;'),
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

	it('builds edits from spans', () => {
		const span = { start: 3, end: 6 };
		assert.equal(
			applyEdits('<p>abc</p>', [insertBefore(span, '<b>'), insertAfter(span, '</b>')]).code,
			'<p><b>abc</b></p>',
		);
		assert.equal(applyEdits('<p>abc</p>', [removeNode(span)]).code, '<p></p>');
	});

	it('returns parse errors as diagnostics', () => {
		const { diagnostics } = applyEdits('<p>a</p>', [{ start: 4, end: 8, text: '' }]);
		assert.ok(diagnostics.some((diagnostic) => diagnostic.severity === 'error'));
	});

	it('throws a RangeError for out-of-bounds or overlapping edits', () => {
		const cases: [Edit[], RegExp][] = [
			[[{ start: -1, end: 0, text: '' }], /edit -1-0 is out of bounds/],
			[[{ start: 2, end: 1, text: '' }], /edit 2-1 is out of bounds/],
			[[{ start: 0, end: 11, text: '' }], /edit 0-11 is out of bounds/],
			[
				[
					{ start: 0, end: 3, text: '' },
					{ start: 1, end: 1, text: '' },
				],
				/edit 1-1 overlaps another edit/,
			],
		];
		for (const [edits, message] of cases) {
			assert.throws(() => applyEdits('<p>abc</p>', edits), { name: 'RangeError', message });
		}
	});
});
