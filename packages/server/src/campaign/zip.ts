// A small zip reader and writer, so a campaign is one ordinary file that any
// archive tool opens, without adding a dependency.

import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";

const NOTHING_TO_GAIN = /\.(webp|jpe?g|png|mp3|ogg)$/i;

export function writeZip(files: { name: string; data: Buffer }[]): Buffer {
  const parts: Buffer[] = [], central: Buffer[] = [];
  let at = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8"), crc = crc32(f.data) >>> 0;
    const small = NOTHING_TO_GAIN.test(f.name) ? f.data : deflateRawSync(f.data, { level: 9 });
    const deflate = small.length < f.data.length, body = deflate ? small : f.data;
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(deflate ? 8 : 0, 8);
    head.writeUInt16LE(0x21, 12); // a fixed date, so the same campaign always packs to the same bytes
    head.writeUInt32LE(crc, 14); head.writeUInt32LE(body.length, 18); head.writeUInt32LE(f.data.length, 22); head.writeUInt16LE(name.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(0x0800, 8); dir.writeUInt16LE(deflate ? 8 : 0, 10);
    dir.writeUInt16LE(0x21, 14); dir.writeUInt32LE(crc, 16); dir.writeUInt32LE(body.length, 20); dir.writeUInt32LE(f.data.length, 24); dir.writeUInt16LE(name.length, 28); dir.writeUInt32LE(at, 42);
    parts.push(head, name, body);
    central.push(dir, name);
    at += head.length + name.length + body.length;
  }
  const tail = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(tail.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, tail, end]);
}

/** Reads the entries whose names pass `want`. Nothing is written to disk, and
 *  sizes are limited, so a hostile file can't do much. */
export function readZip(zip: Buffer, want: (name: string) => boolean, maxEach = 64 << 20, maxAll = 512 << 20): Map<string, Buffer> {
  const bad = (why: string): never => { throw new Error(`That isn't a readable campaign package (${why})`); };
  let end = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65536); i--) if (zip.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) bad("no zip directory");
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16), total = 0;
  if (count > 5000) bad("too many files");
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    if (at + 46 > zip.length || zip.readUInt32LE(at) !== 0x02014b50) bad("damaged directory");
    const flags = zip.readUInt16LE(at + 8), method = zip.readUInt16LE(at + 10), crc = zip.readUInt32LE(at + 16), packed = zip.readUInt32LE(at + 20), size = zip.readUInt32LE(at + 24);
    const n = zip.readUInt16LE(at + 28), extra = zip.readUInt16LE(at + 30), comment = zip.readUInt16LE(at + 32), local = zip.readUInt32LE(at + 42);
    const name = zip.toString("utf8", at + 46, at + 46 + n);
    at += 46 + n + extra + comment;
    if (!want(name)) continue;
    if (flags & 1) bad("it is encrypted");
    total += size;
    if (size > maxEach || total > maxAll) bad("it unpacks to far too much");
    if (local + 30 > zip.length || zip.readUInt32LE(local) !== 0x04034b50) bad("damaged entry");
    const from = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const body = zip.subarray(from, from + packed);
    let data: Buffer;
    if (method === 0) data = Buffer.from(body);
    else if (method === 8) data = inflateRawSync(body, { maxOutputLength: Math.max(1, size) });
    else return bad("unknown compression");
    if (data.length !== size || crc32(data) >>> 0 !== crc) bad(`${name} is damaged`);
    out.set(name, data);
  }
  return out;
}
