import { parseAstroSync } from '@astrojs/compiler-binding';

type Node = Record<string, any>;

/**
 * Print an AST returned by `parse(source)` back to `.astro` source.
 *
 * Markup (elements, attributes, text, comments, doctypes) is printed from the AST, so it can be
 * edited, added, moved or removed. JavaScript (frontmatter, expressions, spread attributes and
 * `<script>` content) is copied from `source` by span, so JavaScript nodes can be moved or
 * removed, but not edited or created. An unchanged AST prints back to `source`, except that
 * whitespace inside tags is normalised, self-closing tags end in ` />`, doctypes print as
 * `<!DOCTYPE value>`, and unquoted attribute values that would read differently get quotes.
 *
 * @throws If the output does not parse back to the same AST, or if `ast` is the placeholder
 * `parse()` returns for source with errors.
 */
export function serialize(ast: Node, source: string): string {
	if (ast?.type !== 'AstroRoot') {
		throw new TypeError('serialize() expects the AstroRoot returned by parse()');
	}
	if (isPlaceholder(ast)) {
		throw new Error(
			'serialize() cannot print the placeholder AST that parse() returns for source with errors',
		);
	}
	const output = print(ast, source);
	const reparsed = parseAstroSync(output);
	const error = reparsed.diagnostics.find((d) => d.severity === 'error');
	if (error) {
		const at = error.labels[0];
		throw new Error(
			`serialize() printed source that does not parse: ${error.text}${at ? ` at ${at.line}:${at.column} of the output` : ''}. Text and comments cannot contain markup or JavaScript syntax such as "<", "{" or "-->".`,
		);
	}
	const difference = findDifference(ast, JSON.parse(reparsed.ast));
	if (difference) {
		throw new Error(
			`serialize() output parses differently at \`${path(difference)}\` (AST: ${describe(difference.a)}, output: ${describe(difference.b)}). JavaScript is copied from the source, so JavaScript nodes cannot be edited or created.`,
		);
	}
	return output;
}

/** `parse()` returns a lone zero-width `<this />` for source with errors. */
function isPlaceholder(ast: Node): boolean {
	const [element] = ast.body;
	return (
		ast.body.length === 1 &&
		element.type === 'JSXElement' &&
		element.end === 0 &&
		element.openingElement.name.name === 'this'
	);
}

// #region Printer

/** Text to print, a markup node to print, or a JavaScript region to copy. */
type Task = string | Node | Region;
type Region = [start: number, end: number, subtree: unknown];

