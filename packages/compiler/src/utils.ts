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
 * of `edits`. Offset 0 is before a byte order mark, if the source has one. Edits must not overlap;
 * edits that touch are allowed. Several insertions at one offset are applied in array order, and an
 * insertion at the start of a replaced range lands before the replacement.
 *
 * The result is parsed again and compared with the source: a node the edits do not reach must come
 * back unchanged, a node that surrounds an edit must keep its type and edges, and text must stay
 * text. An edit that touches a node's edge may become part of that node and of the ancestors that
 * share the edge (wrapping `foo` in `wrap(foo)`, appending `.trim()`), but their types, other edges
 * and own data must still match. Such an edit binds by operator precedence, not to its target:
 * appending ` * c` to `b` in `a + b` gives `a + b * c`. A replacement at an edge may drop the node
 * it begins or ends (removing ` + b`), but a node its new text begins or ends must match a source
 * node (`foo(x)` cannot become `new foo(x)`). Inserted text must not start a node that takes in the
 * code after it unless it is inserted directly before that code, and text after a statement or
 * class field must not continue it from a new line, even past comments. Replace a whole node when
 * an edit has to change its neighbours.
 * Text-only children stay `JSXText` when a rename makes an element raw (`is:raw`, `style`,
 * `textarea`), so such renames are accepted.
 *
 * @throws {TypeError} if `edits` is not an array of objects.
 * @throws {Error} if an edit has an invalid range, splits a surrogate pair, has text that is not a
 * well-formed string or overlaps another edit; if `source` or the result has parse errors; if the
 * edits change how the code around them is parsed; or, with an "Internal parser failure" message,
 * if the parser itself fails.
 */
export function applyEdits(source: string, edits: readonly Edit[]): EditResult {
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
		'the source',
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
		addRange(oldRanges, edit.start, edit.end, shift, edit.text);
		addRange(newRanges, newStart, newStart + edit.text.length, 0, edit.text);
	}
	code += source.slice(pos);
	markAnchored(sourceAst, oldRanges, newRanges);

	const result = parseOrThrow(code, 'the edited source', 'The edited source has parse errors');
	compare(
		summarize(sourceAst, oldRanges, code.length, false),
		summarize(result.ast, newRanges, code.length, true),
		code,
	);
	checkFrontmatterPrefix(source, sourceAst, code, result.ast);
	return { code, ...result };
}

// #region Verification

/** An edited range; `shift` is the offset change to apply to positions after it. */
interface Range extends Span {
	shift: number;
	/** The result text of the range. */
	text: string;
	/** Result ranges only: the range replaces source text rather than only inserting. */
	replaces?: boolean;
	/** Result ranges only: the range ends where a source node starts, or begins one that outlasts it. */
	anchored?: boolean;
}

type Node = Span & { type: string };

interface Summary {
	/** Nodes that must be found in the other tree, by key, with the first node seen for each key. */
	keys: Map<string, { count: number; node: Node }>;
	/** Nodes that must be found in the other tree at one of several keys (an edge an edit touches). */
	alternatives: { keys: string[]; node: Node }[];
	/** How many nodes of this tree each key matches, including nodes that need no match. */
	found: Map<string, number>;
	/** 1 at each result offset that a `JSXText` node covers outside the edited ranges. */
	text: Uint8Array;
}

// These types have no delimiters of their own (or merge with neighbours), so an edit next to them
// legitimately moves their edges.
const UNANCHORED = new Set(['AstroRoot', 'Program', 'JSXText']);
const CHANGED = 'Edits changed how the code around them is parsed';

// Sibling elements in an expression are wrapped in a fragment whose edges have no source text, so
// they move with an edit next to them; the fragment node itself is still compared.
function isImplicitFragmentEdge(node: Node): boolean {
	return (
		node.start === node.end &&
		(node.type === 'JSXOpeningFragment' || node.type === 'JSXClosingFragment')
	);
}

// Fragments around sibling elements in an expression come and go as siblings are added or removed.
function isImplicitFragment(node: Node & { openingFragment?: Span }): boolean {
	return node.type === 'JSXFragment' && node.openingFragment?.start === node.openingFragment?.end;
}

const LINE_BREAK = /[\r\n\u2028\u2029]/;

/** Whether `text` reaches a line break before any code, past whitespace and comments. */
function breaksLineAtStart(text: string): boolean {
	const token = /\s+|\/\/|\/\*[^]*?(?:\*\/|$)/y;
	for (let match = token.exec(text); match; match = token.exec(text)) {
		const [t] = match;
		// A line comment always ends at a line break; an unclosed block comment runs into the source.
		if (LINE_BREAK.test(t) || t === '//' || (t.startsWith('/*') && !/^\/\*[^]*\*\/$/.test(t))) {
			return true;
		}
	}
	return false;
}

