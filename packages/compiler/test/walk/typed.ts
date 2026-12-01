// Also a type test: CI runs it but does not type-check it. From packages/compiler, after a build:
// npx tsc --noEmit --strict --target ES2022 --module Node16 --moduleResolution Node16 --skipLibCheck test/walk/*.ts
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { parse, type RootNode } from '@astrojs/compiler-rs';
import type { Comment, ComponentNode, JSXElement, JSXText, Node } from '@astrojs/compiler-rs/types';
import { type AsyncVisitor, is, type Visitor, walk } from '@astrojs/compiler-rs/utils';

// Compile-time checks: a type that is not `true` fails the tsc command above.
type Equal<A, B> =
	(<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

it('types the visitors and the parse result', () => {
	const checks: [
		// `walk` takes only synchronous callbacks; `walkAsync` also takes async ones.
		Expect<Equal<Promise<void> extends ReturnType<Visitor> ? true : false, false>>,
		Expect<Equal<Promise<void> extends ReturnType<AsyncVisitor> ? true : false, true>>,
		Expect<Equal<ReturnType<typeof parse>['ast'], RootNode>>,
	] = [true, true, true];
	assert.deepEqual(checks, [true, true, true]);
});

it('narrows nodes with the guards and with `node.type`', () => {
	const { ast } = parse(
		'---\n// note\nconst a: number = 1;\n---\n<div class="x">{a > 0 && <Foo.Bar {...p} />}</div>',
	);
	const seen: string[] = [];
	walk(ast, (node: Node) => {
		if (is.frontmatter(node)) {
			const statements: number = node.program.body.length;
			seen.push(`frontmatter:${statements}`);
			return false;
		}
		if (is.element(node) || is.component(node)) {
			const name = node.openingElement.name;
			seen.push(name.type === 'JSXIdentifier' ? name.name : name.type);
		}
		switch (node.type) {
			case 'LogicalExpression':
				seen.push(node.operator);
				break;
			case 'JSXSpreadAttribute':
				seen.push(node.argument.type);
				break;
		}
	});
	assert.deepEqual(seen, ['frontmatter:1', 'div', '&&', 'JSXMemberExpression', 'Identifier']);
	const comment: Comment | undefined = ast.comments[0];
	assert.equal(comment?.type, 'Line');
});

it('keeps the whole type in the union when a partial guard is false', () => {
	const { ast } = parse('<p> hi </p>\n<Foo /><x-y /><Fragment />');
	const out: string[] = [];
	walk(ast, (node) => {
		// `is.whitespace` matches some `JSXText`, so `node` can still be text after it.
		if (is.whitespace(node)) return;
		if (is.text(node)) {
			const text: JSXText = node;
			out.push(`text:${text.value}`);
		}
		// Each tag guard matches some `JSXElement`, so the next one can still match.
		if (is.element(node)) {
			out.push(`element:${node.openingElement.name.type}`);
		} else if (is.component(node)) {
			const component: ComponentNode = node;
			const element: JSXElement = component;
			out.push(`component:${element.openingElement.name.type}`);
		} else if (is.customElement(node)) {
			out.push(`custom:${node.openingElement.selfClosing}`);
		} else if (is.fragment(node)) {
			out.push(`fragment:${node.type}`);
		} else if (node.type === 'JSXElement') {
			out.push('unreachable');
		}
	});
	assert.deepEqual(out, [
		'element:JSXIdentifier',
		'text: hi ',
		'component:JSXIdentifier',
		'custom:true',
		'fragment:JSXElement',
	]);
});

it('types the root and its frontmatter as always present', () => {
	const { ast } = parse('<p />');
	walk(ast, (node) => {
		if (is.root(node)) {
			const root: RootNode = node;
			assert.equal(root.frontmatter.type, 'AstroFrontmatter');
			assert.deepEqual(root.comments, []);
		}
	});
});
