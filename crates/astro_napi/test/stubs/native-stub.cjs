'use strict';

// Stands in for the native addon in loader tests. The flag lets a test assert
// that the loader never required the addon: a native binary built for a newer
// CPU crashes the process (SIGILL) as soon as it is loaded. See
// https://github.com/withastro/compiler-rs/issues/220
globalThis.nativeStubRequired = true;

module.exports = {
	compileAstroSync() {
		return 'native';
	},
};
