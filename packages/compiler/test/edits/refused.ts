import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyEdits } from '@astrojs/compiler-rs/edits';

describe('applyEdits refuses', () => {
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
