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

	function print(node: Node): string {
		switch (node.type) {
			case 'AstroRoot':
				return printFrontmatter(node.frontmatter) + printAll(node.body);
			case 'JSXElement':
				return printElement(node);
			case 'JSXFragment':
				if (isImplicitFragment(node)) return printAll(node.children);
				return `<>${printAll(node.children)}</>`;
			case 'JSXText':
				return node.value;
			case 'AstroComment':
				return `<!--${node.value}-->`;
			case 'AstroDoctype':
				return printDoctype(node);
			case 'AstroScript':
				return printJavaScript(node.program);
			case 'JSXExpressionContainer':
			case 'JSXSpreadChild':
				return printJavaScript(node);
			default:
				throw new Error(`serialize() cannot print a node of type "${node.type}"`);
		}
	}

	function printAll(nodes: Node[]): string {
		return nodes.map(print).join('');
	}

	function printFrontmatter(frontmatter: Node | null | undefined): string {
		if (!frontmatter || frontmatter.end <= frontmatter.start) return '';
		// The parser skips one newline after the closing fence.
		const { end } = frontmatter;
		const newline = /^\r?\n/.exec(source.slice(end, end + 2))?.[0] ?? '';
		return printJavaScript(frontmatter) + newline;
	}

	function printDoctype(node: Node): string {
		// The parser stores any `<!...>` as a doctype, so copy the ones that are not.
		const text = node.end > node.start ? source.slice(node.start, node.end) : '';
		if (text && !/^<!doctype/i.test(text)) return text;
		return `<!DOCTYPE ${node.value}>`;
	}

	function printElement({ openingElement, children }: Node): string {
		const name = printName(openingElement.name);
		const attributes = openingElement.attributes.map(
			(attribute: Node) => ` ${printAttribute(attribute)}`,
		);
		if (openingElement.selfClosing) return `<${name}${attributes.join('')} />`;
		return `<${name}${attributes.join('')}>${printAll(children)}</${name}>`;
	}

	function printAttribute(attribute: Node): string {
		if (attribute.type === 'JSXSpreadAttribute') return printJavaScript(attribute);

		const { value } = attribute;
		// The shorthand `{name}` is parsed as `name={name}`, with the value spanning the attribute.
		const isShorthand = value?.type === 'JSXExpressionContainer' && value.start === attribute.start;
		if (isShorthand) return printJavaScript(value);

		const name = printName(attribute.name);
		if (value == null) return name;
		if (value.type === 'Literal') return `${name}=${printAttributeValue(value)}`;
		if (value.type === 'JSXExpressionContainer') return `${name}=${printJavaScript(value)}`;
		return `${name}=${print(value)}`;
	}

	/** Copies `node` from the source, printing the markup inside it from the AST. */
	function printJavaScript(node: Node): string {
		let output = '';
		let offset = node.start;
		for (const markup of findMarkup(node)) {
			if (markup.start < offset) continue;
			output += source.slice(offset, markup.start) + print(markup);
			offset = markup.end;
		}
		return output + source.slice(offset, node.end);
	}

	return print(node);
}

function printAttributeValue(literal: Node): string {
	const { value, raw } = literal;
	const canBeUnquoted =
		raw === null && value !== '' && !value.endsWith('/') && !/[\s"'`=<>{}]/.test(value);
	if (canBeUnquoted) return value;

	let quote = raw?.startsWith("'") ? "'" : '"';
	if (value.includes(quote)) quote = quote === '"' ? "'" : '"';
	return quote + value + quote;
}

function printName(name: Node): string {
	switch (name.type) {
		case 'JSXIdentifier':
			return name.name;
		case 'JSXNamespacedName':
			return `${printName(name.namespace)}:${printName(name.name)}`;
		case 'JSXMemberExpression':
			return `${printName(name.object)}.${printName(name.property)}`;
		default:
			throw new Error(`serialize() cannot print a name of type "${name.type}"`);
	}
}

/**
 * Finds the outermost elements and fragments inside the JavaScript `node`, in source order.
 * Markup outside its span is reachable only through properties added after parsing (such as a
 * walker's `parent` or `data`) and is ignored.
 */
function findMarkup(node: Node): Node[] {
	const found: Node[] = [];
	const visited = new Set<unknown>();
	// A stack rather than recursion: JavaScript can nest deeper than the call stack allows.
	const stack: unknown[] = Object.values(node);
	while (stack.length > 0) {
		const value = stack.pop();
		if (value === null || typeof value !== 'object' || visited.has(value)) continue;
		visited.add(value);

		const child = value as Node;
		if (child.type !== 'JSXElement' && child.type !== 'JSXFragment') {
			stack.push(...Object.values(child));
		} else if (node.start <= child.start && child.end <= node.end) {
			found.push(child);
		}
	}
	return found.sort((a, b) => a.start - b.start || b.end - a.end);
}

/** Sibling tags in an expression are wrapped in a fragment with a zero-width `<>`. */
function isImplicitFragment(node: Node): boolean {
	return node.type === 'JSXFragment' && node.openingFragment.start === node.openingFragment.end;
}
