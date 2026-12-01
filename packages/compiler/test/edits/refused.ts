import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parse } from '@astrojs/compiler-rs';
import { applyEdits, insertAfter, insertBefore } from '@astrojs/compiler-rs/utils';

function find(value: any, predicate: (node: any) => boolean): any {
	if (Array.isArray(value)) {
		for (const item of value) {
			const found = find(item, predicate);
			if (found) return found;
		}
		return undefined;
	}
	if (value === null || typeof value !== 'object') return undefined;
	if (typeof value.type === 'string' && predicate(value)) return value;
	for (const key in value) {
		const found = find(value[key], predicate);
		if (found) return found;
	}
	return undefined;
}

const element = (name: string) => (node: any) =>
	node.type === 'JSXElement' && node.openingElement.name.name === name;

function edit(source: string, makeEdits: (ast: any) => any[]) {
	return applyEdits(source, makeEdits(parse(source).ast));
}

const CHANGED = /Edits changed how the code around them is parsed/;

describe('applyEdits refuses', () => {
	it('overlapping edits', () => {
		const source = '<p>abcdef</p>';
		assert.throws(
			() =>
				applyEdits(source, [
					{ start: 3, end: 6, text: '' },
					{ start: 5, end: 7, text: '' },
				]),
			/Edits 0 and 1 overlap/,
		);
		assert.throws(
			() =>
				applyEdits(source, [
					{ start: 4, end: 4, text: 'x' },
					{ start: 3, end: 6, text: 'y' },
				]),
			/Edits 1 and 0 overlap/,
		);
	});

	it('invalid ranges', () => {
		const source = '<p>a</p>';
		for (const range of [
			{ start: -1, end: 2 },
			{ start: 5, end: 3 },
			{ start: 0, end: 9 },
			{ start: 1.5, end: 2 },
		]) {
			assert.throws(
				() => applyEdits(source, [{ ...range, text: '' }]),
				/Edit 0: invalid range .* \(source length 8\)/,
			);
		}
	});

	it('splitting a surrogate pair and malformed text', () => {
		assert.throws(
			() => applyEdits('<p>😀</p>', [{ start: 4, end: 4, text: 'a' }]),
			/Edit 0: offset 4 splits a surrogate pair/,
		);
		assert.throws(
			() => applyEdits('<p>a</p>', [{ start: 3, end: 4, text: '\ud83d' }]),
			/Edit 0: text must be a well-formed string/,
		);
	});

	it('a source with parse errors', () => {
		assert.throws(
			() => applyEdits('<p>a', []),
			/The source has parse errors, so edits to it cannot be verified/,
		);
	});

	it('a result with parse errors', () => {
		const source = '<main><p>{x}</p></main>';
		assert.throws(
			() => edit(source, (ast) => [insertBefore(find(ast, element('p')), '<div>')]),
			/The edited source has parse errors/,
		);
		assert.throws(
			() =>
				applyEdits(source, [
					{ start: source.indexOf('}'), end: source.indexOf('}') + 1, text: '' },
				]),
			/The edited source has parse errors/,
		);
	});

	it('an unterminated comment that hides trailing text', () => {
		const source = '<p>a</p> tail text';
		assert.throws(
			() => edit(source, (ast) => [insertAfter(find(ast, element('p')), '<!--')]),
			CHANGED,
		);
	});

	it('an unterminated comment that hides later elements', () => {
		const source = '<p>a</p><p>b</p><!-- note -->';
		assert.throws(
			() => edit(source, (ast) => [insertAfter(find(ast, element('p')), '<!--')]),
			CHANGED,
		);
	});

	it('a quote that splits an attribute value', () => {
		const source = '<a title="x">link</a>';
		assert.throws(
			() =>
				edit(source, (ast) => {
					const { value } = find(ast, (node) => node.type === 'JSXAttribute');
					return [{ start: value.start + 1, end: value.end - 1, text: 'a" b="c' }];
				}),
			CHANGED,
		);
	});

	it('adding is:raw to an element with children', () => {
		const source = '<div>{x}<b>y</b></div>';
		assert.throws(
			() =>
				edit(source, (ast) => [
					insertAfter(find(ast, element('div')).openingElement.name, ' is:raw'),
				]),
			CHANGED,
		);
	});

	describe('frontmatter edits that change neighbouring code', () => {
		it('an injected fence', () => {
			const source = '---\nconst a = 1;\n---\n<p />';
			assert.throws(
				() => edit(source, (ast) => [insertAfter(ast.frontmatter.program.body[0], '\n---\n')]),
				CHANGED,
			);
		});

		it('a line comment before a statement on a shared line', () => {
			const source = '---\nconst a = 1; const b = 2;\n---\n';
			assert.throws(
				() => edit(source, (ast) => [insertBefore(ast.frontmatter.program.body[1], '// ')]),
				CHANGED,
			);
		});

		it('a statement merged with its neighbour by ASI', () => {
			const source = '---\nconst x = 1\n---\n<p>{x}</p>\n';
			assert.throws(
				() => edit(source, (ast) => [insertAfter(ast.frontmatter.program.body[0], '\n(x)')]),
				CHANGED,
			);
		});
	});

	it('changes to a node next to an edit or to the enclosing expression', () => {
		const source = '<p>{x}</p><p>{a + b}</p>';
		assert.throws(
			() =>
				edit(source, (ast) => [
					insertAfter(
						find(ast, (node) => node.type === 'Identifier'),
						'y',
					),
				]),
			CHANGED,
		);
		assert.throws(() => applyEdits(source, [{ start: 16, end: 17, text: ',' }]), CHANGED);
	});

	it('with a message that names the node and its source span', () => {
		const source = '<p>{x}</p>';
		assert.throws(
			() =>
				edit(source, (ast) => [
					insertAfter(
						find(ast, (node) => node.type === 'Identifier'),
						'y',
					),
				]),
			{
				message:
					'Edits changed how the code around them is parsed: Identifier at 4-5 of the source is missing from the result. Replace the whole node instead.',
			},
		);
	});

	it('with a message that names an unexpected node by its result span', () => {
		const source = '<p>a<!--<b>x</b>-->c</p>';
		assert.throws(
			() =>
				applyEdits(source, [
					{ start: 4, end: 8, text: '' },
					{ start: 16, end: 19, text: '' },
				]),
			{
				message:
					'Edits changed how the code around them is parsed: unexpected JSXElement at 4-12 of the result.',
			},
		);
	});
});
