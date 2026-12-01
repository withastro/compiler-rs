import { parseAstroSync } from '@astrojs/compiler-binding';
import { mapParseResult } from './shared.js';
import type { ParseResult } from './types.js';

// Stub: serialize is not yet implemented in the Rust compiler.
export function serialize(_ast: any, _options?: any): string {
	throw new Error('serialize() is not yet implemented in the Rust compiler');
}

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

/** Inserts `text` directly before `target`. */
export function insertBefore(target: Span, text: string): Edit {
	return { start: target.start, end: target.start, text };
}

/** Inserts `text` directly after `target`. */
export function insertAfter(target: Span, text: string): Edit {
	return { start: target.end, end: target.end, text };
}

/** Replaces the source text of `target` with `text`. */
export function replaceNode(target: Span, text: string): Edit {
	return { start: target.start, end: target.end, text };
}

/** Removes the source text of `target`. */
export function removeNode(target: Span): Edit {
	return { start: target.start, end: target.end, text: '' };
}

/**
 * Applies `edits` to `source` and returns the edited source with its AST. Every character outside
 * the edited ranges is kept as it was.
 *
 * All offsets refer to `source` (UTF-16 code units, as `parse()` reports them), whatever the order
 * of `edits`. Edits must not overlap; edits that touch are allowed, and several insertions at one
 * offset are applied in array order.
 *
 * The result is parsed again and compared with the source: a node the edits do not reach must come
 * back unchanged, a node that surrounds an edit must keep its type and edges, and text must stay
 * text. Replace a whole node when an edit has to change its neighbours.
 *
 * @throws {Error} if an edit has an invalid range, splits a surrogate pair, has text that is not a
 * well-formed string or overlaps another edit; if `source` or the result has parse errors; or if
 * the edits change how the code around them is parsed.
 */
export function applyEdits(source: string, edits: readonly Edit[]): EditResult {
	const sorted = edits
		.map(({ start, end, text }, index) => {
			if (
				!Number.isInteger(start) ||
				!Number.isInteger(end) ||
				start < 0 ||
				end < start ||
				end > source.length
			) {
				throw new Error(
					`Edit ${index}: invalid range ${start}-${end} (source length ${source.length})`,
				);
			}
			// With the `u` flag, only unpaired surrogates match.
			if (typeof text !== 'string' || /\p{Surrogate}/u.test(text)) {
				throw new Error(`Edit ${index}: text must be a well-formed string`);
			}
			for (const offset of [start, end]) {
				if (isLowSurrogate(source, offset) && isHighSurrogate(source, offset - 1)) {
					throw new Error(`Edit ${index}: offset ${offset} splits a surrogate pair`);
				}
			}
			return { start, end, text, index };
		})
		.sort((a, b) => a.start - b.start || a.end - b.end || a.index - b.index);
	for (let i = 1; i < sorted.length; i++) {
		if (sorted[i].start < sorted[i - 1].end) {
			throw new Error(`Edits ${sorted[i - 1].index} and ${sorted[i].index} overlap`);
		}
	}

	const { ast: sourceAst } = parseOrThrow(
		source,
		'The source has parse errors, so edits to it cannot be verified',
	);

	let code = '';
	let pos = 0;
	let shift = 0;
	const oldRanges: Range[] = [];
	const newRanges: Range[] = [];
	for (const edit of sorted) {
		code += source.slice(pos, edit.start) + edit.text;
		pos = edit.end;
		const newStart = edit.start + shift;
		shift += edit.text.length - (edit.end - edit.start);
		addRange(oldRanges, edit.start, edit.end, shift);
		addRange(newRanges, newStart, newStart + edit.text.length, 0);
	}
	code += source.slice(pos);

	const result = parseOrThrow(code, 'The edited source has parse errors');
	compare(
		summarize(sourceAst, oldRanges, code.length),
		summarize(result.ast, newRanges, code.length),
		code,
	);
	return { code, ...result };
}

// #region Verification

/** An edited range; `shift` is the offset change to apply to positions after it. */
interface Range extends Span {
	shift: number;
}

interface Summary {
	/** Compared nodes by key, with the first node seen for each key. */
	keys: Map<string, { count: number; node: Span & { type: string } }>;
	/** 1 at each result offset that a `JSXText` node covers outside the edited ranges. */
	text: Uint8Array;
}

// These types have no delimiters of their own (or merge with neighbours), so an edit next to them
// legitimately moves their edges.
const UNANCHORED = new Set(['AstroRoot', 'Program', 'JSXText']);
const CHANGED = 'Edits changed how the code around them is parsed';

// Sibling elements in an expression are wrapped in a fragment whose edges have no source text, so
// they move with an edit next to them; the fragment node itself is still compared.
function isImplicitFragmentEdge(node: Span & { type: string }): boolean {
	return (
		node.start === node.end &&
		(node.type === 'JSXOpeningFragment' || node.type === 'JSXClosingFragment')
	);
}

function isHighSurrogate(s: string, i: number): boolean {
	return (s.charCodeAt(i) & 0xfc00) === 0xd800;
}

function isLowSurrogate(s: string, i: number): boolean {
	return (s.charCodeAt(i) & 0xfc00) === 0xdc00;
}

