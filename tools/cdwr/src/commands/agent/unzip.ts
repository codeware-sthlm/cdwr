import { inflateRawSync } from 'node:zlib';

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_CENTRAL = 0x06054b50;
/** The end record is 22 bytes plus a comment of at most 65535 */
const END_MIN = 22;
const END_SEARCH = END_MIN + 0xffff;
const ZIP64 = 0xffffffff;

/**
 * One file of a zip archive, read from its bytes, or null when the archive has
 * no such file. Sizes and offset come from the central directory, since a local
 * header written with a data descriptor carries zeros. Handles stored (0) and
 * deflated (8) files; a zip64 archive, another method or damaged bytes throw.
 */
export function readZipEntry(zip: Buffer, name: string): Buffer | null {
  let end = -1;
  for (
    let at = zip.length - END_MIN;
    at >= Math.max(0, zip.length - END_SEARCH);
    at--
  ) {
    if (zip.readUInt32LE(at) === END_OF_CENTRAL) {
      end = at;
      break;
    }
  }
  if (end < 0) throw new Error('not a zip archive');
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(at) !== CENTRAL_HEADER) {
      throw new Error('damaged zip central directory');
    }
    const method = zip.readUInt16LE(at + 10);
    const compressed = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const offset = zip.readUInt32LE(at + 42);
    const entry = zip.toString('utf8', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extraLength + commentLength;
    if (entry !== name) continue;

    if (compressed === ZIP64 || offset === ZIP64) {
      throw new Error('zip64 archives are not supported');
    }
    if (zip.readUInt32LE(offset) !== LOCAL_HEADER) {
      throw new Error('damaged zip local header');
    }
    // Its own lengths: the extra field may differ from the central one
    const start =
      offset +
      30 +
      zip.readUInt16LE(offset + 26) +
      zip.readUInt16LE(offset + 28);
    const data = zip.subarray(start, start + compressed);
    if (data.length !== compressed) throw new Error('zip is cut short');
    if (method === 0) return Buffer.from(data);
    if (method === 8) return inflateRawSync(data);
    throw new Error(`zip compression method ${method} is not supported`);
  }
  return null;
}
