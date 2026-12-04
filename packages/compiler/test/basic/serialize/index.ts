import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { parse } from '@astrojs/compiler-rs';
import { serialize } from '@astrojs/compiler-rs/utils';

function roundTrip(source: string): string {
	return serialize(parse(source).ast);
}

function edit(source: string, change: (ast: any) => void): string {
	const { ast } = parse(source);
	change(ast);
	return serialize(ast);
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
	['names', '<Card.Body><my-element /></Card.Body>'],
	['fragment', '<><p>a</p></>'],
	['attributes', '<a client:load c="d" e={f} {...g} h={<i />} j=\'"\' />'],
	[
		'markup in expressions',
		'<ul>{items.map((item) => <li>{item.map((x) => <b>{x}</b>)}</li>)}</ul>',
	],
	['scripts', '<script src="a.js" /><script>\n\tconst a = "<b>";\n</script>'],
	['is:raw', '<pre is:raw>{not an expression} <b></pre>'],
	['HTML comments and doctypes', '<!-- a -->\n<!DOCTYPE html>'],
	['entities', '<p title="&amp;">a &lt; b</p>'],
	['non-ASCII and astral characters', '<p title="é😀">é😀 {a} 😀{b}</p>{c}'],
	['comments in JavaScript', '---\n// a\nconst a = 1; // b\n// c\n---\n<p>{/* d */ e /* f */}</p>'],
	['comments in markup', '<p>{/* a */}{// b\n\t}</p><a {/* c */} d {// e\n} />'],
	['comments in scripts', '<script>\n\t// a\n\tlet b;\n</script><script>\n\t/* c */\n</script>'],
	['a frontmatter of comments', '---\n// a\n/* b */\n---'],
];

describe('serialize', () => {
	for (const [name, source] of ROUND_TRIPS) {
		it(`round-trips ${name}`, () => {
			assert.equal(roundTrip(source), source);
		});
	}

	it('normalises formatting', () => {
		assert.equal(
			roundTrip('<!doctype html><br><img\n  src="a"\n  alt=\'b\'/><a e=f=g href=/foo/ ></a >'),
			'<!DOCTYPE html><br /><img src="a" alt="b" /><a e="f=g" href="/foo/"></a>',
		);
		assert.equal(roundTrip('<a {b} c=`d${e}` />'), '<a b={b} c={`d${e}`} />');
		assert.equal(roundTrip('{ok && <a /><b />}'), '{ok && <><a /><b /></>}');
		assert.equal(roundTrip('---\nconst a=1;let b\n---'), '---\nconst a = 1;\nlet b;\n---');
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

	it('prints edited JavaScript', () => {
		assert.equal(
			edit('<p>{a}</p>', (ast) => (ast.body[0].children[0].expression.name = 'b')),
			'<p>{b}</p>',
		);
		assert.equal(
			edit('{ok && <a />}', (ast) => (ast.body[0].expression.right = element('b'))),
			'{ok && <b />}',
		);
		assert.equal(
			edit('---\nconst a = 1;\n---', (ast) => {
				const literal = ast.frontmatter.program.body[0].declarations[0].init;
				literal.value = 2;
				delete literal.raw;
			}),
			'---\nconst a = 2;\n---',
		);
	});

	it('moves JavaScript', () => {
		const output = edit('<div>{a}</div><p>{b}</p>', (ast) => {
			const [div, p] = ast.body;
			[div.children, p.children] = [p.children, div.children];
		});
		assert.equal(output, '<div>{b}</div><p>{a}</p>');
	});

	it('moves comments with their nodes', () => {
		const source =
			'---\n// about a\nconst a = 1;\nconst b = 2; // about b\n---\n<p {/* about a */} a="b" />';
		const output = edit(source, (ast) => {
			ast.frontmatter.program.body.reverse();
			ast.body[0].openingElement.attributes = [];
		});
		assert.equal(output, '---\nconst b = 2; // about b\n\n// about a\nconst a = 1;\n---\n<p />');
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

	it('prints a subtree', () => {
		const { ast } = parse('---\nconst a = 1;\n---\n<ul><li class="a">{a /* b */}</li></ul>');
		const li = ast.body[0].children[0];
		assert.equal(serialize(li), '<li class="a">{a /* b */}</li>');
		assert.equal(serialize(li.children[0]), '{a /* b */}');
	});

	it('prints a hand-built AST', () => {
		const ast = { type: 'AstroRoot', body: [element('p', [{ type: 'JSXText', value: 'x' }])] };
		assert.equal(serialize(ast), '<p>x</p>');
	});
});

describe('serialize/unvalidated output', () => {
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
	it('rejects anything but a node', () => {
		for (const value of [[], undefined, 'p']) {
			assert.throws(() => serialize(value as any), {
				name: 'TypeError',
				message: 'serialize() expects a node returned by parse()',
			});
		}
	});
});

const FIXTURES_DIR = new URL(
	'../../../../../crates/astro_codegen/tests/fixtures/',
	import.meta.url,
);

function hasErrors(source: string): boolean {
	return parse(source).diagnostics.some((diagnostic) => diagnostic.severity === 'error');
}

/** The AST without positions, comments and parentheses, which the printer may add. */
function normalise(ast: unknown): string {
	const ignored = new Set(['start', 'end', 'raw', 'comments']);
	return JSON.stringify(ast, (key, value) => {
		if (ignored.has(key)) return undefined;
		while (value?.type === 'ParenthesizedExpression') value = value.expression;
		return value;
	});
}

describe('serialize/fixtures', () => {
	const sources = readdirSync(FIXTURES_DIR)
		.filter((file) => file.endsWith('.astro'))
		.map((file) => readFileSync(new URL(file, FIXTURES_DIR), 'utf8'))
		.filter((source) => !hasErrors(source));

	it(`round-trips ${sources.length} fixtures to the same AST, idempotently`, () => {
		for (const source of sources) {
			const output = roundTrip(source);
			const reparsed = parse(output).ast;
			assert.equal(normalise(reparsed), normalise(parse(source).ast), output);
			assert.equal(serialize(reparsed), output);
		}
	});
});
