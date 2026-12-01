// Printing an `AstroRoot` tree, as returned by `parse()`, back to `.astro` source.
//
// Markup (elements, fragments, attributes, text, comments, doctype) is printed from the tree.
// JavaScript (frontmatter, expressions, spread attributes, `<script>` content) is copied from the
// original source by span, because the tree cannot be printed back to JavaScript. Elements and
// fragments nested inside a JavaScript region are printed from the tree again.
//
// Every walk here uses an explicit stack: JavaScript trees can nest tens of thousands of levels
// deep (a long `a + b + …` or `.then().then()…`), far beyond the call stack.

import { parseAstroSync } from '@astrojs/compiler-binding';
import { parseInfoOf } from './shared.js';

/** Options for {@link serialize}. */
export interface SerializeOptions {
	/**
	 * Print elements that have no children and no closing tag as `<x />`. When `false`, every
	 * element gets a closing tag, except HTML void elements such as `<br>`.
	 *
	 * @default true
	 */
	selfClose?: boolean;
	/**
	 * The source text the AST was parsed from. Only needed when the AST did not come straight
	 * from `parse()`, for example after `structuredClone()` or a trip through a worker.
	 */
	source?: string;
}

type Node = Record<string, any>;

/** HTML void elements: printed as `<br>` rather than `<br></br>` when `selfClose` is off. */
const VOID_ELEMENTS = new Set([
	'area',
	'base',
	'br',
	'col',
	'embed',
	'hr',
	'img',
	'input',
	'link',
	'meta',
	'param',
	'source',
	'track',
	'wbr',
]);

/**
 * Print an AST returned by `parse()` back to `.astro` source.
 *
 * Markup is printed from the AST, so elements, components, attributes, text, comments and the
 * doctype can be edited, added, moved or removed. JavaScript (the frontmatter, `{expressions}`,
 * spread attributes and `<script>` content) is copied from the source text instead: JavaScript
 * nodes can be kept, moved or removed, but not edited or created. Markup inside an expression can
 * be edited in place, and children can be added to or removed from it, but it cannot be replaced
 * by a new node.
 *
 * An unchanged AST prints back to its source, except that whitespace between attributes becomes
 * one space, self-closing tags end in ` />`, void elements such as `<br>` print as `<br />`, the
 * doctype prints as `<!DOCTYPE ...>`, and some unquoted attribute values (such as `href=/foo/`)
 * get quotes.
 *
 * @throws If `ast` is not the root returned by `parse()`; if the output would not parse back to
 * the same AST, for example because a JavaScript node was edited or a text node contains `<` or
 * `{`; or if the AST contains JavaScript and its source text is unknown (pass `options.source`).
 *
 * @example
 * ```js
 * import { parse } from '@astrojs/compiler-rs';
 * import { serialize } from '@astrojs/compiler-rs/utils';
 *
 * const { ast } = parse('<h1 class="title">Hello {name}!</h1>');
 * ast.body[0].openingElement.name.name = 'h2';
 * serialize(ast); // '<h2 class="title">Hello {name}!</h2>'
 * ```
 */
export function serialize(ast: Node, options: SerializeOptions = {}): string {
	if (ast?.type !== 'AstroRoot') {
		throw new Error(
			`serialize() expects the AstroRoot returned by parse(), not a "${ast?.type ?? ''}" node`,
		);
	}
	const source = options.source ?? parseInfoOf(ast)?.source;
	const output = new Printer(source, options.selfClose ?? true).root(ast);

	const reparsed = parseAstroSync(output);
	const error = reparsed.diagnostics.find((d) => d.severity === 'error');
	if (error) {
		throw new Error(`serialize() printed source that does not parse: ${error.text}`);
	}
	const path = firstDifference(ast, JSON.parse(reparsed.ast));
	if (path !== undefined) {
		throw new Error(
			`serialize() cannot print this AST faithfully: the output parses differently at \`${path}\`. JavaScript nodes can be kept, moved or removed, but not edited or created, and text cannot contain markup such as "<" or "{"`,
		);
	}
	return output;
}

// #region Printer

/** A markup node to print, or JavaScript to copy from the source with markup holes printed. */
type Task = string | { node: Node } | { js: [start: number, end: number]; subtree: unknown };

class Printer {
	private out = '';
	private stack: Task[] = [];

	constructor(
		private readonly source: string | undefined,
		private readonly selfClose: boolean,
	) {}

	root(ast: Node): string {
		const tasks: Task[] = [];
		const frontmatter = ast.frontmatter;
		const fm = optSpan(frontmatter);
		if (fm && fm[1] > fm[0]) {
			tasks.push({ js: fm, subtree: frontmatter.program });
			// The parser skips one newline after the closing fence; keep its line ending.
			tasks.push(this.source?.startsWith('\r\n', fm[1]) ? '\r\n' : '\n');
		}
		for (const node of array(ast.body)) tasks.push({ node });
		this.run(tasks);
		return this.out;
	}

