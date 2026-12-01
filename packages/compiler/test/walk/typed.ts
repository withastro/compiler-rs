// Also a type test: CI runs it but does not type-check it. From packages/compiler, after a build:
// npx tsc --noEmit --strict --target ES2022 --module Node16 --moduleResolution Node16 --skipLibCheck test/walk/*.ts
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { parse } from '@astrojs/compiler-rs';
import { type Comment, is, type Node, walk } from '@astrojs/compiler-rs/utils';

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
