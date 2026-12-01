import type {
	AstroComment,
	AstroDoctype,
	AstroFrontmatter,
	AstroScript,
	ComponentNode,
	CustomElementNode,
	ElementNode,
	FragmentNode,
	JSXExpressionContainer,
	JSXSpreadChild,
	JSXText,
	LiteralNode,
	Node,
	ParentNode,
	RootNode,
	TagLikeNode,
	WhitespaceNode,
} from './ast.js';

/**
 * Called by {@link walk} for each node.
 *
 * @param node The node being visited.
 * @param parent The node holding `node`; `undefined` for the node the walk started from.
 * @param index The position of `node` when `parent[key]` is an array, otherwise `undefined`.
 * @param key The property of `parent` holding `node`, so `parent[key] === node` or
 * `parent[key][index] === node`.
 * @returns `false` to skip the children of `node`. Any other value continues the walk.
 */
export type Visitor = (node: Node, parent?: Node, index?: number, key?: string) => void | boolean;

/**
 * Called by {@link walkAsync} for each node. Like {@link Visitor}, but may return a promise, which
 * is awaited before the walk goes on.
 */
export type AsyncVisitor = (
	node: Node,
	parent?: Node,
	index?: number,
	key?: string,
) => void | boolean | Promise<void | boolean>;

function isNode(value: unknown): value is Node {
	return (
		typeof value === 'object' &&
		value !== null &&
		typeof (value as { type?: unknown }).type === 'string'
	);
}

// The root's `comments` holds JavaScript comments, which are not nodes. `parent` is declared on
// every node type as the back-reference to its parent, so following it would loop; other
// back-references a caller adds do.
function isChildKey(node: Node, key: string): boolean {
	return key !== 'parent' && !(key === 'comments' && node.type === 'AstroRoot');
}

function start(node: Node): Frame[] {
	if (!isNode(node)) throw new TypeError('walk: expected an AST node with a string `type`');
	return [{ node, parent: undefined, index: undefined, key: undefined }];
}

interface Frame {
	node: Node;
	parent: Node | undefined;
	index: number | undefined;
	key: string | undefined;
}

// Pushed in reverse so that popping visits children in property order, then array order. An
// explicit stack instead of recursion keeps deep trees (long `a + b + ...` chains) from
// overflowing the call stack.
function pushChildren(stack: Frame[], node: Node): void {
	const record = node as unknown as Record<string, unknown>;
	const keys = Object.keys(record);
	for (let k = keys.length - 1; k >= 0; k--) {
		const key = keys[k];
		if (!isChildKey(node, key)) continue;
		const value = record[key];
		if (Array.isArray(value)) {
			for (let i = value.length - 1; i >= 0; i--) {
				if (isNode(value[i])) stack.push({ node: value[i], parent: node, index: i, key });
			}
		} else if (isNode(value)) {
			stack.push({ node: value, parent: node, index: undefined, key });
		}
	}
}

/**
 * Visits `node` and every node below it, depth first, calling `callback` on each node before its
 * children. This includes the JavaScript of the frontmatter, of `<script>` tags and of template
 * expressions, so JSX inside an expression is visited with its JavaScript parent.
 *
 * Children are visited in property order, then array order. That is source order except where the
 * ESTree shape differs, for example a `TemplateLiteral` lists all `quasis` before `expressions`.
 *
 * The walk is synchronous and `callback` must be too. Use {@link walkAsync} for asynchronous
 * callbacks.
 *
 * The children of a node are queued together once `callback` has returned for that node, before
 * any of them is visited. Removing or inserting siblings during the walk therefore gives stale
 * `index` values and still visits removed nodes: treat siblings as read-only and apply such
 * changes after the walk. Changing the children of the node being visited is safe.
 *
 * @throws {TypeError} If `node` is not an AST node.
 *
 * @example
 * walk(ast, (node) => {
 * 	if (is.frontmatter(node) || is.script(node)) return false;
 * 	if (is.component(node)) console.log(node.openingElement.name);
 * });
 */
export function walk(node: Node, callback: Visitor): void {
	const stack = start(node);
	for (let frame = stack.pop(); frame; frame = stack.pop()) {
		if (callback(frame.node, frame.parent, frame.index, frame.key) === false) continue;
		pushChildren(stack, frame.node);
	}
}

/**
 * Like {@link walk}, but awaits each callback before visiting further nodes, so callbacks run one
 * at a time in the same order. A callback resolving to `false` skips the children of its node.
 * Siblings are queued the same way, so the same read-only rule applies. Rejects with the first
 * error a callback throws or rejects with, without visiting further nodes.
 */
