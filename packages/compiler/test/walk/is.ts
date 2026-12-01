import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parse } from '@astrojs/compiler-rs';
import type { Node } from '@astrojs/compiler-rs/types';
import { is, walk } from '@astrojs/compiler-rs/utils';

const KINDS = [
	'root',
	'frontmatter',
	'script',
	'doctype',
	'comment',
	'text',
	'expression',
	'element',
	'component',
	'customElement',
	'fragment',
] as const;

type Guard = keyof typeof is;

function describeNode(node: Node): string {
	if (node.type === 'JSXElement') {
		const name = node.openingElement.name;
		if (name.type === 'JSXIdentifier') return `<${name.name}>`;
		if (name.type === 'JSXMemberExpression' && name.object.type === 'JSXIdentifier') {
			return `<${name.object.name}.${name.property.name}>`;
		}
		return name.type;
	}
	if (node.type === 'JSXText') return JSON.stringify(node.value);
	return node.type;
}

/** The nodes of `source` that `guard` matches, outside the frontmatter and scripts. */
function matches(source: string, guard: Guard): string[] {
	const out: string[] = [];
	walk(parse(source).ast, (node) => {
		if (is[guard](node)) out.push(describeNode(node));
		if (node.type === 'Program') return false;
	});
	return out;
}

describe('is', () => {
	it('root and frontmatter', () => {
		assert.deepEqual(matches('<p />', 'root'), ['AstroRoot']);
		assert.deepEqual(matches('---\nconst a = 1;\n---\n', 'frontmatter'), ['AstroFrontmatter']);
		// An empty frontmatter node stands in when the file has none.
		assert.deepEqual(matches('<p />', 'frontmatter'), ['AstroFrontmatter']);
	});

	it('doctype and comment', () => {
		const source = '<!DOCTYPE html><!-- note --><html>{/* js */}</html>';
		assert.deepEqual(matches(source, 'doctype'), ['AstroDoctype']);
		assert.deepEqual(matches(source, 'comment'), ['AstroComment']);
	});

	it('script', () => {
		assert.deepEqual(matches('<script>let a = 1;</script>', 'script'), ['AstroScript']);
		assert.deepEqual(matches('<script>let a = 1;</script>', 'element'), ['<script>']);
	});

	it('text, including style content', () => {
		const style = 'div { & span { color: red; }}';
		assert.deepEqual(matches(`<style>${style}</style>`, 'text'), [JSON.stringify(style)]);
		assert.deepEqual(matches('<h1>Hello world!</h1>', 'text'), ['"Hello world!"']);
		assert.deepEqual(matches('{foo}，', 'text'), ['"，"']);
	});

	it('whitespace', () => {
		assert.deepEqual(matches('<p> </p>\n<b>x</b>', 'whitespace'), ['" "', '"\\n"']);
	});

	it('expression, including spread children and attribute values', () => {
		assert.deepEqual(matches('<p>{a}{...xs}<b x={1} /></p>', 'expression'), [
			'JSXExpressionContainer',
			'JSXSpreadChild',
			'JSXExpressionContainer',
		]);
	});

	it('element, component and custom element', () => {
		const source =
			'<html lang="en"><head><BaseHead /></head><body><my-el /><Foo.Bar /><Header /></body></html>';
		assert.deepEqual(matches(source, 'element'), ['<html>', '<head>', '<body>']);
		assert.deepEqual(matches(source, 'component'), ['<BaseHead>', '<Foo.Bar>', '<Header>']);
		assert.deepEqual(matches(source, 'customElement'), ['<my-el>']);
	});

	it('fragment', () => {
		const source = '<>Hello</><Fragment>World</Fragment>';
		assert.deepEqual(matches(source, 'fragment'), ['JSXFragment', '<Fragment>']);
		assert.deepEqual(matches(source, 'component'), []);
		assert.deepEqual(matches(source, 'element'), []);
	});

	it('tag', () => {
		assert.deepEqual(matches('<><a /><my-el /><Foo /></>', 'tag'), [
			'JSXFragment',
			'<a>',
			'<my-el>',
			'<Foo>',
		]);
	});

	it('parent and literal', () => {
		const source = '<!DOCTYPE html><!-- c --><p>hi</p><>x</>';
		assert.deepEqual(matches(source, 'parent'), ['AstroRoot', '<p>', 'JSXFragment']);
		assert.deepEqual(matches(source, 'literal'), ['AstroDoctype', 'AstroComment', '"hi"', '"x"']);
	});

	it('kind guards match each template node exactly once and no JavaScript node', () => {
		const source = `---
import { Code, Markdown } from 'astro/components';

const {isRequired, description, example} = Astro.props;
---
<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>Document</title></head>
<body>
<slot />
{isRequired && <p class="mt-16 badge badge-info">Required</p>}
{description?.trim() && <Markdown content={description} />}
{example && <><Code code={example} lang="astro" /><my-el {...example} /></>}
<!-- end -->
<script>console.log(1)</script>
</body>
</html>`;
		walk(parse(source).ast, (node) => {
			const kinds = KINDS.filter((kind) => is[kind](node));
			const template =
				node.type.startsWith('Astro') ||
				/^JSX(Text|Element|Fragment|ExpressionContainer|SpreadChild)$/.test(node.type);
			assert.equal(kinds.length, template ? 1 : 0, `${node.type}: ${kinds.join(', ')}`);
		});
	});
});
