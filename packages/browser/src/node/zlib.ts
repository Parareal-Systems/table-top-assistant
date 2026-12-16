// node:zlib, as far as bundles need it.

import { Buffer } from "buffer";
import { deflateSync, inflateSync } from "fflate";

const own = (b: Uint8Array) => Buffer.from(b.buffer as ArrayBuffer, b.byteOffset, b.byteLength);
export const deflateRawSync = (data: Uint8Array, o: { level?: number } = {}): Buffer => own(deflateSync(data, { level: (o.level ?? 6) as 9 }));
/** Never more than `maxOutputLength`: there is no room for it. */
export const inflateRawSync = (data: Uint8Array, o: { maxOutputLength: number }): Buffer => own(inflateSync(data, { out: new Uint8Array(o.maxOutputLength) }));

const TABLE = Int32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; return c; });
export function crc32(data: Uint8Array): number { let c = -1; for (let i = 0; i < data.length; i++) c = TABLE[(c ^ data[i]!) & 255]! ^ (c >>> 8); return ~c >>> 0; }
