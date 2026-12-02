// The first three tests are ported from `withastro/compiler` (MIT),
// packages/compiler/test/parse/serialize.ts.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { parse } from '@astrojs/compiler-rs';
import { parse as parseAsync } from '@astrojs/compiler-rs/async';
import { type SerializeOptions, serialize } from '@astrojs/compiler-rs/utils';

const FIXTURE = `---
let value = 'world';
let content = "Testing 123";
---

<style>
  :root {
    color: red;
  }
</style>

<div>Hello {value}</div>

<h1 name="value" set:html={content} empty {shorthand} expression={true} literal=\`tags\` {...spread}>Hello {value}</h1>

<Fragment set:html={content} />

<Markdown is:raw>
  # Hello world!
</Markdown>
`;

function roundTrip(input: string, options?: SerializeOptions): string {
	return serialize(parse(input).ast, options);
}

function hasErrors(input: string): boolean {
	return parse(input).diagnostics.some((d) => d.severity === 'error');
}

// Quoting of attribute values may change (`raw`), so it is not compared.
const IGNORED_KEYS = new Set(['start', 'end', 'raw', 'comments']);

function withoutSpans(ast: unknown): string {
	return JSON.stringify(ast, (key, value) => (IGNORED_KEYS.has(key) ? undefined : value));
}

describe('serialize', () => {
	it('round-trips the fixture', async () => {
		const { ast } = await parseAsync(FIXTURE);
		assert.equal(serialize(ast), FIXTURE);
	});

	it('self-closes elements', () => {
		const { ast } = parse('<div />');
		assert.equal(serialize(ast, { selfClose: false }), '<div></div>');
		assert.equal(serialize(ast), '<div />');
	});

	it('keeps raw attribute quoting', () => {
		const input = `<div name="value" single='quote' un=quote />`;
		assert.equal(roundTrip(input), input);
	});
});

const EXACT: [string, string][] = [
	['frontmatter followed by a blank line', '---\nconst a = 1;\n---\n\n<p>{a}</p>\n'],
	['no frontmatter', '<p>hi</p>\n'],
	['frontmatter with markup', '---\nconst el = <b>{1}</b>;\n---\n{el}'],
	['component and member names', '<Card.Body><my-element /><Foo /></Card.Body>'],
	['empty element', '<div></div>'],
	['fragment', '<><p>a</p></>'],
	['attribute forms', '<a b c="d" e=\'f\' g=h {i} j={k} l=`m${n}` {...o} p={<q />} />'],
	['map callback', '<ul>{items.map((item) => <li class="x">{item}</li>)}</ul>'],
	['implicit fragment', '{ok ? <a /><b /> : null}'],
	['implicit fragment with whitespace', '{\n  <li>a</li>\n  <li>b</li>\n}'],
	['self-closing script', '<script src="a.js" /><p>x</p>'],
	['parenthesised expression', '<p>{ ( a ) }</p>'],
	['comment-only expression', '<p>{/* c */}</p>'],
	['entities in text', '<p>&amp; &lt; &#123;</p>'],
	['html comment', '<!-- a comment -->\n<p />'],
	['doctype', '<!DOCTYPE html>\n<html></html>'],
	['script with markup in a string', '<script>const a = "<b>";</script>'],
	['inline script', '<script is:inline>if (a < b) {}</script>'],
	['style', '<style>a > b { color: red; }</style>'],
	['is:raw', '<pre is:raw>{not an expression} <b></pre>'],
	['non-ASCII and astral characters', '<p title="é😀">é😀 {a} 😀{b}</p>{c}'],
	['CRLF line endings', '---\r\nconst a = 1;\r\n---\r\n<p>{a}</p>\r\n'],
	['lone surrogates', '---\nconst s = "\\uD800";\n---\n<p>{"\\uDC00"}</p>'],
	['number out of range', '---\nconst n = 1e999;\n---\n<p>{n}</p>'],
	['deeply nested elements', `${'<div>'.repeat(300)}${'</div>'.repeat(300)}`],
	['long call chain', `---\nconst p = a${'.then(f)'.repeat(300)};\n---\n`],
	['long binary expression', `---\nconst s = ${'"a" + '.repeat(1000)}"a";\n---\n`],
	['very long binary expression', `---\nconst s = ${'1 + '.repeat(10000)}1;\n---\n`],
	['very long call chain', `<p>{a${'.b()'.repeat(3000)}}</p>`],
	['no newline after the frontmatter', '---\nconst a = 1;\n---<p>{a}</p>'],
	['frontmatter only', '---\nconst a = 1;\n---'],
	['declarations that are not doctypes', '<![CDATA[x]]><!ELEMENT a>\n<!DOCTYPE html>'],
];

