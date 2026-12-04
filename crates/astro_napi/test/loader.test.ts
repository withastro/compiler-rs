import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const indexPath = fileURLToPath(new URL('../index.js', import.meta.url));
const nativeStubPath = fileURLToPath(new URL('./stubs/native-stub.cjs', import.meta.url));

/**
 * Imports a copy of the generated loader from an empty temporary directory, so the only bindings
 * it can find are stubs: the native stub through `NAPI_RS_NATIVE_LIBRARY_PATH`, and an
 * `astro.wasi.cjs` stub when `wasi` is set. Reports which binding loaded (or the load error) and
 * whether the native stub was required at all.
 */
function load(forceWasi: string | undefined, { wasi }: { wasi: boolean }) {
	const dir = mkdtempSync(join(tmpdir(), 'astro-napi-loader-'));
	try {
		const loaderPath = join(dir, 'index.mjs');
		copyFileSync(indexPath, loaderPath);
		if (wasi) {
			writeFileSync(
				join(dir, 'astro.wasi.cjs'),
				"module.exports = { compileAstroSync: () => 'wasi' };",
			);
			// The generated loader also checks that a matching wasm artifact exists
			// next to `astro.wasi.cjs` before treating it as a usable WASI binding.
			writeFileSync(join(dir, 'astro.wasm32-wasi.wasm'), '');
		}
		const script = `
			let result;
			try {
				const binding = await import(${JSON.stringify(pathToFileURL(loaderPath).href)});
				result = { loaded: binding.compileAstroSync() };
			} catch (error) {
				result = { error: error.message };
			}
			result.nativeRequired = globalThis.nativeStubRequired === true;
			process.stdout.write(JSON.stringify(result));
		`;
		const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
			env: {
				...process.env,
				NAPI_RS_NATIVE_LIBRARY_PATH: nativeStubPath,
				NAPI_RS_FORCE_WASI: forceWasi,
			},
			encoding: 'utf8',
		});
		assert.strictEqual(child.status, 0, child.stderr);
		return JSON.parse(child.stdout);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

describe('NAPI_RS_FORCE_WASI loader behavior', () => {
	for (const value of [undefined, '0', '1', 'false']) {
		it(`${value === undefined ? 'unset' : `'${value}'`} prefers the native addon over WASI`, () => {
			assert.deepStrictEqual(load(value, { wasi: true }), {
				loaded: 'native',
				nativeRequired: true,
			});
		});
	}

	it("'true' loads WASI without requiring the native addon", () => {
		assert.deepStrictEqual(load('true', { wasi: true }), {
			loaded: 'wasi',
			nativeRequired: false,
		});
	});

	it("'true' falls back to the native addon when no WASI binding is found", () => {
		assert.deepStrictEqual(load('true', { wasi: false }), {
			loaded: 'native',
			nativeRequired: true,
		});
	});

	it("'error' loads WASI without requiring the native addon", () => {
		assert.deepStrictEqual(load('error', { wasi: true }), {
			loaded: 'wasi',
			nativeRequired: false,
		});
	});

	it("'error' throws without requiring the native addon when no WASI binding is found", () => {
		assert.deepStrictEqual(load('error', { wasi: false }), {
			error: 'WASI binding not found and NAPI_RS_FORCE_WASI is set to error',
			nativeRequired: false,
		});
	});
});
