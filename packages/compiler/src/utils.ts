import { serializeAstroSync } from '@astrojs/compiler-binding';
import { sourceOf } from './shared.js';
import type { ParseResult } from './types.js';

/** Options for {@link serialize}. */
export interface SerializeOptions {
	/**
	 * Print elements that have no children and no closing tag as `<x />`. When `false`, every
	 * element gets a closing tag, except HTML void elements such as `<br>`.
	 *
	 * @default true
	 */
	selfClose?: boolean;
	/**
	 * The source text the AST was parsed from. Only needed when the AST did not come straight
	 * from `parse()`, for example after `structuredClone()` or a trip through a worker.
	 */
	source?: string;
}

/**
 * Print an AST returned by `parse()` back to `.astro` source.
 *
 * Markup is printed from the AST, so elements, components, attributes, text, comments and the
 * doctype can be edited, added, moved or removed. JavaScript (the frontmatter, `{expressions}`,
 * spread attributes and `<script>` content) is copied from the source text instead: JavaScript
 * nodes can be kept, moved or removed, but not edited or created. Markup inside an expression can
 * be edited in place, and children can be added to or removed from it, but it cannot be replaced
 * by a new node.
 *
 * An unchanged AST prints back to its source, except that whitespace between attributes becomes
 * one space, self-closing tags end in ` />`, void elements such as `<br>` print as `<br />`, and
 * the doctype prints as `<!DOCTYPE ...>`.
 *
 * @throws If `ast` is not the root returned by `parse()`; if the output would not parse back to
 * the same AST, for example because a JavaScript node was edited or a text node contains `<` or
 * `{`; or if the AST contains JavaScript and its source text is unknown (pass `options.source`).
 *
 * @example
 * ```js
 * import { parse } from '@astrojs/compiler-rs';
 * import { serialize } from '@astrojs/compiler-rs/utils';
 *
 * const { ast } = parse('<h1 class="title">Hello {name}!</h1>');
 * ast.body[0].openingElement.name.name = 'h2';
 * serialize(ast); // '<h2 class="title">Hello {name}!</h2>'
 * ```
 */
export function serialize(ast: ParseResult['ast'], options: SerializeOptions = {}): string {
	return serializeAstroSync(JSON.stringify(ast), options.source ?? sourceOf(ast), {
		selfClose: options.selfClose,
	});
}
