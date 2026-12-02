import { parseAstroSync } from '@astrojs/compiler-binding';
import { mapParseResult } from './shared.js';
import type { ParseResult } from './types.js';

/** Replaces `source.slice(start, end)` with `text`. */
export interface Edit {
	start: number;
	end: number;
	text: string;
}

/**
 * Applies `edits` to `source`, keeping everything outside them as is, and parses the result.
 *
 * Offsets refer to the original `source` in UTF-16 code units, as `parse()` reports them, in any
 * order. Edits may touch but not overlap. Insertions at the same offset keep their array order.
 * Code outside the edits is not checked to parse the same way as before.
 *
 * @throws {TypeError} if an edit is malformed or overlaps another.
 * @throws {Error} if the result has parse errors.
 */
export function applyEdits(source: string, edits: readonly Edit[]): ParseResult & { code: string } {
	if (!Array.isArray(edits)) {
		throw new TypeError('applyEdits: edits must be an array');
	}
	const sorted: (Edit & { index: number })[] = [];
	for (let index = 0; index < edits.length; index++) {
		const edit = edits[index];
		if (typeof edit !== 'object' || edit === null) {
			throw new TypeError(`applyEdits: edit ${index} is not an object`);
		}
		const { start, end, text } = edit;
		if (
			!Number.isInteger(start) ||
			!Number.isInteger(end) ||
			start < 0 ||
			start > end ||
			end > source.length
		) {
			throw new TypeError(`applyEdits: edit ${index} has an invalid range ${start}-${end}`);
		}
		if (splitsSurrogatePair(source, start) || splitsSurrogatePair(source, end)) {
			throw new TypeError(`applyEdits: edit ${index} splits a surrogate pair`);
		}
		if (typeof text !== 'string' || !text.isWellFormed()) {
			throw new TypeError(`applyEdits: edit ${index} text is not a well-formed string`);
		}
		sorted.push({ start, end, text, index });
	}
	sorted.sort((a, b) => a.start - b.start || a.end - b.end || a.index - b.index);

	let code = '';
	let pos = 0;
	for (const [i, edit] of sorted.entries()) {
		if (edit.start < pos) {
			throw new TypeError(`applyEdits: edits ${sorted[i - 1].index} and ${edit.index} overlap`);
		}
		code += source.slice(pos, edit.start) + edit.text;
		pos = edit.end;
	}
	code += source.slice(pos);

	const result = mapParseResult(parseAstroSync(code));
	const error = result.diagnostics.find((d) => d.severity === 'error');
	if (error) {
		const at = error.labels[0];
		const location = at ? ` (${at.line}:${at.column + 1})` : '';
		throw new Error(`applyEdits: the result has parse errors: ${error.text}${location}`);
	}
	return { code, ...result };
}

function splitsSurrogatePair(s: string, i: number): boolean {
	return (s.charCodeAt(i - 1) & 0xfc00) === 0xd800 && (s.charCodeAt(i) & 0xfc00) === 0xdc00;
}
