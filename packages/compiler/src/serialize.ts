type Node = Record<string, any>;

/**
 * Prints a node returned by `parse(source)`, usually the root, back to `.astro` source.
 *
 * Markup (elements, attributes, text, comments, doctypes) is printed from the AST, so it can be
 * edited, added, moved or removed. JavaScript (frontmatter, expressions, spread attributes and
 * `<script>` content) is copied from `source` by span, so it can be moved or removed, but edits to
 * it are not printed. Formatting inside tags is normalised: single spaces between attributes,
 * ` />` for self-closing tags and `<!DOCTYPE value>` for doctypes.
 *
 * The output is not validated: call `parse()` on it to check that it parses as intended.
 */
export function serialize(node: Node, source: string): string {
	if (typeof node?.type !== 'string') {
		throw new TypeError('serialize() expects a node returned by parse()');
	}
	if (node.type === 'AstroRoot' && isErrorPlaceholder(node)) {
		throw new Error('serialize() cannot print the AST of a source with parse errors');
	}
	return print(node, source);
}

/** On parse errors, `parse()` returns an AST holding only a zero-width `<this />`. */
function isErrorPlaceholder(ast: Node): boolean {
	const [first] = ast.body;
	return (
		ast.body.length === 1 &&
		first.type === 'JSXElement' &&
		first.end === 0 &&
		first.openingElement.name.name === 'this'
	);
}

/** A range of JavaScript to copy from the source, with the markup inside it printed from the AST. */
class JavaScript {
	constructor(
		readonly start: number,
		readonly end: number,
		readonly ast: unknown,
	) {}
}

type Task = string | Node | JavaScript;

function print(root: Node, source: string): string {
	const printed = new Set<Node>();

	function expand(task: Node | JavaScript): Task[] {
		if (task instanceof JavaScript) return copyJavaScript(task);
		if (printed.has(task)) throw new TypeError('serialize() found the same node twice in the AST');
		printed.add(task);
		return printNode(task);
	}

	function copyJavaScript({ start, end, ast }: JavaScript): Task[] {
		const tasks: Task[] = [];
		let offset = start;
		for (const markup of findMarkup(ast, start, end, source)) {
			if (markup.start < offset) continue;
			tasks.push(source.slice(offset, markup.start), markup.node);
			offset = markup.end;
		}
		tasks.push(source.slice(offset, end));
		return tasks;
	}

	function printNode(node: Node): Task[] {
		switch (node.type) {
			case 'AstroRoot':
				return [...printFrontmatter(node.frontmatter), ...node.body];
			case 'JSXElement':
				return printElement(node);
			case 'JSXFragment':
				return isImplicitFragment(node) ? node.children : ['<>', ...node.children, '</>'];
			case 'JSXText':
				return [stringField(node, 'value')];
			case 'AstroComment':
				return [`<!--${stringField(node, 'value')}-->`];
			case 'AstroDoctype': {
				// The parser stores any `<!...>` as a doctype, so copy the ones that are not.
				const text = node.end > node.start ? source.slice(node.start, node.end) : '';
				if (text && !/^<!doctype/i.test(text)) return [text];
				return [`<!DOCTYPE ${stringField(node, 'value')}>`];
			}
			case 'AstroScript':
				return [new JavaScript(node.program.start, node.program.end, node.program)];
			case 'JSXExpressionContainer':
			case 'JSXSpreadChild':
				return printBraces(node, node.expression);
			default:
				throw new Error(`serialize() cannot print a node of type "${node.type}"`);
		}
	}

	function printFrontmatter(frontmatter: Node | null | undefined): Task[] {
		if (!frontmatter || frontmatter.end <= frontmatter.start) return [];
		const fence = new JavaScript(frontmatter.start, frontmatter.end, frontmatter.program);
		// The parser skips one newline after the closing fence.
		const newline = /^\r?\n/.exec(source.slice(frontmatter.end, frontmatter.end + 2));
		return newline ? [fence, newline[0]] : [fence];
	}

	function printElement(node: Node): Task[] {
		const { name, attributes, selfClosing } = node.openingElement;
		const tagName = printName(name);
		const tasks: Task[] = [`<${tagName}`];
		for (const attribute of attributes) tasks.push(' ', ...printAttribute(attribute));
		if (selfClosing) return [...tasks, ' />'];
		return [...tasks, '>', ...node.children, `</${tagName}>`];
	}

	function printAttribute(attribute: Node): Task[] {
		if (attribute.type === 'JSXSpreadAttribute') return printBraces(attribute, attribute.argument);

		const { value } = attribute;
		const isExpression = value?.type === 'JSXExpressionContainer';
		const isShorthand = isExpression && value.start === attribute.start;
		if (isShorthand) return printBraces(value, value.expression);

		const name = printName(attribute.name);
		if (value == null) return [name];
		if (value.type === 'Literal') return [`${name}=${printAttributeValue(value)}`];
		if (!isExpression) return [`${name}=`, value];

		const isTemplateLiteral = value.start === value.expression.start;
		if (isTemplateLiteral)
			return [`${name}=`, new JavaScript(value.start, value.end, value.expression)];
		return [`${name}=`, ...printBraces(value, value.expression)];
	}

	function printBraces(container: Node, expression: unknown): Task[] {
		return ['{', new JavaScript(container.start + 1, container.end - 1, expression), '}'];
	}

	// Uses a stack rather than recursion, since markup nested in JavaScript can be arbitrarily deep.
	const stack: Task[] = [root];
	let output = '';
	while (stack.length > 0) {
		const task = stack.pop()!;
		if (typeof task === 'string') {
			output += task;
			continue;
		}
		const next = expand(task);
		for (let index = next.length - 1; index >= 0; index--) stack.push(next[index]);
	}
	return output;
}

