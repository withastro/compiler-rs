import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parse } from '@astrojs/compiler-rs';
import { applyEdits, insertBefore } from '@astrojs/compiler-rs/edits';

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

describe('applyEdits refuses', () => {
	it('overlapping edits', () => {
		const source = '<p>abcdef</p>';
		assert.throws(
			() =>
				applyEdits(source, [
					{ start: 3, end: 6, text: '' },
					{ start: 5, end: 7, text: '' },
				]),
			{ name: 'TypeError', message: /Edits 0 and 1 overlap/ },
		);
		assert.throws(
			() =>
				applyEdits(source, [
					{ start: 4, end: 4, text: 'x' },
					{ start: 3, end: 6, text: 'y' },
				]),
			{ name: 'TypeError', message: /Edits 1 and 0 overlap/ },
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
			assert.throws(() => applyEdits(source, [{ ...range, text: '' }]), {
				name: 'TypeError',
				message: /Edit 0: invalid range .* \(source length 8\)/,
			});
		}
	});

	it('splitting a surrogate pair and malformed text', () => {
		assert.throws(() => applyEdits('<p>😀</p>', [{ start: 4, end: 4, text: 'a' }]), {
			name: 'TypeError',
			message: /Edit 0: offset 4 splits a surrogate pair/,
		});
		assert.throws(() => applyEdits('<p>a</p>', [{ start: 3, end: 4, text: '\ud83d' }]), {
			name: 'TypeError',
			message: /Edit 0: text must be a well-formed string/,
		});
		for (const text of [5, undefined, null]) {
			assert.throws(
				() => Reflect.apply(applyEdits, undefined, ['<p>a</p>', [{ start: 3, end: 4, text }]]),
				{ name: 'TypeError', message: /Edit 0: text must be a well-formed string/ },
			);
		}
	});

	it('a source that is not a string', () => {
		assert.throws(() => Reflect.apply(applyEdits, undefined, [42, []]), {
			name: 'TypeError',
			message: /source must be a string/,
		});
	});

	it('edits that are not an array of objects', () => {
		const message = /edits must be an array of \{ start, end, text \} objects/;
		for (const edits of [
			null,
			undefined,
			{},
			[null],
			[1],
			[{ start: 0, end: 0, text: '' }, null],
		]) {
			assert.throws(() => Reflect.apply(applyEdits, undefined, ['<p>a</p>', edits]), {
				name: 'TypeError',
				message,
			});
		}
	});

	it('an internal parser failure, reported as such', () => {
		assert.throws(
			() => applyEdits('<a b="1>x</a><i c="2"/>', []),
			(error: Error) => {
				assert.match(error.message, /^Internal parser failure on the source: /);
				assert.doesNotMatch(error.message, /parse errors/);
				return true;
			},
		);
	});

	it('a source with parse errors', () => {
		assert.throws(
			() => applyEdits('<p>a', []),
			/The source has parse errors, so it cannot be edited/,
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
});
