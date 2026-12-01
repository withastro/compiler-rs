/**
 * Copies the AST type declarations generated in the pinned `withastro/oxc` fork
 * (`npm/oxc-types/types.d.ts`) to `src/ast.generated.ts`. Run after every oxc bump:
 *
 *     pnpm --filter @astrojs/compiler-rs run sync:ast-types
 *
 * With `--check`, writes nothing and exits with 1 if `src/ast.generated.ts` is out of date.
 *
 * The fork checkout is located through `cargo metadata`, so it must already be fetched
 * (any `cargo build` does that).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const metadata = JSON.parse(
	execFileSync('cargo', ['metadata', '--format-version', '1'], {
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024,
	}),
);
const oxcAst = metadata.packages.find((pkg) => pkg.name === 'oxc_ast');
if (!oxcAst) throw new Error('`oxc_ast` not found in `cargo metadata` output');

const rev = oxcAst.source?.split('#')[1];
if (!rev) throw new Error(`\`oxc_ast\` is not a git dependency: ${oxcAst.source}`);

// <checkout>/crates/oxc_ast/Cargo.toml -> <checkout>
const checkout = dirname(dirname(dirname(oxcAst.manifest_path)));
const source = readFileSync(join(checkout, 'npm/oxc-types/types.d.ts'), 'utf8');

const header = `// Copied from withastro/oxc@${rev} npm/oxc-types/types.d.ts (MIT). Update with scripts/sync-ast-types.mjs.\n`;
const target = join(dirname(fileURLToPath(import.meta.url)), '../src/ast.generated.ts');
if (process.argv.includes('--check')) {
	let current = '';
	try {
		current = readFileSync(target, 'utf8');
	} catch {}
	if (current !== header + source) {
		console.error(`${target} is out of date with withastro/oxc@${rev}. Run without --check.`);
		process.exit(1);
	}
	console.info(`${target} matches withastro/oxc@${rev}`);
} else {
	writeFileSync(target, header + source);
	console.info(`Wrote ${target} from withastro/oxc@${rev}`);
}