	/** Runs `tasks` in order, along with every task they expand to. */
	private run(tasks: Task[]): void {
		this.schedule(tasks);
		let task: Task | undefined;
		while ((task = this.stack.pop()) !== undefined) {
			if (typeof task === 'string') this.out += task;
			else if ('node' in task) this.schedule(this.node(task.node));
			else this.schedule(this.js(task.js[0], task.js[1], task.subtree));
		}
	}

	private schedule(tasks: Task[]): void {
		for (let i = tasks.length - 1; i >= 0; i--) this.stack.push(tasks[i]);
	}

	// #region Markup

	private node(node: Node): Task[] {
		switch (node?.type) {
			case 'JSXElement':
				return this.element(node);
			case 'JSXFragment': {
				const children = array(node.children).map((child): Task => ({ node: child }));
				return isImplicitFragment(node) ? children : ['<>', ...children, '</>'];
			}
			case 'JSXText':
				return [strField(node, 'value')];
			case 'AstroComment':
				return ['<!--', strField(node, 'value'), '-->'];
			case 'AstroDoctype':
				return ['<!DOCTYPE ', strField(node, 'value'), '>'];
			case 'JSXExpressionContainer':
			case 'JSXSpreadChild':
				return this.braced(node, node.expression);
			default:
				throw new Error(`serialize() cannot print a node of type "${node?.type}"`);
		}
	}

	private element(node: Node): Task[] {
		const opening = node.openingElement;
		const name = tagName(opening?.name);
		const tasks: Task[] = [`<${name}`];
		for (const attribute of array(opening.attributes)) {
			tasks.push(' ', ...this.attribute(attribute));
		}
		const closing = node.closingElement;
		let children = array(node.children);
		// A self-closing `<script />` still has one empty `AstroScript` child.
		if (closing == null && children.every((c) => c?.type === 'AstroScript')) children = [];
		if (children.length === 0 && closing == null) {
			if (this.selfClose) return [...tasks, ' />'];
			if (VOID_ELEMENTS.has(name)) return [...tasks, '>'];
		}
		tasks.push('>');
		for (const child of children) {
			if (child?.type === 'AstroScript') {
				tasks.push({ js: [span(opening)[1], span(closing)[0]], subtree: child.program });
			} else {
				tasks.push({ node: child });
			}
		}
		tasks.push(`</${name}>`);
		return tasks;
	}

	private attribute(attribute: Node): Task[] {
		switch (attribute?.type) {
			case 'JSXSpreadAttribute':
				return this.braced(attribute, attribute.argument);
			case 'JSXAttribute':
				break;
			default:
				throw new Error(`serialize() cannot print an attribute of type "${attribute?.type}"`);
		}
		const value = attribute.value;
		const isContainer = value?.type === 'JSXExpressionContainer';
		// `{name}` shorthand: the container starts where the attribute does.
		const attributeSpan = optSpan(attribute);
		const valueSpan = optSpan(value);
		if (isContainer && attributeSpan && valueSpan && valueSpan[0] === attributeSpan[0]) {
			return this.braced(value, value.expression);
		}
		const name = tagName(attribute.name);
		if (value == null) return [name];
		if (value.type === 'Literal') return [name, '=', this.literal(value)];
		if (isContainer) {
			// ``name=`...` ``: the container has no braces, so it shares its expression's span.
			const expressionSpan = optSpan(value.expression);
			if (valueSpan && expressionSpan && sameSpan(valueSpan, expressionSpan)) {
				return [name, '=', { js: span(value), subtree: value.expression }];
			}
			return [name, '=', ...this.braced(value, value.expression)];
		}
		if (value.type === 'JSXElement' || value.type === 'JSXFragment') {
			return [name, '=', { node: value }];
		}
		throw new Error(`serialize() cannot print an attribute value of type "${value.type}"`);
	}

