// What the server's code finds lying about in Node. Has to be there before any of it is loaded.

import { Buffer } from "buffer";

Object.assign(globalThis, {
  Buffer,
  process: { cwd: () => "/", env: {} },
  setImmediate: (f: (...a: unknown[]) => void, ...a: unknown[]) => setTimeout(f, 0, ...a),
});