describe('serialize/forms', () => {
	for (const [name, input] of EXACT) {
		it(name, () => {
			assert.equal(roundTrip(input), input);
		});
	}

	it('normalises tag whitespace, void elements and doctype casing', () => {
		assert.equal(
			roundTrip('<!doctype html><br><img\n  src="a"\n  alt="b"/>'),
			'<!DOCTYPE html><br /><img src="a" alt="b" />',
		);
	});

	it('normalises the quoting of unquoted values the parser reads differently', () => {
		assert.equal(roundTrip('<a e=f=g href=/foo/ />'), '<a e="f=g" href="/foo/" />');
	});

	it('prints void elements without a slash when selfClose is false', () => {
		assert.equal(roundTrip('<br /><Foo />', { selfClose: false }), '<br><Foo></Foo>');
	});
});

describe('serialize/edits', () => {
	it('renames an element', () => {
		const { ast } = parse('<div class="a">{x}</div>');
		ast.body[0].openingElement.name.name = 'section';
		assert.equal(serialize(ast), '<section class="a">{x}</section>');
	});

	it('adds, removes and reorders attributes', () => {
		const { ast } = parse('<a href="/" {...rest} title=\'t\' />');
		const attributes = ast.body[0].openingElement.attributes;
		attributes.reverse();
		attributes.splice(1, 1);
		attributes.push({
			type: 'JSXAttribute',
			name: { type: 'JSXIdentifier', name: 'data-new' },
			value: { type: 'Literal', value: 'yes' },
		});
		assert.equal(serialize(ast), '<a title=\'t\' href="/" data-new="yes" />');
	});

	it('changes an attribute value and keeps its quotes', () => {
		const { ast } = parse("<a href='/old' un=quote />");
		const [href, un] = ast.body[0].openingElement.attributes;
		href.value.value = '/new';
		un.value.value = 'two words';
		assert.equal(serialize(ast), `<a href='/new' un="two words" />`);
	});

	it('changes text', () => {
		const { ast } = parse('<p>old {x}</p>');
		ast.body[0].children[0].value = 'new ';
		assert.equal(serialize(ast), '<p>new {x}</p>');
	});

	it('removes a child', () => {
		const { ast } = parse('<p><b>{a}</b><i>{b}</i></p>');
		ast.body[0].children.splice(0, 1);
		assert.equal(serialize(ast), '<p><i>{b}</i></p>');
	});

	it('removes an element between text nodes', () => {
		const { ast } = parse('<div>\n  <a />\n  <b />\n</div><p>a<br>b</p>');
		ast.body[0].children.splice(1, 1);
		ast.body[1].children.splice(1, 1);
		assert.equal(serialize(ast), '<div>\n  \n  <b />\n</div><p>ab</p>');
	});

	it('adds text next to a text node', () => {
		const { ast } = parse('<p>a</p>');
		ast.body[0].children.push({ type: 'JSXText', value: 'b' });
		assert.equal(serialize(ast), '<p>ab</p>');
	});

	it('adds and removes children of an implicit fragment', () => {
		const { ast } = parse('{ok && <a /><b />}');
		ast.body[0].expression.right.children.push({
			type: 'JSXElement',
			openingElement: { type: 'JSXOpeningElement', name: { type: 'JSXIdentifier', name: 'c' } },
			children: [],
		});
		assert.equal(serialize(ast), '{ok && <a /><b /><c />}');

		const list = '{\n  <li>a</li>\n  <li>b</li>\n  <li>c</li>\n}';
		const first = parse(list);
		first.ast.body[0].expression.children.splice(0, 2);
		assert.equal(serialize(first.ast), '{\n  <li>b</li>\n  <li>c</li>\n}');
		const last = parse(list);
		last.ast.body[0].expression.children.splice(3, 2);
		assert.equal(serialize(last.ast), '{\n  <li>a</li>\n  <li>b</li>\n}');
	});

	it('moves a parsed element into an implicit fragment', () => {
		const { ast } = parse('<i />{ok && <a /><b />}');
		const element = ast.body.shift();
		ast.body[0].expression.right.children.push(element);
		assert.equal(serialize(ast), '{ok && <a /><b /><i />}');
	});

	it('removes the frontmatter when it is deleted or set to null', () => {
		const input = '---\nconst a = 1;\n---\n<p>x</p>';
		const deleted = parse(input).ast;
		delete deleted.frontmatter;
		assert.equal(serialize(deleted), '<p>x</p>');
		const nulled = parse(input).ast;
		nulled.frontmatter = null;
		assert.equal(serialize(nulled), '<p>x</p>');
	});

	it('ignores properties the parser does not produce', () => {
		const { ast } = parse('<p>{a}</p>');
		ast.body[0].data = { visited: true };
		ast.body[0].children[0].expression.data = { visited: true };
		assert.equal(serialize(ast), '<p>{a}</p>');
	});

	it('prints a subtree used twice', () => {
		const { ast } = parse('<p>{a}</p>');
		ast.body.push(ast.body[0]);
		assert.equal(serialize(ast), '<p>{a}</p><p>{a}</p>');
	});

	it('moves an expression container', () => {
		const { ast } = parse('<div>{a}</div><p>{b}</p>');
		const [div, p] = ast.body;
		[div.children, p.children] = [p.children, div.children];
		assert.equal(serialize(ast), '<div>{b}</div><p>{a}</p>');
	});

	it('edits markup inside an expression', () => {
		const { ast } = parse('{items.map((i) => <li>{i}</li>)}');
		const li = ast.body[0].expression.arguments[0].body;
		li.openingElement.name.name = 'dd';
		assert.equal(serialize(ast), '{items.map((i) => <dd>{i}</dd>)}');
	});

	it('inserts a hand-built element', () => {
		const { ast } = parse('<div>{a}</div>');
		ast.body[0].children.push({
			type: 'JSXElement',
			openingElement: {
				type: 'JSXOpeningElement',
				name: { type: 'JSXIdentifier', name: 'em' },
				attributes: [
					{
						type: 'JSXAttribute',
						name: { type: 'JSXIdentifier', name: 'class' },
						value: { type: 'Literal', value: 'note' },
					},
				],
			},
			children: [{ type: 'JSXText', value: 'new' }],
		});
		assert.equal(serialize(ast), '<div>{a}<em class="note">new</em></div>');
	});

	it('prints a hand-built tree without JavaScript and without source', () => {
		const ast = {
			type: 'AstroRoot',
			body: [
				{ type: 'AstroComment', value: ' hi ' },
				{ type: 'JSXText', value: '\n' },
			],
		};
		assert.equal(serialize(ast), '<!-- hi -->\n');
	});
});