function print(ast: Node, source: string): string {
	// Copies `start..end` from the source, printing the markup in `subtree` from the AST.
	const js = ([start, end, subtree]: Region): Task[] => {
		const tasks: Task[] = [];
		let pos = start;
		for (const [hole, holeStart, holeEnd] of holes(subtree, start, end, source)) {
			if (holeStart < pos) continue; // Nested in a hole already printed.
			tasks.push(source.slice(pos, holeStart), hole);
			pos = holeEnd;
		}
		tasks.push(source.slice(pos, end));
		return tasks;
	};

	const braced = (container: Node, expression: unknown): Task[] => [
		'{',
		[container.start + 1, container.end - 1, expression],
		'}',
	];

	const printed = new Set<Node>();
	const markup = (node: Node): Task[] => {
		// Also catches a node inside itself, which would otherwise never finish printing.
		if (printed.has(node)) throw new TypeError('serialize() found the same node twice in the AST');
		printed.add(node);
		switch (node.type) {
			case 'JSXElement':
				return element(node);
			case 'JSXFragment':
				return isImplicitFragment(node) ? node.children : ['<>', ...node.children, '</>'];
			case 'JSXText':
				return [str(node, 'value')];
			case 'AstroComment':
				return [`<!--${str(node, 'value')}-->`];
			case 'AstroDoctype': {
				// The parser reads any `<!...>` as a doctype: copy the others (`<![CDATA[x]]>`).
				const text = node.end > node.start ? source.slice(node.start, node.end) : '';
				return [text && !/^<!doctype/i.test(text) ? text : `<!DOCTYPE ${str(node, 'value')}>`];
			}
			case 'AstroScript':
				return [[node.program.start, node.program.end, node.program]];
			case 'JSXExpressionContainer':
			case 'JSXSpreadChild':
				return braced(node, node.expression);
			default:
				throw new Error(`serialize() cannot print a node of type "${node.type}"`);
		}
	};

	const element = (node: Node): Task[] => {
		const opening = node.openingElement;
		const name = jsxName(opening.name);
		const tasks: Task[] = [`<${name}`];
		for (const attr of opening.attributes) tasks.push(' ', ...attribute(attr));
		if (opening.selfClosing) return [...tasks, ' />'];
		return [...tasks, '>', ...node.children, `</${name}>`];
	};

	const attribute = (attr: Node): Task[] => {
		if (attr.type === 'JSXSpreadAttribute') return braced(attr, attr.argument);
		const { value } = attr;
		const isContainer = value?.type === 'JSXExpressionContainer';
		// `{name}` shorthand: the container starts where the attribute does.
		if (isContainer && value.start === attr.start) return braced(value, value.expression);
		const name = jsxName(attr.name);
		if (value == null) return [name];
		if (value.type === 'Literal') return [`${name}=${literal(value)}`];
		if (!isContainer) return [`${name}=`, value];
		// ``name=`...` ``: the container has no braces and shares its expression's span.
		if (value.start === value.expression.start) {
			return [`${name}=`, [value.start, value.end, value.expression]];
		}
		return [`${name}=`, ...braced(value, value.expression)];
	};

	const tasks: Task[] = [];
	const { frontmatter } = ast;
	if (frontmatter && frontmatter.end > frontmatter.start) {
		tasks.push([frontmatter.start, frontmatter.end, frontmatter.program]);
		// The parser skips one newline after the closing fence.
		tasks.push(/^\r?\n/.exec(source.slice(frontmatter.end, frontmatter.end + 2))?.[0] ?? '');
	}
	// An explicit stack: markup nested in JavaScript can be deeper than the call stack allows.
	const stack = [...tasks, ...ast.body].reverse();
	let out = '';
	let task: Task | undefined;
	while ((task = stack.pop()) !== undefined) {
		if (typeof task === 'string') {
			out += task;
			continue;
		}
		const next = Array.isArray(task) ? js(task as Region) : markup(task);
		for (let i = next.length - 1; i >= 0; i--) stack.push(next[i]);
	}
	return out;
}