/** Whether `text` ends with a line break after its last code, past whitespace and block comments. */
function breaksLineAtEnd(text: string): boolean {
	let end = text.length;
	for (;;) {
		while (end > 0 && /\s/.test(text[end - 1])) {
			if (LINE_BREAK.test(text[--end])) return true;
		}
		const open = end >= 4 && text.endsWith('*/', end) ? text.lastIndexOf('/*', end - 4) : -1;
		if (open < 0) return false;
		if (LINE_BREAK.test(text.slice(open, end))) return true;
		end = open;
	}
}

/**
 * Whether a node whose edge is formed by an edit from inside may be missing from the other tree.
 * A source node may be (its edge text was removed or replaced), as may a result node that inserted
 * text starts or ends, and an implicit fragment. A result node that replaced text starts or ends
 * must match a source node, so a replaced first or last child cannot change its parent's type or
 * own data (`foo(x)` to `new foo(x)`).
 */
function edgeOptional(node: Node, exact: boolean, range: Range): boolean {
	return !exact || !range.replaces || isImplicitFragment(node);
}

// Class fields end by ASI like statements do.
function isStatement(node: Node): boolean {
	return /(?:Statement|Declaration)$|^(?:PropertyDefinition|AccessorProperty)$/.test(node.type);
}

/**
 * Marks each result range that ends where a source node starts, or that begins a source node
 * which outlasts it. Only code after such a range may join a node that starts in its text.
 */
