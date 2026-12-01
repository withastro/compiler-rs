import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parse } from '@astrojs/compiler-rs';
import {
	applyEdits,
	insertAfter,
	insertBefore,
	removeNode,
	replaceNode,
} from '@astrojs/compiler-rs/utils';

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

describe('applyEdits', () => {
	it('renames a component and keeps everything else byte for byte', () => {
		const source = `---
// The card
import Card   from "./Card.astro";
const title = 'Hi'
---
<!-- keep -->
<Card    title={title}>  <b>x</b>
</Card >
`;
		const result = edit(source, (ast) => {
			const card = find(ast, element('Card'));
			return [
				replaceNode(card.openingElement.name, 'Panel'),
				replaceNode(card.closingElement.name, 'Panel'),
			];
		});
		assert.equal(result.code, source.replace('<Card ', '<Panel ').replace('</Card ', '</Panel '));
		assert.deepEqual(result.ast, parse(result.code).ast);
	});

	it('inserts an import after the last import', () => {
		const source = '---\nimport A from "./A.astro";\nconst x = 1;\n---\n<A />\n';
		const { code } = edit(source, (ast) => {
			const imports = ast.frontmatter.program.body.filter(
				(node: any) => node.type === 'ImportDeclaration',
			);
			return [insertAfter(imports.at(-1), '\nimport B from "./B.astro";')];
		});
		assert.equal(
			code,
			'---\nimport A from "./A.astro";\nimport B from "./B.astro";\nconst x = 1;\n---\n<A />\n',
		);
	});

	it('inserts at the top of a frontmatter that starts with a comment', () => {
		const source = '---\n// comment\nconst x = 1;\n---\n<p>{x}</p>\n';
		const { code } = applyEdits(source, [
			{ start: 4, end: 4, text: 'import B from "./B.astro";\n' },
		]);
		assert.equal(
			code,
			'---\nimport B from "./B.astro";\n// comment\nconst x = 1;\n---\n<p>{x}</p>\n',
		);
	});

	it('appends a statement at the end of the frontmatter', () => {
		const source = '---\nconst x = 1;\n---\n<p>{x}</p>\n';
		const { code } = edit(source, (ast) => [
			insertAfter(ast.frontmatter.program, 'const y = 2;\n'),
		]);
		assert.equal(code, '---\nconst x = 1;\nconst y = 2;\n---\n<p>{x}</p>\n');
	});

	it('adds a frontmatter to a file without one', () => {
		const { code } = applyEdits('<p>a</p>', [
			{ start: 0, end: 0, text: '---\nimport B from "./B.astro";\n---\n' },
		]);
		assert.equal(code, '---\nimport B from "./B.astro";\n---\n<p>a</p>');
	});

	it('inserts a component before a slot', () => {
		const source = '<html><body><slot /></body></html>';
		const { code } = edit(source, (ast) => [
			insertBefore(find(ast, element('slot')), '<Header />'),
		]);
		assert.equal(code, '<html><body><Header /><slot /></body></html>');
	});

	it('wraps an element and an expression', () => {
		const source = '<main><p>{x}</p></main>';
		const { code } = edit(source, (ast) => {
			const p = find(ast, element('p'));
			const x = find(ast, (node) => node.type === 'Identifier');
			return [
				insertBefore(p, '<Wrap>'),
				insertAfter(p, '</Wrap>'),
				insertBefore(x, 'fmt('),
				insertAfter(x, ')'),
			];
		});
		assert.equal(code, '<main><Wrap><p>{fmt(x)}</p></Wrap></main>');
	});

	it('replaces non-ASCII text and places edits after astral characters', () => {
		const source = '<p>Héllo 😀</p><b>😀x</b>';
		const { code } = edit(source, (ast) => {
			const text = find(ast, (node) => node.type === 'JSXText' && node.value.startsWith('H'));
			const bold = find(ast, element('b'));
			return [replaceNode(text, 'Grüße 🎉'), insertBefore(bold.closingElement, '!')];
		});
		assert.equal(code, '<p>Grüße 🎉</p><b>😀x!</b>');
	});

	it('inserts an element inside a text node and removes one between text nodes', () => {
		assert.equal(
			applyEdits('<p>hello world</p>', [{ start: 8, end: 8, text: '<b>x</b>' }]).code,
			'<p>hello<b>x</b> world</p>',
		);
		assert.equal(
			edit('<p>a<b>x</b>c</p>', (ast) => [removeNode(find(ast, element('b')))]).code,
			'<p>ac</p>',
		);
	});

	describe('attributes', () => {
		const source = '<a href="/old" class="x">link</a>';
		const attribute = (ast: any, name: string) =>
			find(ast, (node) => node.type === 'JSXAttribute' && node.name.name === name);

		it('replaces a value', () => {
			const { code } = edit(source, (ast) => [replaceNode(attribute(ast, 'href').value, '{url}')]);
			assert.equal(code, '<a href={url} class="x">link</a>');
		});

		it('replaces the inside of quotes', () => {
			const { code } = edit(source, (ast) => {
				const { value } = attribute(ast, 'href');
				return [{ start: value.start + 1, end: value.end - 1, text: '/new' }];
			});
			assert.equal(code, '<a href="/new" class="x">link</a>');
		});

		it('adds an attribute after the last one', () => {
			const { code } = edit(source, (ast) => [
				insertAfter(attribute(ast, 'class'), ' target="_blank"'),
			]);
			assert.equal(code, '<a href="/old" class="x" target="_blank">link</a>');
		});

		it('removes an attribute', () => {
			const { code } = edit(source, (ast) => {
				const node = attribute(ast, 'class');
				return [{ start: node.start - 1, end: node.end, text: '' }];
			});
			assert.equal(code, '<a href="/old">link</a>');
		});
	});

	it('edits a text node deep inside components and slots', () => {
		const source =
			'<Layout><Card><Fragment slot="title">Old title</Fragment><p>body</p></Card></Layout>';
		const { code } = edit(source, (ast) => [
			replaceNode(
				find(ast, (node) => node.type === 'JSXText' && node.value === 'Old title'),
				'New title',
			),
		]);
		assert.equal(
			code,
			'<Layout><Card><Fragment slot="title">New title</Fragment><p>body</p></Card></Layout>',
		);
	});

	it('edits JSX inside an expression', () => {
		const source = '<ul>{items.map((i) => <li>{i}</li>)}</ul>';
		const { code } = edit(source, (ast) => [
			replaceNode(
				find(ast, (node) => node.type === 'Identifier' && node.name === 'items'),
				'posts',
			),
			insertAfter(find(ast, element('li')).openingElement.name, ' class="item"'),
		]);
		assert.equal(code, '<ul>{posts.map((i) => <li class="item">{i}</li>)}</ul>');
	});

	it('adds and removes sibling elements inside an expression', () => {
		const source = '<div>{show && <p>x</p>}{show && <a /><b />}</div>';
		const { code } = edit(source, (ast) => [
			insertBefore(find(ast, element('p')), '<hr />'),
			removeNode(find(ast, element('a'))),
		]);
		assert.equal(code, '<div>{show && <hr /><p>x</p>}{show && <b />}</div>');
	});

	it('edits style text and script code', () => {
		const source = '<style>h1 { color: red; }</style><script>let a = 1;</script>';
		const { code } = edit(source, (ast) => [
			replaceNode(
				find(ast, (node) => node.type === 'JSXText'),
				'h1 { color: blue; }',
			),
			replaceNode(
				find(ast, (node) => node.type === 'Literal' && node.value === 1),
				'2',
			),
		]);
		assert.equal(code, '<style>h1 { color: blue; }</style><script>let a = 2;</script>');
	});

	it('orders edits by position, then by array order', () => {
		const source = '<p>abc</p>';
		assert.equal(
			applyEdits(source, [
				{ start: 5, end: 6, text: 'C' },
				{ start: 3, end: 3, text: '1' },
				{ start: 3, end: 3, text: '2' },
				{ start: 3, end: 4, text: 'A' },
				{ start: 4, end: 4, text: '-' },
			]).code,
			'<p>12A-bC</p>',
		);
	});

	it('keeps CRLF line endings', () => {
		const source = '---\r\nconst a = 1;\r\n---\r\n<p>a</p>\r\n';
		const { code } = edit(source, (ast) => [
			replaceNode(
				find(ast, (node) => node.type === 'JSXText'),
				'b',
			),
		]);
		assert.equal(code, '---\r\nconst a = 1;\r\n---\r\n<p>b</p>\r\n');
	});

	it('returns the source unchanged for no edits', () => {
		const source = '<p>a</p>\n';
		const result = applyEdits(source, []);
		assert.equal(result.code, source);
		assert.deepEqual(result.ast, parse(source).ast);
	});

	it('returns the diagnostics of the edited source', () => {
		const source = '<p>a</p>\n';
		const result = applyEdits(source, [{ start: 8, end: 8, text: '<p>b</p>' }]);
		assert.deepEqual(result.diagnostics, parse(result.code).diagnostics);
	});

	it('verifies one edit per element in time near-linear in their number', () => {
		const paragraphs = Array.from({ length: 10000 }, (_, i) => `<p>${i}</p>`);
		const source = `<div>${paragraphs.join('\n')}</div>`;
		const edits = [];
		let offset = 5;
		for (const paragraph of paragraphs) {
			edits.push({ start: offset + 3, end: offset + 3, text: '!' });
			offset += paragraph.length + 1;
		}
		const started = performance.now();
		const { code } = applyEdits(source, edits);
		// Scanning every edit for every node took several times this bound.
		assert.ok(performance.now() - started < 5000);
		assert.equal(code, source.replaceAll('<p>', '<p>!'));
	});

	it('builds edits with only start, end and text', () => {
		const node = { type: 'JSXText', start: 2, end: 5, value: 'abc' };
		assert.deepEqual(insertBefore(node, 'x'), { start: 2, end: 2, text: 'x' });
		assert.deepEqual(insertAfter(node, 'x'), { start: 5, end: 5, text: 'x' });
		assert.deepEqual(replaceNode(node, 'x'), { start: 2, end: 5, text: 'x' });
		assert.deepEqual(removeNode(node), { start: 2, end: 5, text: '' });
	});
});