function printAttributeValue(literal: Node): string {
	const value = stringField(literal, 'value');
	const canBeUnquoted =
		literal.raw === null && value !== '' && !value.endsWith('/') && !/[\s"'`=<>{}]/.test(value);
	if (canBeUnquoted) return value;

	let quote = literal.raw?.startsWith("'") ? "'" : '"';
	if (value.includes(quote)) quote = quote === '"' ? "'" : '"';
	return quote + value + quote;
}

function printName(name: Node): string {
	switch (name.type) {
		case 'JSXIdentifier':
			return stringField(name, 'name');
		case 'JSXNamespacedName':
			return `${printName(name.namespace)}:${printName(name.name)}`;
		case 'JSXMemberExpression':
			return `${printName(name.object)}.${printName(name.property)}`;
		default:
			throw new Error(`serialize() cannot print a name of type "${name.type}"`);
	}
}

/** Missing string fields would print as "undefined" and still pass the comparison. */
function stringField(node: Node, key: string): string {
	if (typeof node[key] !== 'string') {
		throw new TypeError(`serialize() expects a string \`${key}\` on a ${node.type} node`);
	}
	return node[key];
}

interface Markup {
	node: Node;
	start: number;
	end: number;
}

/**
 * Finds the outermost elements and fragments inside the JavaScript `ast` spanning `start..end`, in
 * source order. Markup outside that range is reachable only through properties added after parsing
 * (such as a walker's `parent` or `data`) and is ignored.
 */
function findMarkup(ast: unknown, start: number, end: number, source: string): Markup[] {
	const found: Markup[] = [];
	const visited = new Set<unknown>();
	const stack = [ast];
	while (stack.length > 0) {
		const value = stack.pop();
		if (value === null || typeof value !== 'object' || visited.has(value)) continue;
		visited.add(value);

		const node = value as Node;
		if (node.type !== 'JSXElement' && node.type !== 'JSXFragment') {
			stack.push(...Object.values(node));
			continue;
		}
		const markup = { node, start: node.start, end: node.end };
		if (isImplicitFragment(node)) {
			// Its span includes the whitespace around its children, sometimes up to the closing `}`.
			markup.end = Math.min(markup.end, end);
			const text = source.slice(markup.start, markup.end);
			markup.start += text.length - text.trimStart().length;
			markup.end -= text.length - text.trimEnd().length;
		}
		if (start <= markup.start && markup.start <= markup.end && markup.end <= end) {
			found.push(markup);
		}
	}
	return found.sort((a, b) => a.start - b.start || b.end - a.end);
}

/** Sibling tags in an expression are wrapped in a fragment with a zero-width `<>`. */
function isImplicitFragment(node: Node): boolean {
	return node.type === 'JSXFragment' && node.openingFragment.start === node.openingFragment.end;
}
