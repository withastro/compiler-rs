import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from '@astrojs/compiler-rs';
import type { Node } from '@astrojs/compiler-rs/types';
import { is, walk } from '@astrojs/compiler-rs/utils';
import type * as TS from 'typescript';

// Runs over every `.astro` fixture in the repository's crates.
const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const ts: typeof TS = createRequire(import.meta.url)('typescript');

const TEMPLATE_TYPES = new Set([
	'AstroRoot',
	'AstroFrontmatter',
	'AstroScript',
	'AstroDoctype',
	'AstroComment',
	'JSXText',
	'JSXElement',
	'JSXFragment',
	'JSXExpressionContainer',
	'JSXSpreadChild',
]);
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

function* astroFiles(dir: string): Generator<string> {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.name === 'node_modules' || entry.name === 'target') continue;
		const path = join(dir, entry.name);
		if (entry.isDirectory()) yield* astroFiles(path);
		else if (entry.name.endsWith('.astro')) yield path;
	}
}

/** Keys declared for each node `type` in `ast.generated.ts`, merged over interfaces sharing a `type`. */
function declaredKeys(): Map<string, Set<string>> {
	const file = join(repoRoot, 'packages/compiler/src/ast.generated.ts');
	const program = ts.createProgram([file], { noEmit: true, skipLibCheck: true, noLib: true });
	const checker = program.getTypeChecker();
	const source = program.getSourceFile(file);
	assert.ok(source);
	const declared = new Map<string, Set<string>>();
	for (const statement of source.statements) {
		if (!ts.isInterfaceDeclaration(statement)) continue;
		const symbol = checker.getSymbolAtLocation(statement.name);
		assert.ok(symbol);
		const type = checker.getDeclaredTypeOfSymbol(symbol);
		const typeProperty = type.getProperty('type');
		if (!typeProperty) continue;
		// `getTypeOfSymbol` resolves alias-typed members such as `type: FunctionType`.
		const typeOfType = checker.getTypeOfSymbol(typeProperty);
		const literals = typeOfType.isUnion() ? typeOfType.types : [typeOfType];
		const keys = type.getProperties().map((property) => property.name);
		for (const literal of literals) {
			if (!literal.isStringLiteral()) continue;
			const set = declared.get(literal.value) ?? new Set();
			for (const key of keys) set.add(key);
			declared.set(literal.value, set);
		}
	}
	return declared;
}

describe('walk over the repository fixtures', () => {
	const files = [...astroFiles(join(repoRoot, 'crates'))];
	const declared = declaredKeys();

	it('finds fixtures and node declarations', () => {
		assert.ok(files.length > 100);
		assert.ok(declared.has('AstroRoot') && declared.has('FunctionDeclaration'));
	});

	for (const [name, check] of Object.entries({
		'visits every node once, as many as the objects with a string `type` in the JSON': checkCounts,
		'splits the template layer between the kind guards': checkKinds,
		'only meets node types and keys declared in ast.generated.ts': checkDeclared,
	})) {
		it(name, () => {
			for (const file of files) check(parse(readFileSync(file, 'utf8')).ast, file);
		});
	}

	function checkCounts(ast: ReturnType<typeof parse>['ast'], file: string) {
		// Uses the same test for a node as the walk, so this checks traversal, not that test.
		let objects = 0;
		JSON.parse(JSON.stringify(ast), (_key, value) => {
			if (value && typeof value === 'object' && typeof value.type === 'string') objects++;
			return value;
		});
		objects -= ast.comments.length;
		const seen = new Set<Node>();
		walk(ast, (node) => {
			assert.ok(!seen.has(node), `${file}: ${node.type} visited twice`);
			seen.add(node);
		});
		assert.equal(seen.size, objects, file);
	}

	function checkKinds(ast: ReturnType<typeof parse>['ast'], file: string) {
		walk(ast, (node) => {
			const kinds = KINDS.filter((kind) => is[kind](node));
			const expected = TEMPLATE_TYPES.has(node.type) ? 1 : 0;
			assert.equal(kinds.length, expected, `${file}: ${node.type} matches [${kinds}]`);
			const tagKinds =
				is.element(node) || is.component(node) || is.customElement(node) || is.fragment(node);
			assert.equal(is.tag(node), tagKinds, `${file}: ${node.type}`);
		});
	}

	function checkDeclared(ast: ReturnType<typeof parse>['ast'], file: string) {
		walk(ast, (node) => {
			const keys = declared.get(node.type);
			assert.ok(keys, `${file}: undeclared node type ${node.type}`);
			for (const key of Object.keys(node)) {
				// `comments` is declared by `RootNode` in `ast.ts`.
				if (node.type === 'AstroRoot' && key === 'comments') continue;
				assert.ok(keys.has(key), `${file}: undeclared key ${node.type}.${key}`);
			}
		});
	}
});
