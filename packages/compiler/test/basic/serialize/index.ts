import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { parse } from '@astrojs/compiler-rs';
import { serialize } from '@astrojs/compiler-rs/utils';

function roundTrip(source: string): string {
	return serialize(parse(source).ast, source);
}

function edit(source: string, change: (ast: any) => void): string {
	const { ast } = parse(source);
	change(ast);
	return serialize(ast, source);
}

function element(name: string, children: unknown[] = []) {
	return {
		type: 'JSXElement',
		openingElement: {
			type: 'JSXOpeningElement',
			name: { type: 'JSXIdentifier', name },
			attributes: [],
			selfClosing: children.length === 0,
		},
		children,
	};
}

const ROUND_TRIPS: [string, string][] = [
	['frontmatter', '---\nconst a = <b>{1}</b>;\n---\n\n<p>{a}</p>\n'],
	['no newline after the frontmatter', '---\nconst a = 1;\n---<p>{a}</p>'],
	['CRLF line endings', '---\r\nconst a = 1;\r\n---\r\n<p>{a}</p>\r\n'],
	['names', '<Card.Body><my-element /></Card.Body>'],
	['fragment', '<><p>a</p></>'],
	['attribute forms', '<a client:load c="d" e=\'f\' g=h {i} j={k} l=`m${n}` {...o} p={<q />} />'],
	[
		'markup in expressions',
		'<ul>{items.map((item) => <li>{item.map((x) => <b>{x}</b>)}</li>)}</ul>',
	],
	['implicit fragments', '{ok ? <a /><b /> : null}{\n  <li>a</li>\n  <li>b</li>\n}'],
	['scripts', '<script src="a.js" /><script>const a = "<b>";</script>'],
	['is:raw', '<pre is:raw>{not an expression} <b></pre>'],
	['comments and declarations', '<!-- a -->\n<!DOCTYPE html><![CDATA[x]]>'],
	['non-ASCII and astral characters', '<p title="é😀">é😀 {a} 😀{b}</p>{c}'],
	// Deeper than the call stack allows for a recursive walk.
	['long expression', `---\nconst s = ${'1 + '.repeat(10000)}1;\n---\n`],
	['long call chain', `<p>{a${'.b()'.repeat(3000)}}</p>`],
];

describe('serialize', () => {
	for (const [name, source] of ROUND_TRIPS) {
		it(`round-trips ${name}`, () => {
			assert.equal(roundTrip(source), source);
		});
	}

	it('normalises formatting inside tags', () => {
		assert.equal(
			roundTrip('<!doctype html><br><img\n  src="a"\n  alt="b"/><a e=f=g href=/foo/ ></a >'),
			'<!DOCTYPE html><br /><img src="a" alt="b" /><a e="f=g" href="/foo/"></a>',
		);
	});

	it('prints edited markup', () => {
		const source = `<div class="a" {...rest}>old {x}</div>`;
		const output = edit(source, (ast) => {
			const div = ast.body[0];
			div.openingElement.name.name = 'section';
			div.openingElement.attributes.reverse();
			div.openingElement.attributes[1].value.value = "it's";
			div.children[0].value = 'new ';
			div.children.push(element('em', [{ type: 'JSXText', value: 'hi' }]));
		});
		assert.equal(output, `<section {...rest} class="it's">new {x}<em>hi</em></section>`);
	});

	it('joins text left adjacent by a removed element', () => {
		assert.equal(
			edit('<p>a<br>b</p>', (ast) => ast.body[0].children.splice(1, 1)),
			'<p>ab</p>',
		);
	});

	it('moves JavaScript', () => {
		const output = edit('<div>{a}</div><p>{b}</p>', (ast) => {
			const [div, p] = ast.body;
			[div.children, p.children] = [p.children, div.children];
		});
		assert.equal(output, '<div>{b}</div><p>{a}</p>');
	});

	it('removes the frontmatter', () => {
		const source = '---\nconst a = 1;\n---\n<p>x</p>';
		assert.equal(
			edit(source, (ast) => delete ast.frontmatter),
			'<p>x</p>',
		);
		assert.equal(
			edit(source, (ast) => (ast.frontmatter = null)),
			'<p>x</p>',
		);
	});

	it('prints edited markup inside JavaScript', () => {
		const output = edit('<i />{ok && <a /><b />}{items.map((i) => <li>{i}</li>)}', (ast) => {
			const [i, fragment, map] = ast.body;
			fragment.expression.right.children.splice(0, 1, element('c'), i);
			map.expression.arguments[0].body.openingElement.name.name = 'dd';
			ast.body.shift();
		});
		assert.equal(output, '{ok && <c /><i /><b />}{items.map((i) => <dd>{i}</dd>)}');
	});

	it('removes children of an implicit fragment', () => {
		const source = '{\n  <li>a</li>\n  <li>b</li>\n  <li>c</li>\n}';
		const output = edit(source, (ast) => ast.body[0].expression.children.splice(0, 2));
		assert.equal(output, '{\n  <li>b</li>\n  <li>c</li>\n}');
	});

	it('ignores properties the parser does not produce', () => {
		const output = edit('<i /><p>{a}</p>', (ast) => {
			const [i, p] = ast.body;
			p.parent = ast;
			p.data = { visited: true };
			p.children[0].parent = p;
			p.children[0].expression.data = { sibling: i };
		});
		assert.equal(output, '<i /><p>{a}</p>');
	});

	it('prints a subtree', () => {
		const source = '---\nconst a = 1;\n---\n<ul><li class="a">{a}</li></ul>';
		const { ast } = parse(source);
		const li = ast.body[0].children[0];
		assert.equal(serialize(li, source), '<li class="a">{a}</li>');
		assert.equal(serialize(li.children[0], source), '{a}');
	});

	it('prints a hand-built AST', () => {
		const ast = { type: 'AstroRoot', body: [element('p', [{ type: 'JSXText', value: 'x' }])] };
		assert.equal(serialize(ast, ''), '<p>x</p>');
	});
});

