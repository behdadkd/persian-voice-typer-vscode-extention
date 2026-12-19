const koffi = require('koffi');

// Koffi's config can only be set before the first library is loaded, so every module gets koffi
// from here. The default 128 KB async stack is too small for transcribe_open and crashes the process.
koffi.config({ ...koffi.config(), async_stack_size: 16 << 20, async_heap_size: 1 << 20 });

module.exports = koffi;
