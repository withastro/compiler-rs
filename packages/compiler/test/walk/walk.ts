import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parse } from '@astrojs/compiler-rs';
import { is, type Node, walk, walkAsync } from '@astrojs/compiler-rs/utils';

type Visit = { node: Node; parent?: Node; index?: number; key?: string };

function visits(source: string): Visit[] {
	const out: Visit[] = [];
	walk(parse(source).ast, (node, parent, index, key) => {
		out.push({ node, parent, index, key });
	});
	return out;
}

function label({ node, index, key }: Visit): string {
	return `${node.type}:${key ?? ''}${index === undefined ? '' : `[${index}]`}`;
}

describe('walk', () => {
	it('visits every node once, parents first, in property order', () => {
		const order = visits('---\nconst a = 1;\n---\n<div class="x">{a}</div>').map(label);
		assert.deepEqual(order, [
			'AstroRoot:',
			'AstroFrontmatter:frontmatter',
			'Program:program',
			'VariableDeclaration:body[0]',
			'VariableDeclarator:declarations[0]',
			'Identifier:id',
			'Literal:init',
			'JSXElement:body[0]',
			'JSXOpeningElement:openingElement',
			'JSXIdentifier:name',
			'JSXAttribute:attributes[0]',
			'JSXIdentifier:name',
			'Literal:value',
			'JSXExpressionContainer:children[0]',
			'Identifier:expression',
			'JSXClosingElement:closingElement',
			'JSXIdentifier:name',
		]);
	});

	it('passes the parent, key and index holding each node', () => {
		const all = visits(
			'---\nconst { a, b } = Astro.props;\n---\n<ul>{[a, b].map((x) => <li>{x}</li>)}</ul>',
		);
		assert.equal(all[0].parent, undefined);
		for (const { node, parent, index, key } of all.slice(1)) {
			assert.ok(parent && key);
			const slot = (parent as unknown as Record<string, unknown>)[key];
			assert.equal(index === undefined ? slot : (slot as unknown[])[index], node);
		}
		assert.equal(new Set(all.map((v) => v.node)).size, all.length);
	});

	it('reaches script programs', () => {
		const types = visits('<script>let a = 1;</script>').map((v) => v.node.type);
		assert.deepEqual(types.slice(0, 6), [
			'AstroRoot',
			'AstroFrontmatter',
			'Program',
			'JSXElement',
			'JSXOpeningElement',
			'JSXIdentifier',
		]);
		const script = types.indexOf('AstroScript');
		assert.ok(script > 0);
		assert.deepEqual(types.slice(script, script + 3), [
			'AstroScript',
			'Program',
			'VariableDeclaration',
		]);
	});

	it('visits JSX inside expressions with its JavaScript parent', () => {
		const all = visits('{ok && <a />}{ok ? <b /> : null}{list.map((i) => <c />)}');
		const parents = all.filter((v) => is.element(v.node)).map((v) => `${v.parent?.type}.${v.key}`);
		assert.deepEqual(parents, [
			'LogicalExpression.right',
			'ConditionalExpression.consequent',
			'ArrowFunctionExpression.body',
		]);
	});

	it('skips the children of a node when the callback returns false', () => {
		const { ast } = parse('---\nconst a = 1;\n---\n<p>{a}</p><script>let b;</script>');
		const types: string[] = [];
		walk(ast, (node) => {
			types.push(node.type);
			if (is.frontmatter(node) || is.script(node)) return false;
		});
		assert.ok(types.includes('AstroFrontmatter'));
		assert.ok(types.includes('AstroScript'));
		assert.ok(types.includes('JSXExpressionContainer'));
		assert.ok(!types.includes('Program'));
		assert.ok(!types.includes('VariableDeclaration'));
	});

	it('does not visit JavaScript comments', () => {
		const { ast } = parse('---\n// line\n---\n{/* block */}');
		assert.equal(ast.comments.length, 2);
		walk(ast, (node) => {
			assert.notEqual(node.type, 'Line');
			assert.notEqual(node.type, 'Block');
		});
	});

	it('ignores parent pointers added to nodes', () => {
		const { ast } = parse('<div><p>hi</p></div>');
		walk(ast, (node, parent) => {
			(node as { parent?: Node }).parent = parent;
		});
		let count = 0;
		walk(ast, () => {
			count++;
		});
		assert.equal(count, visits('<div><p>hi</p></div>').length);
	});

	it('finishes before returning and does not await callbacks', () => {
		const { ast } = parse('<div><p>hi</p></div>');
		let count = 0;
		walk(ast, async () => {
			await Promise.resolve();
			count++;
		});
		assert.equal(count, 0);
		let syncCount = 0;
		walk(ast, () => {
			syncCount++;
		});
		assert.equal(syncCount, visits('<div><p>hi</p></div>').length);
	});

	it('walks trees deeper than the call stack allows recursion', () => {
		const terms = 20_000;
		const { ast } = parse(`{${Array(terms).fill('a').join(' + ')}}`);
		let identifiers = 0;
		walk(ast, (node) => {
			if (node.type === 'Identifier') identifiers++;
		});
		assert.equal(identifiers, terms);
	});
});

describe('walkAsync', () => {
	it('awaits each callback in walk order', async () => {
		const source = '---\nconst a = 1;\n---\n<div>{a && <b />}</div>';
		const expected = visits(source).map((v) => v.node.type);
		const order: string[] = [];
		await walkAsync(parse(source).ast, async (node) => {
			await new Promise((resolve) => setTimeout(resolve, 0));
			order.push(node.type);
		});
		assert.deepEqual(order, expected);
	});

	it('skips the children of a node when the callback resolves to false', async () => {
		const types: string[] = [];
		await walkAsync(parse('---\nconst a = 1;\n---\n<p />').ast, async (node) => {
			types.push(node.type);
			return !is.frontmatter(node);
		});
		assert.ok(!types.includes('Program'));
		assert.ok(types.includes('JSXElement'));
	});
});
