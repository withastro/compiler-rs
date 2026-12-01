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

#### Edit `.astro` source without reprinting it

`applyEdits` changes parts of a source string by position and leaves every other character as it was.
Edits use the `start`/`end` offsets of AST nodes from `parse`.

```js
import { parse } from "@astrojs/compiler-rs";
import { applyEdits, insertAfter, replaceNode } from "@astrojs/compiler-rs/edits";

const { ast } = parse(source);
const imports = ast.frontmatter.program.body.filter((node) => node.type === "ImportDeclaration");
const card = ast.body.find(
  (node) => node.type === "JSXElement" && node.openingElement.name.name === "Card",
);

const { code } = applyEdits(source, [
  insertAfter(imports.at(-1), '\nimport Panel from "./Panel.astro";'),
  replaceNode(card.openingElement.name, "Panel"),
  replaceNode(card.closingElement.name, "Panel"),
]);
```

An edit is `{ start, end, text }`; `insertBefore`, `insertAfter`, `replaceNode` and `removeNode` build one from a node or
from any `{ start, end }`. All offsets refer to the original source, in UTF-16 code units, in any order; offset 0 is
before a byte order mark. Edits must not overlap, but may touch. Several insertions at one offset are applied in array
order, and an insertion at the start of a replaced range lands before the replacement. Invalid arguments (a bad range,
text that is not a string, overlapping edits) throw a `TypeError`.

The source must parse without errors. After applying the edits, the result is parsed again and returned as
`{ code, ast, diagnostics }`, like `parse(code)` plus the code; `applyEdits` throws if the result has parse errors. If
the parser itself fails, the error message starts with "Internal parser failure".

`applyEdits` does not check that code outside the edits is still parsed the way it was. An edit can parse cleanly and
still change its neighbours: an `if (x)` inserted after a statement takes in the next one, and appending ` * c` to `b`
in `a + b` gives `a + b * c` by operator precedence. Callers that need that guarantee should check the returned `ast`.
A stricter, opt-in check is planned.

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