export async function walkAsync(node: Node, callback: AsyncVisitor): Promise<void> {
	const stack = start(node);
	for (let frame = stack.pop(); frame; frame = stack.pop()) {
		if ((await callback(frame.node, frame.parent, frame.index, frame.key)) === false) continue;
		pushChildren(stack, frame.node);
	}
}

// Same classification as the compiler's `is_component_name` and `is_custom_element`
// (crates/astro_codegen/src/scanner.rs).
function tagName(node: Node): string | undefined {
	if (node.type !== 'JSXElement') return undefined;
	const name = node.openingElement.name;
	// Member (`Foo.Bar`) and namespaced (`a:b`) names are always components.
	return name.type === 'JSXIdentifier' ? name.name : '.';
}

function isComponentName(name: string): boolean {
	const first = name.charCodeAt(0);
	return (first >= 65 && first <= 90) || name.includes('.') || name.includes(':');
}

/**
 * Type guards for AST nodes.
 *
 * Every Astro template node (root, frontmatter, script, doctype, comment, text, expression and
 * tag nodes) matches exactly one of `root`, `frontmatter`, `script`, `doctype`, `comment`, `text`,
 * `expression`, `element`, `component`, `customElement` and `fragment`. JavaScript nodes match none
 * of them.
 */
export const is = {
	/** The root node of a document. */
	root(node: Node): node is RootNode {
		return node.type === 'AstroRoot';
	},
	/** The frontmatter block. Its `program` holds the JavaScript. Present even when the file has no frontmatter. */
	frontmatter(node: Node): node is AstroFrontmatter {
		return node.type === 'AstroFrontmatter';
	},
	/** The JavaScript content of a `<script>` tag, the only child of its `JSXElement`. */
	script(node: Node): node is AstroScript {
		return node.type === 'AstroScript';
	},
	/** A `<!doctype>`. */
	doctype(node: Node): node is AstroDoctype {
		return node.type === 'AstroDoctype';
	},
	/** An HTML comment. JavaScript comments are in the root's `comments` array instead. */
	comment(node: Node): node is AstroComment {
		return node.type === 'AstroComment';
	},
	/** Template text, including the content of `<style>` tags. */
	text(node: Node): node is JSXText {
		return node.type === 'JSXText';
	},
	/** Template text made of whitespace only. */
	whitespace(node: Node): node is WhitespaceNode {
		return node.type === 'JSXText' && node.value.trim().length === 0;
	},
	/** A `{...}` expression or `{...spread}` child in the template or in an attribute value. */
	expression(node: Node): node is JSXExpressionContainer | JSXSpreadChild {
		return node.type === 'JSXExpressionContainer' || node.type === 'JSXSpreadChild';
	},
	/** An HTML element: a tag name not starting with an uppercase letter, without `-` or `.`. */
	element(node: Node): node is ElementNode {
		const name = tagName(node);
		return name !== undefined && !isComponentName(name) && !name.includes('-');
	},
	/**
	 * A component: a tag name starting with an uppercase letter, or a member name such as
	 * `<Foo.Bar>`, other than `Fragment`. The parser reads a namespaced tag such as `<svg:rect>` as
	 * `svg`, so it is an element.
	 */
	component(node: Node): node is ComponentNode {
		const name = tagName(node);
		return name !== undefined && name !== 'Fragment' && isComponentName(name);
	},
	/** A custom element: a tag name containing `-` that is not a component name. */
	customElement(node: Node): node is CustomElementNode {
		const name = tagName(node);
		return name !== undefined && !isComponentName(name) && name.includes('-');
	},
	/** A `<>` fragment or a `<Fragment>` element. */
	fragment(node: Node): node is FragmentNode {
		return node.type === 'JSXFragment' || tagName(node) === 'Fragment';
	},
	/** Any element, component, custom element or fragment. */
	tag(node: Node): node is TagLikeNode {
		return node.type === 'JSXElement' || node.type === 'JSXFragment';
	},
	/** A node with template children: the root (`body`), or a tag (`children`). */
	parent(node: Node): node is ParentNode {
		return node.type === 'AstroRoot' || node.type === 'JSXElement' || node.type === 'JSXFragment';
	},
	/** A template node with a string `value`: text, doctype or HTML comment. */
	literal(node: Node): node is LiteralNode {
		return node.type === 'JSXText' || node.type === 'AstroDoctype' || node.type === 'AstroComment';
	},
};
