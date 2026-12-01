/**
 * Types for the AST returned by `parse()`: the oxc ESTree/TS-ESTree nodes and the Astro template
 * nodes, generated in the oxc fork (`ast.generated.ts`), plus the shapes that file does not cover.
 */
import type {
	AstroComment,
	AstroDoctype,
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
	comments: Comment[];
}

/** Nodes matched by `is.tag`. */
export type TagLikeNode = JSXElement | JSXFragment;
/** Nodes matched by `is.parent`. */
export type ParentNode = AstroRoot | JSXElement | JSXFragment;
/** Nodes matched by `is.literal`. */
export type LiteralNode = JSXText | AstroDoctype | AstroComment;
