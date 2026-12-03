import { type Context, print, type Visitors } from 'esrap';
import tsx from 'esrap/languages/tsx';

type Node = { type: string; [key: string]: any };
type Comment = { type: 'Line' | 'Block'; value: string; start: number; end: number };

/**
 * Prints a node returned by `parse()`, usually the root, back to `.astro` source.
 *
 * The output is printed from the AST alone, so edits to any node are reflected, but formatting is
 * not preserved: JavaScript is reformatted, attributes are separated by single spaces, and
 * shorthand attributes and implicit fragments are printed in their long form. A literal's `raw`
 * takes precedence over its `value`, so remove `raw` when changing `value`.
 *
 * When printing the root, comments in the frontmatter, scripts and expressions are kept.
 * Comments between attributes are dropped.
 *
 * The output is not validated: call `parse()` on it to check that it parses as intended.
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
		// The parser represents a missing frontmatter as an empty one at offset 0.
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
		// Put the code on its own lines, with `</script>` back at the element's indentation.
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
		// Close with the opening name, so renaming a tag or building one only needs `openingElement`.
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
		// Astro does not decode entities, so `value` is the text as written.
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

/** Node types that contain JavaScript, and so can contain comments, inside markup. */
const JAVASCRIPT_IN_MARKUP = new Set([
	'AstroFrontmatter',
	'AstroScript',
	'JSXExpressionContainer',
	'JSXEmptyExpression',
	'JSXSpreadAttribute',
	'JSXSpreadChild',
]);

/**
 * Attaches each comment to the node it precedes, or else to the node it follows, among the
 * children of the innermost node containing it. Comments in markup, such as between attributes,
 * would print as text and are dropped.
 */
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