describe('serialize/failures', () => {
	it('rejects an edited JavaScript node', () => {
		const { ast } = parse('<p>{a}</p>');
		ast.body[0].children[0].expression.name = 'b';
		assert.throws(
			() => serialize(ast),
			/parses differently at `body\[0\]\.children\[0\]\.expression\.name` \(AST: "b", output: "a"\)\. This happens when a JavaScript node was edited or created/,
		);
	});

	it('rejects text that parses as markup', () => {
		const { ast } = parse('<p>x</p>');
		ast.body[0].children[0].value = 'a {b}';
		assert.throws(() => serialize(ast), /serialize\(\)/);
	});

	it('rejects a comment containing -->', () => {
		const { ast } = parse('<!-- x -->');
		ast.body[0].value = ' a --> b ';
		assert.throws(() => serialize(ast), /parses differently at `body/);
	});

	it('needs the source for JavaScript in a cloned tree', () => {
		const input = '<p>{a}</p>';
		const ast = structuredClone(parse(input).ast);
		assert.throws(() => serialize(ast), /needs the source text for JavaScript: pass \{ source \}/);
		assert.equal(serialize(ast, { source: input }), input);
	});

	it('rejects an edited raw of a JavaScript literal', () => {
		const { ast } = parse('---\nimport a from "./a";\n---\n<p t={"x"} />');
		ast.frontmatter.program.body[0].source.raw = '"./b"';
		assert.throws(() => serialize(ast), /parses differently at `frontmatter\.program/);
		const other = parse('<p t={"x"} />');
		other.ast.body[0].openingElement.attributes[0].value.expression.raw = '"y"';
		assert.throws(() => serialize(other.ast), /parses differently at `body\[0\]\.openingElement/);
	});

	it('rejects a node that is not the root', () => {
		const { ast } = parse('<p>x</p>');
		assert.throws(() => serialize(ast.body[0]), {
			name: 'TypeError',
			message: /expects the AstroRoot returned by parse\(\), not a "JSXElement" node/,
		});
	});

	it('rejects undefined', () => {
		// A mistyped property, such as `result.tree` for `result.ast`.
		const missing = parse('<p>x</p>').ast.missing;
		assert.throws(() => serialize(missing), {
			name: 'TypeError',
			message: /expects the AstroRoot returned by parse\(\), got undefined/,
		});
	});

	it('rejects circular parent links', () => {
		const { ast } = parse('<p>x</p>');
		ast.body[0].parent = ast;
		assert.throws(() => serialize(ast), {
			name: 'TypeError',
			message: /circular reference at `body\[0\]\.parent`/,
		});
	});

	it('rejects the placeholder AST of a parse with errors', () => {
		const input = '<ul><li>a<li>b</ul>';
		const result = parse(input);
		assert.ok(result.diagnostics.some((d) => d.severity === 'error'));
		assert.throws(() => serialize(result.ast), /cannot print the AST of a parse with errors/);
		// A clone has no diagnostics attached; the placeholder's zero-width span still shows it.
		const clone = structuredClone(result.ast);
		assert.throws(
			() => serialize(clone, { source: input }),
			/cannot print the AST of a parse with errors/,
		);
	});

	it('rejects new markup in place of markup inside an expression', () => {
		const { ast } = parse('{ok && <a />}');
		ast.body[0].expression.right = {
			type: 'JSXElement',
			openingElement: { type: 'JSXOpeningElement', name: { type: 'JSXIdentifier', name: 'b' } },
			children: [],
		};
		assert.throws(() => serialize(ast), /edited in place, but not replaced by a new node/);
	});

	it('rejects an attribute value with both quote characters', () => {
		const { ast } = parse('<p t="x" />');
		ast.body[0].openingElement.attributes[0].value.value = `"it's"`;
		assert.throws(() => serialize(ast), /contains both " and '/);
	});

	it('rejects an unknown node type', () => {
		const { ast } = parse('<p />');
		ast.body.push({ type: 'Unknown' });
		assert.throws(() => serialize(ast), /cannot print a node of type "Unknown"/);
	});
});

const FIXTURES_DIR = new URL(
	'../../../../../crates/astro_codegen/tests/fixtures/',
	import.meta.url,
);
const PROPERTY_INPUTS = [
	FIXTURE,
	// The deep inputs are left out: `JSON.stringify` in `withoutSpans` would overflow on them.
	...EXACT.filter(([name]) => !name.startsWith('very long')).map(([, input]) => input),
	...readdirSync(FIXTURES_DIR)
		// TODO(withastro/oxc#15): un-skip once the AST JSON escapes the backslash in its attribute name.
		.filter((file) => file.endsWith('.astro') && file !== '_110_backtick_in_attribute_name.astro')
		.map((file) => readFileSync(new URL(file, FIXTURES_DIR), 'utf8')),
].filter((input) => !hasErrors(input));

describe('serialize/properties', () => {
	it(`holds for ${PROPERTY_INPUTS.length} inputs`, () => {
		for (const input of PROPERTY_INPUTS) {
			const { ast } = parse(input);
			const output = serialize(ast);
			assert.equal(hasErrors(output), false, `output does not parse:\n${output}`);
			const reparsed = parse(output).ast;
			assert.equal(withoutSpans(reparsed), withoutSpans(ast), `tree differs:\n${output}`);
			assert.equal(serialize(reparsed), output, `not idempotent:\n${output}`);
		}
	});
});