/** Keeps the authored quotes, or none, unless `value` needs others. */
function literal(node: Node): string {
	const value = str(node, 'value');
	const { raw } = node;
	if (raw === null && value !== '' && !value.endsWith('/') && !/[\s"'`=<>{}]/.test(value)) {
		return value;
	}
	let quote = raw?.startsWith("'") ? "'" : '"';
	if (value.includes(quote)) quote = quote === '"' ? "'" : '"';
	return quote + value + quote;
}

function jsxName(name: Node): string {
	switch (name.type) {
		case 'JSXIdentifier':
			return str(name, 'name');
		case 'JSXNamespacedName':
			return `${jsxName(name.namespace)}:${jsxName(name.name)}`;
		case 'JSXMemberExpression':
			return `${jsxName(name.object)}.${jsxName(name.property)}`;
		default:
			throw new Error(`serialize() cannot print a name of type "${name.type}"`);
	}
}

/** A string field: the comparison skips missing ones, so they must not print as "undefined". */
function str(node: Node, key: string): string {
	if (typeof node[key] !== 'string') {
		throw new TypeError(`serialize() expects a string \`${key}\` on a ${node.type} node`);
	}
	return node[key];
}

/**
 * The outermost elements and fragments in the JavaScript `subtree` at `start..end`, with the
 * source range each replaces, in source order. Markup outside that range, reached through
 * properties the parser does not produce (a walker's `data`, `parent` links), is skipped.
 */
function holes(
	subtree: unknown,
	start: number,
	end: number,
	source: string,
): [Node, number, number][] {
	const found: [Node, number, number][] = [];
	const seen = new Set<unknown>();
	// An explicit stack: JavaScript can nest far deeper than the call stack allows.
	const stack = [subtree];
	while (stack.length > 0) {
		const value = stack.pop();
		if (value === null || typeof value !== 'object' || seen.has(value)) continue;
		seen.add(value);
		const node = value as Node;
		if (node.type !== 'JSXElement' && node.type !== 'JSXFragment') {
			for (const child of Object.values(node)) stack.push(child);
			continue;
		}
		let holeStart: number = node.start;
		let holeEnd: number = node.end;
		if (isImplicitFragment(node)) {
			// Its span can take in the whitespace around its children, up to the closing `}`.
			holeEnd = Math.min(holeEnd, end);
			const text = source.slice(holeStart, holeEnd);
			holeStart += text.length - text.trimStart().length;
			holeEnd -= text.length - text.trimEnd().length;
		}
		if (start <= holeStart && holeStart <= holeEnd && holeEnd <= end) {
			found.push([node, holeStart, holeEnd]);
		}
	}
	return found.sort((a, b) => a[1] - b[1] || b[2] - a[2]);
}

/** Sibling tags in an expression are wrapped in a fragment with a zero-width `<>`. */
function isImplicitFragment(node: Node): boolean {
	return node.type === 'JSXFragment' && node.openingFragment.start === node.openingFragment.end;
}

// #endregion

// #region Comparison

type Pair = { a: any; b: any; key: string; up?: Pair };

/** Decided by the printer: a closing tag always repeats the opening name. */
const IGNORED_KEYS = new Set(['start', 'end', 'closingElement']);

/**
 * Compares the keys of `input` that `output` also has (so hand-built nodes can omit fields, and
 * nodes can carry extra properties), ignoring spans and the quoting of text and attribute values.
 * Adjacent text nodes are compared joined, as they parse back as one.
 */
function findDifference(input: Node, output: Node): Pair | undefined {
	// An explicit stack: JavaScript can nest far deeper than the call stack allows.
	const stack: Pair[] = [{ a: input, b: output, key: '' }];
	let pair: Pair | undefined;
	while ((pair = stack.pop())) {
		const { a, b } = pair;
		if (Array.isArray(a) && Array.isArray(b)) {
			const [x, y] = [joinText(a), joinText(b)];
			if (x.length !== y.length) return pair;
			x.forEach((item, i) => stack.push({ a: item, b: y[i], key: `[${i}]`, up: pair }));
		} else if (isObject(a) && isObject(b)) {
			for (const key of Object.keys(a)) {
				if (a[key] === undefined || !(key in b) || ignored(pair, key)) continue;
				stack.push({ a: a[key], b: b[key], key: `.${key}`, up: pair });
			}
		} else if (a !== b) {
			return pair;
		}
	}
	return undefined;
}

function ignored({ a, up }: Pair, key: string): boolean {
	if (IGNORED_KEYS.has(key)) return true;
	if (key === 'raw') return a.type === 'JSXText' || up?.a.type === 'JSXAttribute';
	// At the root: comments, and a removed frontmatter, which parses back as an empty one.
	return !up && (key === 'comments' || (key === 'frontmatter' && a.frontmatter === null));
}

function joinText(items: unknown[]): unknown[] {
	const joined: Node[] = [];
	for (const item of items) {
		if (!isObject(item) || item.type !== 'JSXText') {
			joined.push(item as Node);
		} else if (item.value !== '') {
			const last = joined[joined.length - 1];
			if (last?.type === 'JSXText') last.value += item.value;
			else joined.push({ type: 'JSXText', value: item.value });
		}
	}
	return joined;
}

function path(pair: Pair): string {
	let result = '';
	for (let p: Pair | undefined = pair; p; p = p.up) result = p.key + result;
	return result.slice(1);
}

function isObject(value: unknown): value is Node {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function describe(value: unknown): string {
	if (Array.isArray(value)) return `${value.length} items`;
	if (isObject(value)) return `${value.type ?? 'object'} node`;
	const text = JSON.stringify(value) ?? String(value);
	return text.length > 60 ? `${text.slice(0, 57)}...` : text;
}

// #endregion
