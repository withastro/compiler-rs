# Astro Compiler

Astro's compiler, written in Rust with [NAPI-RS](https://napi.rs/) bindings for Node.js.

## Install

```
npm install @astrojs/compiler-rs
```

## Usage

#### Transform `.astro` to JavaScript

The Astro compiler transforms `.astro` component files into JavaScript modules whose default export generates HTML.

```js
import { transform } from "@astrojs/compiler-rs";

const result = transform(source, {
  filename: "/Users/astro/Code/project/src/pages/index.astro",
  sourcemap: "both",
});
```

#### Parse `.astro` and return an AST

The compiler can emit an ESTree-compatible AST using the `parse` method.

```js
import { parse } from "@astrojs/compiler-rs";

const result = parse(source);

console.log(JSON.stringify(result.ast, null, 2));
```

#### Walk the AST

`@astrojs/compiler-rs/utils` exports `walk`, `walkAsync` and `is` for working with the AST. Types for every node are exported from `@astrojs/compiler-rs/types`, as in `@astrojs/compiler`; the main entry exports only `RootNode`, the type of `parse().ast`.

```js
import { parse } from "@astrojs/compiler-rs";
import { is, walk } from "@astrojs/compiler-rs/utils";

const { ast } = parse(source);

walk(ast, (node, parent, index, key) => {
  // Return `false` to skip the children of a node.
  if (is.frontmatter(node) || is.script(node)) return false;
  if (is.component(node)) {
    const { name } = node.openingElement;
    console.log(name.type === "JSXIdentifier" ? name.name : name.type);
  }
});
```

`walk` visits every node depth first, each node before its children, including the JavaScript in the frontmatter, `<script>` tags and expressions. Children are visited in property order, which is source order except where the ESTree shape differs (for example, `TemplateLiteral` lists its `quasis` before its `expressions`). The callback receives the node, its parent, its position when `parent[key]` is an array, and the property `key` of the parent holding it. `walk` takes a synchronous callback; `walkAsync` takes one that may be async and awaits each call in turn. Both throw a `TypeError` when the start is not a node, and stop at the first error a callback throws or rejects with. Neither follows a `parent` property, but other back-references added to nodes make them loop. When `parse()` reports an error in `diagnostics`, `ast.body` may hold a placeholder instead of the template, so check `diagnostics` before walking.

The children of a node are queued together after the callback returns for that node, before any of them is visited. Removing or inserting siblings during a walk therefore gives stale `index` values and still visits removed nodes, so treat siblings as read-only and apply such changes after the walk. Changing the children of the node being visited is safe.

The AST is the ESTree/TS-ESTree tree produced by oxc, plus these Astro nodes: `AstroRoot`, `AstroFrontmatter`, `AstroScript`, `AstroDoctype` and `AstroComment`. Markup is JSX: elements are `JSXElement` (tag name in `openingElement.name`, attributes in `openingElement.attributes`), text is `JSXText` and expressions are `JSXExpressionContainer`. JavaScript comments are in `ast.comments`, not in the tree.

| Guard | Matches | Compared with `@astrojs/compiler` |
| --- | --- | --- |
| `is.root` | `AstroRoot`, narrowed to `RootNode` | Same |
| `is.frontmatter` | `AstroFrontmatter` | JavaScript is in `program`, not a string `value`; present (empty) when the file has no frontmatter |
| `is.script` | `AstroScript`, the content of a `<script>` | New |
| `is.doctype` | `AstroDoctype` | Same |
| `is.comment` | `AstroComment` (HTML comments) | Same |
| `is.text` | `JSXText` | Same |
| `is.whitespace` | `JSXText` with only whitespace (`WhitespaceNode`) | Same |
| `is.expression` | `JSXExpressionContainer`, `JSXSpreadChild` | Also matches `{...}` attribute values |
| `is.element` | `JSXElement` with a name not starting with an uppercase letter, without `-` or `.` (`ElementNode`) | Same |
| `is.component` | `JSXElement` named with a leading uppercase letter, or a member name such as `Foo.Bar`, other than `Fragment` (`ComponentNode`) | Same, except that the parser currently reads a namespaced tag such as `<svg:rect>` as `svg`, an element |
| `is.customElement` | `JSXElement` with `-` in a name not starting with an uppercase letter (`CustomElementNode`) | Same |
| `is.fragment` | `JSXFragment` (`<>`), or `JSXElement` named `Fragment` (`FragmentNode`) | Same |
| `is.tag` | `JSXElement`, `JSXFragment` | Same |
| `is.parent` | `AstroRoot`, `JSXElement`, `JSXFragment` | Expressions are not parents; the root holds its children in `body` |
| `is.literal` | `JSXText`, `AstroDoctype`, `AstroComment` | No longer matches frontmatter |

The guards that match only some `JSXElement` or `JSXText` nodes narrow to the types in brackets, which are branded in the types only. A `false` result therefore leaves `JSXElement` or `JSXText` in the union, so `if (is.element(node)) … else if (is.component(node)) …` type-checks.

Compared with `walk` in `@astrojs/compiler`, which only visited the direct children of the node passed in, `walk` here visits the whole tree and does not run callbacks after it returns.

## Contributing

**New contributors welcome!** Check out our [Contributors Guide](CONTRIBUTING.md) for help getting started.

Join us on [Discord](https://astro.build/chat) to meet other maintainers. We'll help you get your first contribution in no time!

## Links

- [License (MIT)](LICENSE)
- [Code of Conduct](https://github.com/withastro/.github/blob/main/CODE_OF_CONDUCT.md)
- [Open Governance & Voting](https://github.com/withastro/.github/blob/main/GOVERNANCE.md)
- [Project Funding](https://github.com/withastro/.github/blob/main/FUNDING.md)
- [Website](https://astro.build/)

## Sponsors

Astro is free, open source software made possible by these wonderful sponsors.

[❤️ Sponsor Astro! ❤️](https://github.com/withastro/.github/blob/main/FUNDING.md)

<p align="center">
  <a target="_blank" href="https://opencollective.com/astrodotbuild">
    <img src="https://astro.build/sponsors.png" alt="Sponsor logos including the current Astro Sponsors, Gold Sponsors, and Exclusive Partner Sponsors: Netlify, Sentry, and Project IDX." />
  </a>
</p>