describe('serialize/unvalidated output', () => {
	it('copies JavaScript from the source, ignoring edits to it', () => {
		assert.equal(
			edit('<p>{a}</p>', (ast) => (ast.body[0].children[0].expression.name = 'b')),
			'<p>{a}</p>',
		);
		assert.equal(
			edit('{ok && <a />}', (ast) => (ast.body[0].expression.right = element('b'))),
			'{ok && <a />}',
		);
	});

	it('prints text and comments as they are', () => {
		assert.equal(
			edit('<p>x</p>', (ast) => (ast.body[0].children[0].value = 'a<b')),
			'<p>a<b</p>',
		);
		assert.equal(
			edit('<!-- x -->', (ast) => (ast.body[0].value = ' a --> b ')),
			'<!-- a --> b -->',
		);
	});
});

describe('serialize/errors', () => {
	it('rejects missing text', () => {
		assert.throws(
			() => edit('<p>x</p>', (ast) => delete ast.body[0].children[0].value),
			/expects a string `value` on a JSXText node/,
		);
	});

	it('rejects a node used twice', () => {
		assert.throws(() => edit('<p>x</p>', (ast) => ast.body[0].children.push(ast.body[0])), {
			name: 'TypeError',
			message: 'serialize() found the same node twice in the AST',
		});
	});

	it('rejects anything but a node', () => {
		for (const value of [[], undefined, 'p']) {
			assert.throws(() => serialize(value as any, ''), {
				name: 'TypeError',
				message: 'serialize() expects a node returned by parse()',
			});
		}
	});

	it('rejects the placeholder AST of a parse with errors', () => {
		assert.throws(() => roundTrip('<p>{</p>'), /AST of a source with parse errors/);
		assert.equal(roundTrip('<this />'), '<this />');
	});
});

const FIXTURES_DIR = new URL(
	'../../../../../crates/astro_codegen/tests/fixtures/',
	import.meta.url,
);

function hasErrors(source: string): boolean {
	return parse(source).diagnostics.some((diagnostic) => diagnostic.severity === 'error');
}

function withoutSpans(ast: unknown): string {
	const ignored = new Set(['start', 'end', 'raw', 'comments']);
	return JSON.stringify(ast, (key, value) => (ignored.has(key) ? undefined : value));
}

describe('serialize/fixtures', () => {
	const sources = readdirSync(FIXTURES_DIR)
		// TODO(withastro/oxc#15): un-skip once the AST JSON escapes the backslash in its attribute name.
		.filter((file) => file.endsWith('.astro') && file !== '_110_backtick_in_attribute_name.astro')
		.map((file) => readFileSync(new URL(file, FIXTURES_DIR), 'utf8'))
		.filter((source) => !hasErrors(source));

	it(`round-trips ${sources.length} fixtures to the same AST, idempotently`, () => {
		for (const source of sources) {
			const output = roundTrip(source);
			const reparsed = parse(output).ast;
			assert.equal(withoutSpans(reparsed), withoutSpans(parse(source).ast), output);
			assert.equal(serialize(reparsed, output), output);
		}
	});
});
