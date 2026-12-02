import { parseAstroSync } from '@astrojs/compiler-binding';
import { mapParseResult } from './shared.js';
import type { ParseResult } from './types.js';

/** A range of source text, in the offsets `parse()` reports. Every AST node is a `Span`. */
export interface Span {
	start: number;
	end: number;
}

/** Replaces the source text in `start`..`end` with `text`. */
export interface Edit extends Span {
	text: string;
}

/** The edited source, with its AST and diagnostics as `parse(code)` returns them. */
export interface EditResult extends ParseResult {
	/** The edited source. */
	code: string;
}

/** Inserts `text` directly before `target`, which may be any span, not only a node. */
export function insertBefore(target: Span, text: string): Edit {
	return { start: target.start, end: target.start, text };
}

/** Inserts `text` directly after `target`, which may be any span, not only a node. */
export function insertAfter(target: Span, text: string): Edit {
	return { start: target.end, end: target.end, text };
}

/** Replaces the source text of `target`, which may be any span, not only a node, with `text`. */
export function replaceNode(target: Span, text: string): Edit {
	return { start: target.start, end: target.end, text };
}

/** Removes the source text of `target`, which may be any span, not only a node. */
export function removeNode(target: Span): Edit {
	return { start: target.start, end: target.end, text: '' };
}

/**
 * Applies `edits` to `source` and returns the edited source with its AST. Every character outside
 * the edited ranges is kept as it was.
 *
 * All offsets refer to `source` (UTF-16 code units, as `parse()` reports them), whatever the order
 * of `edits`. Offset 0 is before a byte order mark, if the source has one. Edits must not overlap;
 * edits that touch are allowed. Several insertions at one offset are applied in array order, and an
 * insertion at the start of a replaced range lands before the replacement.
 *
 * The result must parse without errors. `applyEdits` does not check that code outside the edits is
 * still parsed the same way: an edit whose text parses cleanly can still change its neighbours (an
 * inserted `if (x)` takes in the next statement, `b` with ` * c` appended binds by operator
 * precedence). Callers that need that guarantee must check the returned `ast`.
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
