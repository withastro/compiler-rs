// Stub: utils like serialize are not yet implemented in the Rust compiler.
// This file exists so that `@astrojs/compiler-rs/utils` resolves.

export function serialize(_ast: any, _options?: any): string {
	throw new Error('serialize() is not yet implemented in the Rust compiler');
}

export * from './walk.js';
export type * from './ast.js';
