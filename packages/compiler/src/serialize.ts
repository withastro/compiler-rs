import { type Context, print, type Visitors } from 'esrap';
import tsx from 'esrap/languages/tsx';
import {
	type Comment,
	leadingComments,
	danglingComments,
	type Node,
	trailingComments,
} from './comments.js';

/**
 * Prints a node returned by `parse()`, usually the root, back to `.astro` source.
 *
 * The output is printed from the AST alone, so edits to any node are reflected, but formatting is
 * not preserved: JavaScript is reformatted, attributes are separated by single spaces, and
 * shorthand attributes and implicit fragments are printed in their long form. A literal's `raw`
 * takes precedence over its `value`, so remove `raw` when changing `value`.
 *
 * Comments are attached to nodes by `parse()`, so they follow a node when it is moved or printed
 * on its own. Nodes built by hand, or an AST that went through `JSON.stringify()`, have none.
 *
 * The output is not validated: call `parse()` on it to check that it parses as intended.
 */
export function serialize(node: Node): string {
	if (typeof node?.type !== 'string') {
		throw new TypeError('serialize() expects a node returned by parse()');
	}

	const visitors = {
		...tsx({
			getLeadingComments: (node) => leadingComments.get(node as Node),
			getTrailingComments: (node) => trailingComments.get(node as Node),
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
		writeProgramEnd(node.program, context);
		context.newline();
		context.write('---');
		context.newline();
	},
	AstroScript(node, context) {
		if (node.program.body.length === 0 && !danglingComments.has(node.program)) return;
		// Put the code on its own lines, with `</script>` back at the element's indentation.
		context.newline();
		context.visit(node.program);
		writeProgramEnd(node.program, context);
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
	JSXOpeningElement(node, context) {
		context.write('<');
		context.visit(node.name);
		if (node.typeArguments) context.visit(node.typeArguments);
		for (const attribute of node.attributes) {
			writeMarkupComments(attribute, context);
			context.write(' ');
			context.visit(attribute);
		}
		writeMarkupComments(node, context);
		context.write(node.selfClosing ? ' />' : '>');
	},
	JSXEmptyExpression(node, context) {
		for (const comment of danglingComments.get(node) ?? []) writeComment(comment, context);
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

function writeMarkupComments(node: Node, context: Context) {
	for (const comment of danglingComments.get(node) ?? []) {
		context.write(' {');
		writeComment(comment, context);
		context.write('}');
	}
}

function writeProgramEnd(program: Node, context: Context) {
	const comments = danglingComments.get(program) ?? [];
	comments.forEach((comment, i) => {
		if (i > 0 || program.body.length > 0) context.newline();
		context.write(commentText(comment));
	});
}

function writeComment(comment: Comment, context: Context) {
	context.write(commentText(comment));
	if (comment.type === 'Line') context.newline();
}

function commentText(comment: Comment) {
	return comment.type === 'Block' ? `/*${comment.value}*/` : `//${comment.value}`;
}