function parseOrThrow(source: string, message: string): ParseResult {
	let result: ParseResult;
	try {
		result = mapParseResult(parseAstroSync(source));
	} catch (cause) {
		// The package targets ES2020, whose `Error` constructor typings have no `cause` option.
		throw Object.assign(new Error(`${message}: ${(cause as Error).message}`), { cause });
	}
	const error = result.diagnostics.find((d) => d.severity === 'error');
	if (error) {
		const at = error.labels[0];
		throw new Error(`${message}: ${error.text}${at ? ` (${at.line}:${at.column})` : ''}`);
	}
	return result;
}

// Edits that touch are merged, so a node lying between them counts as cut, not outside.
function addRange(ranges: Range[], start: number, end: number, shift: number): void {
	const last = ranges[ranges.length - 1];
	if (last && last.end === start) {
		last.end = end;
		last.shift = shift;
	} else {
		ranges.push({ start, end, shift });
	}
}

/**
 * Returns the index of the first range that ends after `pos`, or at `pos` too when `inclusive`.
 * `ranges` is sorted and does not overlap, so a binary search keeps verification near-linear.
 */
function firstRangeAfter(ranges: Range[], pos: number, inclusive: boolean): number {
	let low = 0;
	let high = ranges.length;
	while (low < high) {
		const mid = (low + high) >>> 1;
		const end = ranges[mid].end;
		if (end > pos || (inclusive && end === pos)) high = mid;
		else low = mid + 1;
	}
	return low;
}

function isNode(value: any): value is Span & { type: string } {
	return (
		value !== null &&
		typeof value === 'object' &&
		typeof value.type === 'string' &&
		typeof value.start === 'number' &&
		typeof value.end === 'number'
	);
}

function visit(value: any, callback: (node: Span & { type: string }) => void): void {
	if (Array.isArray(value)) {
		for (const item of value) visit(item, callback);
		return;
	}
	if (value === null || typeof value !== 'object') return;
	if (isNode(value)) callback(value);
	for (const key in value) visit(value[key], callback);
}

/** A node's own data: everything but its positions and child nodes. */
function signature(node: object): string {
	return JSON.stringify(node, (key, value) => {
		if (key === 'start' || key === 'end') return undefined;
		return key !== '' && isNode(value) ? 0 : value;
	});
}

/**
 * Places `node` relative to `ranges`. Returns `null` when a range cuts or touches an edge from the
 * inside; otherwise whether some range lies strictly inside the node, and the shifts that move its
 * start and end into result offsets.
 */
function classify(node: Span, ranges: Range[]) {
	const empty = node.start === node.end;
	const first = firstRangeAfter(ranges, node.start, empty);
	const startShift = first > 0 ? ranges[first - 1].shift : 0;
	let endShift = startShift;
	let enclosing = false;
	for (let i = first; i < ranges.length; i++) {
		const r = ranges[i];
		if (r.start >= node.end && !(empty && r.start === node.end)) {
			break;
		} else if (r.start > node.start && r.end < node.end) {
			enclosing = true;
			endShift = r.shift;
		} else {
			return null;
		}
	}
	return { enclosing, startShift, endShift };
}

/**
 * Summarizes `ast` against its own edited `ranges`, with every position in result offsets. The
 * result tree's ranges carry a zero shift, since its positions are result offsets already.
 */
function summarize(ast: object, ranges: Range[], length: number): Summary {
	const keys: Summary['keys'] = new Map();
	const text = new Uint8Array(length);
	visit(ast, (node) => {
		if (node.type === 'JSXText') {
			let pos = node.start;
			const first = firstRangeAfter(ranges, pos, false);
			let shift = first > 0 ? ranges[first - 1].shift : 0;
			for (let i = first; i < ranges.length; i++) {
				const r = ranges[i];
				if (r.start >= node.end) break;
				if (r.start > pos) text.fill(1, pos + shift, r.start + shift);
				pos = Math.max(pos, r.end);
				shift = r.shift;
			}
			if (node.end > pos) text.fill(1, pos + shift, node.end + shift);
			return;
		}
		if (UNANCHORED.has(node.type) || isImplicitFragmentEdge(node)) return;
		const placed = classify(node, ranges);
		if (!placed) return;
		const start = node.start + placed.startShift;
		const end = node.end + placed.endShift;
		const key = `${node.type} ${start}-${end} ${placed.enclosing ? '' : signature(node)}`;
		const entry = keys.get(key);
		if (entry) entry.count++;
		else keys.set(key, { count: 1, node });
	});
	return { keys, text };
}

function compare(before: Summary, after: Summary, code: string): void {
	for (const [key, { count, node }] of before.keys) {
		if ((after.keys.get(key)?.count ?? 0) < count) {
			throw new Error(
				`${CHANGED}: ${node.type} at ${node.start}-${node.end} of the source is missing from the result. Replace the whole node instead.`,
			);
		}
	}
	for (const [key, { count, node }] of after.keys) {
		if ((before.keys.get(key)?.count ?? 0) < count) {
			throw new Error(
				`${CHANGED}: unexpected ${node.type} at ${node.start}-${node.end} of the result.`,
			);
		}
	}
	for (let i = 0; i < code.length; i++) {
		if (before.text[i] !== after.text[i] && /\S/.test(code[i])) {
			throw new Error(`${CHANGED}: text at offset ${i} of the result.`);
		}
	}
}

// #endregion
