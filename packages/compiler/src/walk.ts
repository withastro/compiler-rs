import type {
	AstroComment,
	AstroDoctype,
	AstroFrontmatter,
	AstroRoot,
	AstroScript,
	JSXElement,
	JSXExpressionContainer,
	JSXFragment,
	JSXSpreadChild,
	JSXText,
	LiteralNode,
	Node,
	ParentNode,
	TagLikeNode,
} from './ast.js';

/**
 * Called by {@link walk} and {@link walkAsync} for each node.
 *
 * @param node The node being visited.
 * @param parent The node holding `node`; `undefined` for the node the walk started from.
 * @param index The position of `node` when `parent[key]` is an array, otherwise `undefined`.
 * @param key The property of `parent` holding `node`, so `parent[key] === node` or
 * `parent[key][index] === node`.
 * @returns `false` to skip the children of `node`. Any other value continues the walk.
 */
export type Visitor = (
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

// `comments` holds JavaScript comments, which are not nodes. `parent` is skipped so that a caller
// adding a `parent` property to each node does not make the walk loop; other back-references do.
function isChildKey(key: string): boolean {
	return key !== 'comments' && key !== 'parent';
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
		if (!isChildKey(key)) continue;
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
 * The walk is synchronous: a promise returned by `callback` is not awaited. Use
 * {@link walkAsync} for asynchronous callbacks.
 *
 * @example
 * walk(ast, (node) => {
 * 	if (is.frontmatter(node) || is.script(node)) return false;
 * 	if (is.component(node)) console.log(node.openingElement.name);
 * });
 */
export function walk(node: Node, callback: Visitor): void {
	const stack: Frame[] = [{ node, parent: undefined, index: undefined, key: undefined }];
	for (let frame = stack.pop(); frame; frame = stack.pop()) {
		if (callback(frame.node, frame.parent, frame.index, frame.key) === false) continue;
		pushChildren(stack, frame.node);
	}
}

/**
 * Like {@link walk}, but awaits each callback before visiting further nodes, so callbacks run one
 * at a time in the same order. A callback resolving to `false` skips the children of its node.
 */
export async function walkAsync(node: Node, callback: Visitor): Promise<void> {
	const stack: Frame[] = [{ node, parent: undefined, index: undefined, key: undefined }];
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
	root(node: Node): node is AstroRoot {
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
	whitespace(node: Node): node is JSXText {
		return node.type === 'JSXText' && node.value.trim().length === 0;
	},
	/** A `{...}` expression or `{...spread}` child in the template or in an attribute value. */
	expression(node: Node): node is JSXExpressionContainer | JSXSpreadChild {
		return node.type === 'JSXExpressionContainer' || node.type === 'JSXSpreadChild';
	},
	/** An HTML element: a tag name not starting with an uppercase letter, without `-`, `.` or `:`. */
	element(node: Node): node is JSXElement {
		const name = tagName(node);
		return name !== undefined && !isComponentName(name) && !name.includes('-');
	},
	/**
	 * A component: a tag name starting with an uppercase letter or containing `.` or `:`, other
	 * than `Fragment`. The parser currently reads a namespaced tag such as `<svg:rect>` as `svg`.
	 */
	component(node: Node): node is JSXElement {
		const name = tagName(node);
		return name !== undefined && name !== 'Fragment' && isComponentName(name);
	},
	/** A custom element: a tag name containing `-` that is not a component name. */
	customElement(node: Node): node is JSXElement {
		const name = tagName(node);
		return name !== undefined && !isComponentName(name) && name.includes('-');
	},
	/** A `<>` fragment or a `<Fragment>` element. */
	fragment(node: Node): node is JSXElement | JSXFragment {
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