function markAnchored(ast: object, oldRanges: Range[], newRanges: Range[]): void {
	const reach = new Map<number, number>();
	visit(ast, (node) => {
		if (node.start === node.end || node.type === 'AstroRoot' || node.type === 'Program') return;
		reach.set(node.start, Math.max(reach.get(node.start) ?? 0, node.end));
	});
	// Touching edits merge the same way in both lists, so the ranges pair up by index.
	oldRanges.forEach((r, i) => {
		newRanges[i].replaces = r.end > r.start;
		newRanges[i].anchored = reach.has(r.end) || (reach.get(r.start) ?? 0) > r.end;
	});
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

// Edits that touch are merged, so a node lying between them counts as cut, not outside.
function addRange(ranges: Range[], start: number, end: number, shift: number, text: string): void {
	const last = ranges[ranges.length - 1];
	if (last && last.end === start) {
		last.end = end;
		last.shift = shift;
		last.text += text;
	} else {
		ranges.push({ start, end, shift, text });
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

function isNode(value: any): value is Node {
	return (
		value !== null &&
		typeof value === 'object' &&
		typeof value.type === 'string' &&
		typeof value.start === 'number' &&
		typeof value.end === 'number'
	);
}

function visit(value: any, callback: (node: Node) => void): void {
	if (Array.isArray(value)) {
		for (const item of value) visit(item, callback);
		return;
	}
	if (value === null || typeof value !== 'object') return;
	if (isNode(value)) callback(value);
	for (const key in value) visit(value[key], callback);
}

/**
 * A node's own data: everything but its positions and child nodes. An empty child slot (`null`)
 * counts as a child, so an edit at an edge can fill one (`x` to `x: number`).
 */
function signature(node: object): string {
	return JSON.stringify(node, (key, value) => {
		if (key === 'start' || key === 'end') return undefined;
		return key !== '' && (value === null || isNode(value)) ? 0 : value;
	});
}

/**
 * The frontmatter always starts at offset 0 and the parser ignores anything before its fence, so
 * an edit there must not add or change anything but whitespace.
 */
function checkFrontmatterPrefix(
	source: string,
	sourceAst: { frontmatter?: Span | null },
	code: string,
	ast: { frontmatter?: Span | null },
): void {
	const prefix = (text: string, node: Span | null | undefined) =>
		node && node.end > 0
			? text.slice(node.start, text.indexOf('---', node.start)).replace(/\s/g, '')
			: '';
	if (prefix(code, ast.frontmatter) !== prefix(source, sourceAst.frontmatter)) {
		throw new Error(`${CHANGED}: text before the frontmatter fence.`);
	}
}

/**
 * Places `node` relative to `ranges`. Returns `null` when a range cuts an edge or covers the node.
 * Otherwise returns the possible result offsets of each edge, whether some range lies strictly
 * inside the node, and whether the node may be missing from the other tree.
 *
 * A range that touches an edge (ends at the start, starts at the end, or begins or finishes the
 * node from inside) may or may not become part of the node, so a source edge there may land at
 * either end of the range's result text. Result positions are exact (`exact`). A node whose edge
 * is formed by a non-empty range from inside may need no match (see `edgeOptional`), though
 * nodes of the other tree may match it. Throws for a result node that starts in an edit's text
 * and takes in code after it that the edit does not lead into.
 */
function classify(node: Node, ranges: Range[], exact: boolean) {
	const { start, end } = node;
	let i = firstRangeAfter(ranges, start, true);
	let shift = i > 0 ? ranges[i - 1].shift : 0;
	let starts = [start + shift];
	let enclosing = false;
	let optional = false;
	const first = ranges[i];
	// Code after an edit must not join a node that starts in the edit's text (`if (x)` added after
	// a statement), unless the edit leads into that code.
	if (exact && first && first.start <= start && start < first.end && end > first.end) {
		if (!first.anchored) {
			throw new Error(
				`${CHANGED}: ${node.type} at ${start}-${end} of the result starts in an edit and takes in the code after it. Insert directly before that code instead.`,
			);
		}
	}
	if (first && first.start <= start) {
		// Covers the node or cuts its start. A result node that starts inside replaced text and
		// outlasts it is compared as if it started with that text.
		if (first.end >= end) return null;
		if (first.start < start && first.end > start) {
			if (!exact || !first.replaces) return null;
			starts = [first.start];
		}
		if (!exact) {
			starts = [first.start + shift, first.end + first.shift];
			// Text that ends a line before a statement is a separate statement, never part of it.
			if (first.end === start && isStatement(node) && breaksLineAtEnd(first.text)) {
				starts = [first.end + first.shift];
			}
		}
		if (first.end > start) optional = edgeOptional(node, exact, first);
		shift = first.shift;
		i++;
	}
	let ends: number[] | undefined;
	for (; i < ranges.length; i++) {
		const r = ranges[i];
		if (r.start > end) break;
		if (r.end < end) {
			enclosing = true;
			shift = r.shift;
			continue;
		}
		if (r.start < end && r.end > end) {
			if (!exact || !r.replaces) return null;
			ends = [r.end];
		}
		// Starts at the end, or finishes the node from inside.
		if (!exact) {
			ends = [r.start + shift, r.end + r.shift];
			// Text on a new line after a statement must not continue it (ASI, `/` read as division).
			if (r.start === end && isStatement(node) && breaksLineAtStart(r.text)) {
				ends = [r.start + shift];
			}
		}
		if (r.start < end) optional = edgeOptional(node, exact, r);
		break;
	}
	return { starts, ends: ends ?? [end + shift], enclosing, optional };
}

/**
 * Summarizes `ast` against its own edited `ranges`, with every position in result offsets. The
 * result tree's ranges carry a zero shift, since its positions are result offsets already.
 */
function summarize(ast: object, ranges: Range[], length: number, exact: boolean): Summary {
	const keys: Summary['keys'] = new Map();
	const alternatives: Summary['alternatives'] = [];
	const found: Summary['found'] = new Map();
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
		const placed = classify(node, ranges, exact);
		if (!placed) return;
		const data = placed.enclosing ? '' : signature(node);
		const nodeKeys = new Set<string>();
		for (const start of placed.starts) {
			for (const end of placed.ends) nodeKeys.add(`${node.type} ${start}-${end} ${data}`);
		}
		for (const key of nodeKeys) found.set(key, (found.get(key) ?? 0) + 1);
		if (placed.optional) return;
		if (nodeKeys.size > 1) {
			alternatives.push({ keys: [...nodeKeys], node });
			return;
		}
		const [key] = nodeKeys;
		const entry = keys.get(key);
		if (entry) entry.count++;
		else keys.set(key, { count: 1, node });
	});
	return { keys, alternatives, found, text };
}

function compare(before: Summary, after: Summary, code: string): void {
	const missing = (node: Node) =>
		new Error(
			`${CHANGED}: ${node.type} at ${node.start}-${node.end} of the source is missing from the result. Replace the whole node instead.`,
		);
	for (const [key, { count, node }] of before.keys) {
		if ((after.found.get(key) ?? 0) < count) throw missing(node);
	}
	for (const { keys, node } of before.alternatives) {
		if (!keys.some((key) => after.found.has(key))) throw missing(node);
	}
	for (const [key, { count, node }] of after.keys) {
		if ((before.found.get(key) ?? 0) < count) {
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
