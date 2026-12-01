import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parse } from '@astrojs/compiler-rs';
import { applyEdits, insertAfter, insertBefore, replaceNode } from '@astrojs/compiler-rs/utils';

function find(value: any, predicate: (node: any) => boolean): any {
	if (Array.isArray(value)) {
		for (const item of value) {
			const found = find(item, predicate);
			if (found) return found;
		}
		return undefined;
	}
	if (value === null || typeof value !== 'object') return undefined;
	if (typeof value.type === 'string' && predicate(value)) return value;
	for (const key in value) {
		const found = find(value[key], predicate);
		if (found) return found;
	}
	return undefined;
}

const element = (name: string) => (node: any) =>
	node.type === 'JSXElement' && node.openingElement.name.name === name;

function edit(source: string, makeEdits: (ast: any) => any[]) {
	return applyEdits(source, makeEdits(parse(source).ast));
}

const CHANGED = /Edits changed how the code around them is parsed/;

describe('applyEdits refuses', () => {
	it('overlapping edits', () => {
		const source = '<p>abcdef</p>';
		assert.throws(
			() =>
				applyEdits(source, [
					{ start: 3, end: 6, text: '' },
					{ start: 5, end: 7, text: '' },
				]),
			/Edits 0 and 1 overlap/,
		);
		assert.throws(
			() =>
				applyEdits(source, [
					{ start: 4, end: 4, text: 'x' },
					{ start: 3, end: 6, text: 'y' },
				]),
			/Edits 1 and 0 overlap/,
		);
	});

	it('invalid ranges', () => {
		const source = '<p>a</p>';
		for (const range of [
			{ start: -1, end: 2 },
			{ start: 5, end: 3 },
			{ start: 0, end: 9 },
			{ start: 1.5, end: 2 },
		]) {
			assert.throws(
				() => applyEdits(source, [{ ...range, text: '' }]),
				/Edit 0: invalid range .* \(source length 8\)/,
			);
		}
	});

	it('splitting a surrogate pair and malformed text', () => {
		assert.throws(
			() => applyEdits('<p>😀</p>', [{ start: 4, end: 4, text: 'a' }]),
			/Edit 0: offset 4 splits a surrogate pair/,
		);
		assert.throws(
			() => applyEdits('<p>a</p>', [{ start: 3, end: 4, text: '\ud83d' }]),
			/Edit 0: text must be a well-formed string/,
		);
	});

	it('edits that are not an array of objects', () => {
		const message = /edits must be an array of \{ start, end, text \} objects/;
		for (const edits of [
			null,
			undefined,
			{},
			[null],
			[1],
			[{ start: 0, end: 0, text: '' }, null],
		]) {
			assert.throws(() => Reflect.apply(applyEdits, undefined, ['<p>a</p>', edits]), {
				name: 'TypeError',
				message,
			});
		}
	});

	it('an internal parser failure, reported as such', () => {
		assert.throws(
			() => applyEdits('<a b="1>x</a><i c="2"/>', []),
			(error: Error) => {
				assert.match(error.message, /^Internal parser failure on the source: /);
				assert.doesNotMatch(error.message, /parse errors/);
				return true;
			},
		);
	});

	it('a source with parse errors', () => {
		assert.throws(
			() => applyEdits('<p>a', []),
			/The source has parse errors, so edits to it cannot be verified/,
		);
	});

	it('a result with parse errors', () => {
		const source = '<main><p>{x}</p></main>';
		assert.throws(
			() => edit(source, (ast) => [insertBefore(find(ast, element('p')), '<div>')]),
			/The edited source has parse errors/,
		);
		assert.throws(
			() =>
				applyEdits(source, [
					{ start: source.indexOf('}'), end: source.indexOf('}') + 1, text: '' },
				]),
			/The edited source has parse errors/,
		);
	});

	it('an unterminated comment that hides trailing text', () => {
		const source = '<p>a</p> tail text';
		assert.throws(
			() => edit(source, (ast) => [insertAfter(find(ast, element('p')), '<!--')]),
			CHANGED,
		);
	});

	it('an unterminated comment that hides later elements', () => {
		const source = '<p>a</p><p>b</p><!-- note -->';
		assert.throws(
			() => edit(source, (ast) => [insertAfter(find(ast, element('p')), '<!--')]),
			CHANGED,
		);
	});

	it('a quote that splits an attribute value', () => {
		const source = '<a title="x">link</a>';
		assert.throws(
			() =>
				edit(source, (ast) => {
					const { value } = find(ast, (node) => node.type === 'JSXAttribute');
					return [{ start: value.start + 1, end: value.end - 1, text: 'a" b="c' }];
				}),
			CHANGED,
		);
	});

	it('adding is:raw to an element with children', () => {
		const source = '<div>{x}<b>y</b></div>';
		assert.throws(
			() =>
				edit(source, (ast) => [
					insertAfter(find(ast, element('div')).openingElement.name, ' is:raw'),
				]),
			CHANGED,
		);
	});

	describe('frontmatter edits that change neighbouring code', () => {
		it('an injected fence', () => {
			const source = '---\nconst a = 1;\n---\n<p />';
			assert.throws(
				() => edit(source, (ast) => [insertAfter(ast.frontmatter.program.body[0], '\n---\n')]),
				CHANGED,
			);
		});

		it('a line comment before a statement on a shared line', () => {
			const source = '---\nconst a = 1; const b = 2;\n---\n';
			assert.throws(
				() => edit(source, (ast) => [insertBefore(ast.frontmatter.program.body[1], '// ')]),
				CHANGED,
			);
		});

		it('a statement merged with its neighbour by ASI', () => {
			const source = '---\nconst x = 1\n---\n<p>{x}</p>\n';
			assert.throws(
				() => edit(source, (ast) => [insertAfter(ast.frontmatter.program.body[0], '\n(x)')]),
				CHANGED,
			);
		});
	});

	describe('edits at a node edge that change more than that node', () => {
		const stmt = (ast: any, i = 0) => ast.frontmatter.program.body[i];
		const id = (name: string) => (ast: any) =>
			find(ast, (node) => node.type === 'Identifier' && node.name === name);
		const at = (source: string, needle: string, text = '') => {
			const start = source.indexOf(needle);
			return { start, end: start + needle.length, text };
		};
		const cases: [string, string, (ast: any) => any[]][] = [
			[
				'a regular expression read as division after a statement',
				'---\nconst a = b\n---\n',
				(ast) => [insertAfter(stmt(ast), '\n/x/g.test(c)')],
			],
			[
				'a removed semicolon that merges a statement with a regular expression',
				'---\nlet a = b;\n/x/g.test(c);\n---\n',
				(ast) => [{ start: stmt(ast).end - 1, end: stmt(ast).end, text: '' }],
			],
			[
				'removed parentheses around an optional chain',
				'---\nconst v = (a?.b).c;\n---\n',
				() => {
					const s = '---\nconst v = (a?.b).c;\n---\n';
					return [at(s, '('), at(s, ')')];
				},
			],
			[
				'code that displaces a "use strict" directive',
				'---\n"use strict";\nlet x = 1;\n---\n',
				(ast) => [insertBefore(stmt(ast), 'foo(); ')],
			],
			[
				'an operator that swallows the next statement',
				'---\nconst x = a\nfoo()\n---\n',
				(ast) => [insertAfter(id('a')(ast), ' +')],
			],
			[
				'a replacement that swallows the next statement',
				'---\nconst x = a\nfoo()\n---\n',
				(ast) => [replaceNode(id('a')(ast), 'a +')],
			],
			[
				'an edge insert that changes the parent statement type',
				'---\nfoo;\n---\n',
				(ast) => [insertBefore(id('foo')(ast), 'function '), insertAfter(id('foo')(ast), ' () {}')],
			],
			[
				'`new` before a call',
				'---\nfoo();\n---\n',
				(ast) => [
					insertBefore(
						find(ast, (n) => n.type === 'CallExpression'),
						'new ',
					),
				],
			],
			[
				'an identifier extended at its end',
				'<p>{x}</p>',
				(ast) => [insertAfter(id('x')(ast), 'y')],
			],
			[
				'a line comment after a statement on a shared line',
				'---\nconst a = 1; const b = 2;\n---\n',
				(ast) => [insertAfter(stmt(ast), ' //')],
			],
			[
				'a block comment closed by a later one',
				'---\nconst a = 1; /* c */\n---\n',
				(ast) => [
					insertAfter(
						find(ast, (n) => n.type === 'Literal'),
						' /* ',
					),
				],
			],
			[
				'a template literal that swallows code',
				'---\nconst a = x; const b = `y`;\n---\n',
				(ast) => [insertAfter(id('x')(ast), ' + `')],
			],
			[
				'a generator star that turns `yield` into an expression',
				'---\nfunction f() { yield\n(1) }\n---\n',
				() => [{ start: 12, end: 12, text: '*' }],
			],
			[
				'a script type that changes how its body is parsed',
				'<script>let a = 1;</script>',
				(ast) => [
					insertAfter(find(ast, element('script')).openingElement.name, ' type="text/plain"'),
				],
			],
			[
				'text before the frontmatter fence',
				'---\nconst a = 1;\n---\n<p />',
				() => [{ start: 0, end: 0, text: 'x' }],
			],
			[
				'a comment before the frontmatter fence',
				'---\nconst a = 1;\n---\n<p />',
				() => [{ start: 0, end: 0, text: '<!-- c -->' }],
			],
			[
				'removing the opening fence',
				'---\nconst a = 1;\n---\n<p />',
				() => [{ start: 0, end: 4, text: '' }],
			],
		];
		for (const [name, source, makeEdits] of cases) {
			it(name, () => {
				assert.throws(() => edit(source, makeEdits), CHANGED);
			});
		}
	});

	describe('edits that take in neighbouring code', () => {
		const fm = (code: string) => `---\n${code}\n---\n<p>hi</p>\n`;
		const offset = (source: string, needle: string) => {
			const i = source.indexOf(needle);
			assert.ok(i >= 0, needle);
			return i;
		};
		const afterText = (source: string, needle: string, text: string) => {
			const i = offset(source, needle) + needle.length;
			return { start: i, end: i, text };
		};
		const beforeText = (source: string, needle: string, text: string) => {
			const i = offset(source, needle);
			return { start: i, end: i, text };
		};
		const replaceText = (source: string, needle: string, text: string) => {
			const i = offset(source, needle);
			return { start: i, end: i + needle.length, text };
		};
		const decl = fm('const a = f\nfoo()');
		const calls = fm('a();\nfoo();');
		const args = fm('f(a,\n  b)');
		const cases: [string, string, (source: string) => any[]][] = [
			// A comment before the line break must not let the next line continue the statement.
			[
				'a line comment, then a call on the next line',
				decl,
				(s) => [afterText(s, 'const a = f', ' // note\n(g)')],
			],
			[
				'a block comment, then a call on the next line',
				decl,
				(s) => [afterText(s, 'const a = f', ' /* n */\n(g)')],
			],
			[
				'a block comment holding the line break',
				decl,
				(s) => [afterText(s, 'const a = f', ' /*\n*/ (g)')],
			],
			[
				'a comment and a call on the next line in two edits at one offset',
				decl,
				(s) => [afterText(s, 'const a = f', '/* n */'), afterText(s, 'const a = f', '\n(g)')],
			],
			[
				'a block comment after a line break that tags the next template',
				fm('a();\n`x`.trim()'),
				(s) => [beforeText(s, '`x`', 'foo\n/* c */')],
			],
			[
				'a class field merged with the next by ASI',
				fm('class K {\n  x = 1\n  z = 3\n}'),
				(s) => [afterText(s, 'x = 1', '\n  [y] = 2')],
			],
			// A prefix inserted after a node must not take in the code after it.
			['`if` after a statement', calls, (s) => [afterText(s, 'a();', ' if (x)')]],
			['`if` on a new line after a statement', calls, (s) => [afterText(s, 'a();', '\nif (x)')]],
			['`while` after a statement', calls, (s) => [afterText(s, 'a();', ' while (x)')]],
			['`for` after a statement', calls, (s) => [afterText(s, 'a();', '\nfor (const q of r)')]],
			['a label after a statement', calls, (s) => [afterText(s, 'a();', ' lbl:')]],
			[
				'`export` before a declaration',
				fm('a();\nconst z = 1;'),
				(s) => [afterText(s, 'a();', '\nexport')],
			],
			[
				'`export default` before a function',
				fm('a();\nfunction f() {}'),
				(s) => [afterText(s, 'a();', '\nexport default')],
			],
			[
				'`if` in a blank line between statements',
				fm('a();\n\nfoo();'),
				(s) => [afterText(s, 'a();\n', 'if (x)')],
			],
			['an arrow before the next argument', args, (s) => [afterText(s, 'a,', ' () =>')]],
			['`!` before the next argument', args, (s) => [afterText(s, 'a,', ' !')]],
			// A replaced first or last child must keep its parents' types and own data.
			['`new` by replacing a callee', fm('foo(x);'), (s) => [replaceText(s, 'foo', 'new foo')]],
			[
				'a declaration by replacing an assignment target',
				fm('a = b;'),
				(s) => [replaceText(s, 'a', 'let a')],
			],
			[
				'a getter by replacing a method key',
				fm('o = { a() {} };'),
				(s) => [replaceText(s, 'a', 'get a')],
			],
			[
				'an optional chain by replacing a parenthesized object',
				fm('v = (a?.b).c;'),
				(s) => [replaceText(s, '(a?.b)', 'a?.b')],
			],
			[
				'a call by replacing a member with a leading space',
				fm('v = a.b;'),
				(s) => [replaceText(s, 'b', 'b() ')],
			],
		];
		for (const [name, source, makeEdits] of cases) {
			it(name, () => {
				assert.throws(() => applyEdits(source, makeEdits(source)), CHANGED);
			});
		}
	});

	it('changes to a node next to an edit or to the enclosing expression', () => {
		const source = '<p>{x}</p><p>{a + b}</p>';
		assert.throws(
			() =>
				edit(source, (ast) => [
					insertAfter(
						find(ast, (node) => node.type === 'Identifier'),
						'y',
					),
				]),
			CHANGED,
		);
		assert.throws(() => applyEdits(source, [{ start: 16, end: 17, text: ',' }]), CHANGED);
	});

	it('with a message that names the node and its source span', () => {
		const source = '<p>{x}</p>';
		assert.throws(
			() =>
				edit(source, (ast) => [
					insertAfter(
						find(ast, (node) => node.type === 'Identifier'),
						'y',
					),
				]),
			{
				message:
					'Edits changed how the code around them is parsed: Identifier at 4-5 of the source is missing from the result. Replace the whole node instead.',
			},
		);
	});

	it('with a message that names an unexpected node by its result span', () => {
		const source = '<p>a<!--<b>x</b>-->c</p>';
		assert.throws(
			() =>
				applyEdits(source, [
					{ start: 4, end: 8, text: '' },
					{ start: 16, end: 19, text: '' },
				]),
			{
				message:
					'Edits changed how the code around them is parsed: unexpected JSXElement at 4-12 of the result.',
			},
		);
	});
});
