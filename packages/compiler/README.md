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

#### Serialize an AST back to `.astro`

`serialize` prints an AST from `parse` back to `.astro` source. Markup (elements, attributes, text, comments) is printed from the AST, so it can be edited. JavaScript (frontmatter, expressions, `<script>` content) is copied from the parsed source: JavaScript nodes can be kept, moved or removed, but not edited. The call throws if the output would not parse back to the same AST, and for the AST of a parse with errors. Formatting inside tags is normalised (attribute whitespace, ` />`, `<!DOCTYPE`, and quotes around unquoted values such as `href=/foo/`); everything else prints back byte for byte.

```js
import { parse } from "@astrojs/compiler-rs";
import { serialize } from "@astrojs/compiler-rs/utils";

const { ast } = parse(source);
ast.body[0].openingElement.attributes.pop();

const code = serialize(ast);
```

Pass `{ source }` for an AST that did not come straight from `parse` (for example after `structuredClone`), and `{ selfClose: false }` to print `<div></div>` instead of `<div />`.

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
