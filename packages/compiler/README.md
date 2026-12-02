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

#### Edit `.astro` source in place

`applyEdits` replaces ranges of the source and leaves everything else untouched. Offsets are the `start`/`end` of AST nodes from `parse`, in UTF-16 code units of the original source.

```js
import { parse } from "@astrojs/compiler-rs";
import { applyEdits } from "@astrojs/compiler-rs/edits";

const { ast } = parse(source);
const { openingElement, closingElement } = ast.body[0];

// Rename `<Card>...</Card>` to `<Panel>...</Panel>`.
const { code } = applyEdits(
  source,
  [openingElement.name, closingElement.name].map(({ start, end }) => ({ start, end, text: "Panel" })),
);
```

Edits may come in any order and may touch but not overlap. Insertions at the same offset keep their array order. The result is parsed and returned with its AST; `applyEdits` throws if it has parse errors. It does not check that code outside the edits is parsed the same way as before.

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
