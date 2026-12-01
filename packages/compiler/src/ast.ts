/**
 * Types for the AST returned by `parse()`: the oxc ESTree/TS-ESTree nodes and the Astro template
 * nodes, generated in the oxc fork (`ast.generated.ts`), plus the shapes that file does not cover.
 */
import type {
	AstroComment,
	AstroDoctype,
	AstroFrontmatter,
	AstroRoot,
	JSXElement,
	JSXFragment,
	JSXText,
} from './ast.generated.js';

export type * from './ast.generated.js';

/** A JavaScript comment from the frontmatter or a template expression. Not an AST node. */
export interface Comment {
	type: 'Line' | 'Block';
	value: string;
	start: number;
	end: number;
}

/** The root node returned by `parse()`, with the JavaScript comments of the whole file. */
export interface RootNode extends AstroRoot {
	/** Always present; empty when the file has no frontmatter. */
	frontmatter: AstroFrontmatter;
	comments: Comment[];
}

// Type-only brand. The guards that check part of a type (a `JSXElement` with some names, a
// `JSXText` with some values) narrow to these branded subtypes, so a `false` result keeps the
// whole type in the union instead of removing it.
declare const kind: unique symbol;

/** A `JSXElement` matched by `is.element`. */
export type ElementNode = JSXElement & { readonly [kind]: 'element' };
/** A `JSXElement` matched by `is.component`. */
export type ComponentNode = JSXElement & { readonly [kind]: 'component' };
/** A `JSXElement` matched by `is.customElement`. */
export type CustomElementNode = JSXElement & { readonly [kind]: 'customElement' };
/** A `JSXFragment`, or a `JSXElement` named `Fragment`, matched by `is.fragment`. */
export type FragmentNode = JSXFragment | (JSXElement & { readonly [kind]: 'fragment' });
/** A `JSXText` matched by `is.whitespace`. */
export type WhitespaceNode = JSXText & { readonly [kind]: 'whitespace' };

/** Nodes matched by `is.tag`. */
export type TagLikeNode = JSXElement | JSXFragment;
/** Nodes matched by `is.parent`. */
export type ParentNode = AstroRoot | JSXElement | JSXFragment;
/** Nodes matched by `is.literal`. */
export type LiteralNode = JSXText | AstroDoctype | AstroComment;
