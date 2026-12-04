import { type Context, print, type Visitors } from 'esrap';
import tsx from 'esrap/languages/tsx';

type Node = { type: string; [key: string]: any };
type Comment = { type: 'Line' | 'Block'; value: string; start: number; end: number };

/**
 * Prints a node returned by `parse()` back to `.astro` source. Formatting is not preserved.
 */
export function serialize(node: Node): string {
	if (typeof node?.type !== 'string') {
		throw new TypeError('serialize() expects a node returned by parse()');
	}

	const { leading, trailing } = attachComments(node.type === 'AstroRoot' ? node : undefined);
	const visitors = {
		...tsx({
			getLeadingComments: (node) => leading.get(node),
			getTrailingComments: (node) => trailing.get(node),
		}),
		...astroVisitors,
	} as Visitors;
	return print(node, visitors).code;
}

const astroVisitors: Record<string, (node: Node, context: Context) => void> = {
	AstroRoot(node, context) {
		if (node.frontmatter) context.visit(node.frontmatter);
		for (const child of node.body) context.visit(child);
	},
	AstroFrontmatter(node, context) {
		// `parse()` returns a missing frontmatter as an empty one.
		if (node.end <= node.start) return;
		context.write('---');
		context.newline();
		context.visit(node.program);
		context.newline();
		context.write('---');
		context.newline();
	},
	AstroScript(node, context) {
		if (node.program.body.length === 0) return context.visit(node.program);
		// Dedent so `</script>` lines up with `<script>`.
		context.newline();
		context.visit(node.program);
		context.dedent();
		context.newline();
		context.indent();
	},
	AstroDoctype(node, context) {
		context.write(`<!DOCTYPE ${node.value}>`);
	},
	AstroComment(node, context) {
		context.write(`<!--${node.value}-->`);
	},
	JSXElement(node, context) {
		// Close with the opening name, so renaming a tag only needs `openingElement`.
		const { openingElement, children } = node;
		context.visit(openingElement);
		if (openingElement.selfClosing) return;
		context.indent();
		for (const child of children) context.visit(child);
		context.dedent();
		context.write('</');
		context.visit(openingElement.name);
		context.write('>');
	},
	JSXText(node, context) {
		// Astro doesn't decode entities, so `value` is the source text.
		context.write(node.value);
	},
	JSXAttribute(node, context) {
		context.visit(node.name);
		if (node.value?.type === 'Literal') {
			const quote = node.value.value.includes('"') ? "'" : '"';
			context.write(`=${quote}${node.value.value}${quote}`);
		} else if (node.value) {
			context.write('=');
			context.visit(node.value);
		}
	},
};

const JAVASCRIPT_IN_MARKUP = new Set([
	'AstroFrontmatter',
	'AstroScript',
	'JSXExpressionContainer',
	'JSXEmptyExpression',
	'JSXSpreadAttribute',
	'JSXSpreadChild',
]);

function attachComments(root: Node | undefined) {
	const leading = new Map<Node, Comment[]>();
	const trailing = new Map<Node, Comment[]>();
	for (const comment of (root?.comments ?? []) as Comment[]) {
		let parent = root as Node;
		let children = childNodes(parent);
		for (;;) {
			const container = children.find(
				(child) => child.start <= comment.start && comment.end <= child.end,
			);
			if (!container) break;
			parent = container;
			children = childNodes(container);
		}

		const isMarkup = /^(JSX|Astro)/.test(parent.type) && !JAVASCRIPT_IN_MARKUP.has(parent.type);
		// esrap would print these as text.
		if (isMarkup) continue;

		const next = children.find((child) => comment.end <= child.start);
		const previous = children.filter((child) => child.end <= comment.start).pop();
		if (next) add(leading, next, comment);
		else if (previous) add(trailing, previous, comment);
		else add(leading, parent, comment);
	}
	return { leading, trailing };
}

function childNodes(node: Node): Node[] {
	const children: Node[] = [];
	for (const [key, value] of Object.entries(node)) {
		if (key === 'comments') continue;
		for (const child of Array.isArray(value) ? value : [value]) {
			if (typeof child?.type === 'string' && typeof child.start === 'number') children.push(child);
		}
	}
	return children.sort((a, b) => a.start - b.start);
}

function add(map: Map<Node, Comment[]>, node: Node, comment: Comment) {
	const comments = map.get(node);
	if (comments) comments.push(comment);
	else map.set(node, [comment]);
}
