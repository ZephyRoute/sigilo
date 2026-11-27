// Browser polyfills, loaded before anything else (see main.tsx).
// `@stellar/stellar-sdk` expects Node's `Buffer` global, which browsers do not provide.
import { Buffer } from "buffer";

const globalScope = globalThis as typeof globalThis & { Buffer?: typeof Buffer };

if (typeof globalScope.Buffer === "undefined") {
  globalScope.Buffer = Buffer;
}
