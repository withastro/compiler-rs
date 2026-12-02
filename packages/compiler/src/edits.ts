import { parse } from './index.js';
import type { ParseResult } from './types.js';

export interface Span {
	start: number;
	end: number;
}

export interface Edit extends Span {
	text: string;
}

export function insertBefore(target: Span, text: string): Edit {
	return { start: target.start, end: target.start, text };
}

export function insertAfter(target: Span, text: string): Edit {
	return { start: target.end, end: target.end, text };
}

export function replaceNode(target: Span, text: string): Edit {
	return { start: target.start, end: target.end, text };
}

export function removeNode(target: Span): Edit {
	return { start: target.start, end: target.end, text: '' };
}

/**
 * Applies `edits` to `source` and parses the result, leaving the code outside the edits untouched.
 *
 * Offsets are UTF-16 indices into the original `source`, as reported by `parse()`. Edits can come
 * in any order and may touch but not overlap. Insertions at the same offset keep their array order.
 *
 * @throws {RangeError} if an edit is out of bounds or overlaps another.
 */
export function applyEdits(source: string, edits: readonly Edit[]): ParseResult & { code: string } {
	const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);

	let code = '';
	let offset = 0;
	for (const edit of sorted) {
		if (edit.start < 0 || edit.start > edit.end || edit.end > source.length) {
			throw new RangeError(`applyEdits: edit ${edit.start}-${edit.end} is out of bounds`);
		}
		if (edit.start < offset) {
			throw new RangeError(`applyEdits: edit ${edit.start}-${edit.end} overlaps another edit`);
		}
		code += source.slice(offset, edit.start) + edit.text;
		offset = edit.end;
	}
	code += source.slice(offset);

	return { ...parse(code), code };
}
