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
 * The source must parse without errors, and so must the result. `applyEdits` does not check that
 * code outside the edits is still parsed the same way: an edit whose text parses cleanly can still
 * change its neighbours (an inserted `if (x)` takes in the next statement, `b` with ` * c` appended
 * binds by operator precedence). Callers that need that guarantee must check the returned `ast`.
 *
 * @throws {TypeError} if `source` is not a string, `edits` is not an array of objects, or an edit
 * has an invalid range, splits a surrogate pair, has text that is not a well-formed string or
 * overlaps another edit.
 * @throws {Error} if `source` or the result has parse errors, or, with an "Internal parser failure"
 * message, if the parser itself fails.
 */
export function applyEdits(source: string, edits: readonly Edit[]): EditResult {
	if (typeof source !== 'string') {
		throw new TypeError('applyEdits: source must be a string');
	}
	if (!Array.isArray(edits) || edits.some((edit) => edit === null || typeof edit !== 'object')) {
		throw new TypeError('applyEdits: edits must be an array of { start, end, text } objects');
	}
	const sorted = edits
		.map(({ start, end, text }, index) => {
			if (
				!Number.isInteger(start) ||
				!Number.isInteger(end) ||
				start < 0 ||
				end < start ||
				end > source.length
			) {
				throw new TypeError(
					`Edit ${index}: invalid range ${start}-${end} (source length ${source.length})`,
				);
			}
			// With the `u` flag, only unpaired surrogates match.
			if (typeof text !== 'string' || /\p{Surrogate}/u.test(text)) {
				throw new TypeError(`Edit ${index}: text must be a well-formed string`);
			}
			for (const offset of [start, end]) {
				if (isLowSurrogate(source, offset) && isHighSurrogate(source, offset - 1)) {
					throw new TypeError(`Edit ${index}: offset ${offset} splits a surrogate pair`);
				}
			}
			return { start, end, text, index };
		})
		.sort((a, b) => a.start - b.start || a.end - b.end || a.index - b.index);
	for (let i = 1; i < sorted.length; i++) {
		if (sorted[i].start < sorted[i - 1].end) {
			throw new TypeError(`Edits ${sorted[i - 1].index} and ${sorted[i].index} overlap`);
		}
	}

	parseOrThrow(source, 'the source', 'The source has parse errors, so it cannot be edited');

	let code = '';
	let pos = 0;
	for (const edit of sorted) {
		code += source.slice(pos, edit.start) + edit.text;
		pos = edit.end;
	}
	code += source.slice(pos);

	const result = parseOrThrow(code, 'the edited source', 'The edited source has parse errors');
	return { code, ...result };
}

function isHighSurrogate(s: string, i: number): boolean {
	return (s.charCodeAt(i) & 0xfc00) === 0xd800;
}

function isLowSurrogate(s: string, i: number): boolean {
	return (s.charCodeAt(i) & 0xfc00) === 0xdc00;
}

function parseOrThrow(source: string, what: string, message: string): ParseResult {
	let result: ParseResult;
	try {
		result = mapParseResult(parseAstroSync(source));
	} catch (cause) {
		// The package targets ES2020, whose `Error` constructor typings have no `cause` option.
		throw Object.assign(
			new Error(`Internal parser failure on ${what}: ${(cause as Error).message}`),
			{ cause },
		);
	}
	const error = result.diagnostics.find((d) => d.severity === 'error');
	if (error) {
		const at = error.labels[0];
		throw new Error(`${message}: ${error.text}${at ? ` (${at.line}:${at.column})` : ''}`);
	}
	return result;
}