	/**
	 * Keeps the authored quoting while `value` allows it: the quote character of `raw`, or none
	 * when `raw` is `null` (an unquoted value). A literal without `raw` gets double quotes.
	 */
	private literal(literal: Node): string {
		const value = strField(literal, 'value');
		const raw = literal.raw;
		const bare = value !== '' && !value.endsWith('/') && !/[\s"'`=<>{}]/.test(value);
		if (bare && raw === null) return value;
		let quote = typeof raw === 'string' && raw.startsWith("'") ? "'" : '"';
		if (value.includes(quote)) {
			quote = quote === '"' ? "'" : '"';
			if (value.includes(quote)) {
				throw new Error(`serialize() cannot print an attribute value that contains both " and '`);
			}
		}
		return quote + value + quote;
	}

	// #endregion

	// #region JavaScript regions

	/** `{` + the inside of `container` (from its source) + `}`. */
	private braced(container: Node, expression: unknown): Task[] {
		const [start, end] = span(container);
		if (end < start + 2) {
			throw new Error(`serialize() found an invalid span ${start}..${end}`);
		}
		return ['{', { js: [start + 1, end - 1], subtree: expression }, '}'];
	}

	/**
	 * Copies `start..end` from the source, printing the outermost elements and fragments found in
	 * `subtree` from the tree in place of their source text.
	 */
	private js(start: number, end: number, subtree: unknown): Task[] {
		const holes = collectHoles(subtree)
			.map((hole) => ({ hole, span: this.holeSpan(hole, start, end) }))
			.sort((a, b) => a.span[0] - b.span[0]);
		const tasks: Task[] = [];
		let pos = start;
		for (const { hole, span } of holes) {
			const [holeStart, holeEnd] = span;
			if (holeStart < pos || holeEnd > end) {
				throw new Error(
					`serialize() found markup at ${holeStart}..${holeEnd} outside its JavaScript region ${start}..${end}`,
				);
			}
			tasks.push(this.slice(pos, holeStart), { node: hole });
			pos = holeEnd;
		}
		tasks.push(this.slice(pos, end));
		return tasks;
	}

	/**
	 * The source range a hole in the JavaScript region `start..end` replaces.
	 *
	 * An implicit fragment's span can take in whitespace around its children, up to the closing
	 * `}`, so it is clamped to the region and trimmed. Children with spans widen it, so children
	 * can be added, moved or removed.
	 */
	private holeSpan(hole: Node, start: number, end: number): [number, number] {
		const holeSpan = optSpan(hole);
		if (!holeSpan) {
			throw new Error(
				`serialize() needs source spans on a ${hole.type} node inside {...}: markup there can be edited in place, but not replaced by a new node`,
			);
		}
		if (!isImplicitFragment(hole)) return holeSpan;
		let holeStart = Math.max(holeSpan[0], start);
		let holeEnd = Math.max(Math.min(holeSpan[1], end), holeStart);
		const text = this.slice(holeStart, holeEnd);
		holeStart += text.length - text.trimStart().length;
		holeEnd -= text.length - text.trimEnd().length;
		for (const child of array(hole.children)) {
			const childSpan = optSpan(child);
			if (childSpan) {
				holeStart = Math.min(holeStart, childSpan[0]);
				holeEnd = Math.max(holeEnd, childSpan[1]);
			}
		}
		return [holeStart, holeEnd];
	}

	private slice(start: number, end: number): string {
		if (this.source === undefined) {
			throw new Error('serialize() needs the source text for JavaScript: pass { source }');
		}
		if (start > end || end > this.source.length) {
			throw new Error(`serialize() found a span ${start}..${end} outside the source`);
		}
		return this.source.slice(start, end);
	}

	// #endregion
}

/** The outermost elements and fragments in `subtree`. */
function collectHoles(subtree: unknown): Node[] {
	const holes: Node[] = [];
	const stack = [subtree];
	while (stack.length > 0) {
		const value = stack.pop();
		if (value === null || typeof value !== 'object') continue;
		const type = (value as Node).type;
		if (type === 'JSXElement' || type === 'JSXFragment') holes.push(value as Node);
		else for (const item of Object.values(value)) stack.push(item);
	}
	return holes;
}

/**
 * Sibling tags inside an expression are wrapped in a fragment with no `<>` in the source; its
 * opening fragment is zero-width.
 */
function isImplicitFragment(node: Node): boolean {
	const opening = optSpan(node.openingFragment);
	return node.type === 'JSXFragment' && opening !== undefined && opening[0] === opening[1];
}

function tagName(root: Node): string {
	// Member expressions nest to the left (`a.b.c` is `(a.b).c`), so walk without recursion.
	const parts: string[] = [];
	const stack: (Node | string)[] = [root];
	while (stack.length > 0) {
		const name = stack.pop() as Node | string;
		if (typeof name === 'string') parts.push(name);
		else if (name?.type === 'JSXIdentifier') parts.push(strField(name, 'name'));
		else if (name?.type === 'JSXNamespacedName') stack.push(name.name, ':', name.namespace);
		else if (name?.type === 'JSXMemberExpression') stack.push(name.property, '.', name.object);
		else throw new Error(`serialize() cannot print a name of type "${name?.type}"`);
	}
	return parts.join('');
}

function array(value: unknown): any[] {
	return Array.isArray(value) ? value : [];
}

function strField(node: Node, key: string): string {
	const value = node[key];
	if (typeof value !== 'string') {
		throw new Error(`serialize() expected a string "${key}" on a ${node.type} node`);
	}
	return value;
}

function optSpan(node: unknown): [number, number] | undefined {
	if (node === null || typeof node !== 'object') return undefined;
	const { start, end } = node as Node;
	return Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end >= 0
		? [start, end]
		: undefined;
}

function span(node: Node): [number, number] {
	const result = optSpan(node);
	if (!result) {
		throw new Error(
			`serialize() needs source spans on a ${node?.type} node: JavaScript nodes cannot be created`,
		);
	}
	return result;
}

function sameSpan(a: [number, number], b: [number, number]): boolean {
	return a[0] === b[0] && a[1] === b[1];
}

// #endregion

// #region Comparison

const IGNORED_KEYS = new Set(['start', 'end', 'selfClosing', 'closingElement']);

type Item = { node: unknown } | { text: string };

type Frame =
	| {
			kind: 'object';
			a: Node;
			b: Node;
			keys: string[];
			i: number;
			rawIgnored: boolean;
			root: boolean;
			segment: string;
	  }
	| { kind: 'array'; a: Item[]; b: Item[]; i: number; segment: string };

/**
 * Compare an input tree with the tree parsed from the printed output.
 *
 * Only keys present in `input` are compared, so hand-built nodes can omit fields. Spans, the root
 * `comments`, `selfClosing`/`closingElement` and the `raw` of text and attribute values (all
 * decided by the printer) are ignored. Adjacent text nodes are compared joined, since they parse
 * back as one. Returns the path of the first difference.
 */
function firstDifference(input: Node, reparsed: Node): string | undefined {
	const frames: Frame[] = [];
	const pathTo = (segment: string) =>
		(frames.map((f) => f.segment).join('') + segment).replace(/^\./, '');

	// Opens a frame for two containers, or compares two leaves. Returns false on a difference.
	const enter = (a: unknown, b: unknown, rawIgnored: boolean, root: boolean, segment: string) => {
		if (isObject(a) && isObject(b)) {
			frames.push({
				kind: 'object',
				a,
				b,
				keys: Object.keys(a),
				i: 0,
				rawIgnored: rawIgnored || a.type === 'JSXText',
				root,
				segment,
			});
			return true;
		}
		if (Array.isArray(a) && Array.isArray(b)) {
			const joinedA = joinText(a);
			const joinedB = joinText(b);
			if (joinedA.length !== joinedB.length) return false;
			frames.push({ kind: 'array', a: joinedA, b: joinedB, i: 0, segment });
			return true;
		}
		return sameLeaf(a, b);
	};

	if (!enter(input, reparsed, false, true, '')) return '';
	while (frames.length > 0) {
		const frame = frames[frames.length - 1];
		if (frame.kind === 'object') {
			if (frame.i >= frame.keys.length) {
				frames.pop();
				continue;
			}
			const key = frame.keys[frame.i++];
			const ignored =
				IGNORED_KEYS.has(key) ||
				(key === 'raw' && frame.rawIgnored) ||
				(frame.root && key === 'comments');
			// `JSON.stringify` drops `undefined`, which the Rust version compared from.
			if (ignored || frame.a[key] === undefined) continue;
			const rawIgnored = frame.a.type === 'JSXAttribute' && key === 'value';
			if (!enter(frame.a[key], frame.b[key] ?? null, rawIgnored, false, `.${key}`)) {
				return pathTo(`.${key}`);
			}
		} else {
			if (frame.i >= frame.a.length) {
				frames.pop();
				continue;
			}
			const i = frame.i++;
			const x = frame.a[i];
			const y = frame.b[i];
			const same =
				'node' in x && 'node' in y
					? enter(x.node, y.node, false, false, `[${i}]`)
					: 'text' in x && 'text' in y && x.text === y.text;
			if (!same) return pathTo(`[${i}]`);
		}
	}
	return undefined;
}

function isObject(value: unknown): value is Node {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sameLeaf(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	// The parser reads its input as UTF-8, so a lone surrogate comes back as U+FFFD.
	return typeof a === 'string' && typeof b === 'string' && toWellFormed(a) === b;
}

function toWellFormed(text: string): string {
	return text.replace(
		/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
		'\uFFFD',
	);
}

/** Children with each run of `JSXText` nodes joined into one value, and empty text dropped. */
function joinText(items: unknown[]): Item[] {
	const joined: Item[] = [];
	for (const item of items) {
		if (!isObject(item) || item.type !== 'JSXText') {
			joined.push({ node: item });
			continue;
		}
		const value = typeof item.value === 'string' ? item.value : '';
		const last = joined[joined.length - 1];
		if (value === '') continue;
		if (last && 'text' in last) last.text += value;
		else joined.push({ text: value });
	}
	return joined;
}

// #endregion
