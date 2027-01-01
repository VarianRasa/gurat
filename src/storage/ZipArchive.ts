/**
 * Zero-dependency ZIP archive reader and writer for cross-software asset exchange
 * (Procreate .brush/.brushset/.swatches, Krita .bundle, OpenRaster .ora).
 *
 * Security & determinism:
 * - Rejects path traversal (../, absolute paths, drive prefixes).
 * - Enforces per-entry and total uncompressed size limits against zip bombs.
 * - Writer produces deterministic stored (method 0) ZIP archives with valid CRC-32,
 *   compatible with Procreate, Krita, GIMP, macOS, Windows, and browsers.
 */

export interface ZipWriteEntry {
  name: string;
  data: Uint8Array | string;
}

export interface ZipReadEntry {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

export interface ZipReadOptions {
  maxEntryBytes?: number;
  maxTotalBytes?: number;
  maxEntries?: number;
}

export const DEFAULT_MAX_ZIP_ENTRY_BYTES = 12 * 1024 * 1024;
export const DEFAULT_MAX_ZIP_TOTAL_BYTES = 64 * 1024 * 1024;
export const DEFAULT_MAX_ZIP_ENTRIES = 512;

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let bit = 0; bit < 8; bit++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function isSafeZipEntryPath(path: string): boolean {
  if (path.length === 0 || path.length > 512) return false;
  if (path.startsWith('/') || path.startsWith('\\')) return false;
  if (/^[a-zA-Z]:/.test(path)) return false;
  if (path.includes('\0')) return false;
  const parts = path.replace(/\\/g, '/').split('/');
  return parts.every((part) => part !== '..');
}

export function hasZipSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05) &&
    (bytes[3] === 0x04 || bytes[3] === 0x06)
  );
}

/**
 * Creates a standard uncompressed (store, method 0) ZIP archive.
 * First entry is stored cleanly at offset 0 (required by OpenRaster `mimetype` & Krita `.bundle`).
 */
export function createZipArchive(entries: ZipWriteEntry[]): Uint8Array {
  const prepared = entries.map((entry) => {
    const cleanName = entry.name.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!isSafeZipEntryPath(cleanName)) {
      throw new Error(`Unsafe ZIP entry path: "${entry.name}"`);
    }
    const nameBytes = utf8Encoder.encode(cleanName);
    const dataBytes =
      typeof entry.data === 'string' ? utf8Encoder.encode(entry.data) : entry.data;
    const checksum = crc32(dataBytes);
    return { nameBytes, dataBytes, checksum };
  });

  let localTotal = 0;
  let cdTotal = 0;
  for (const item of prepared) {
    localTotal += 30 + item.nameBytes.length + item.dataBytes.length;
    cdTotal += 46 + item.nameBytes.length;
  }

  const totalSize = localTotal + cdTotal + 22;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);
  const offsets: number[] = [];

  let pos = 0;
  for (const item of prepared) {
    offsets.push(pos);
    // Local file header signature
    view.setUint32(pos, 0x04034b50, true);
    view.setUint16(pos + 4, 20, true); // version needed: 2.0
    view.setUint16(pos + 6, 0x0800, true); // UTF-8 filename flag
    view.setUint16(pos + 8, 0, true); // method 0: store
    view.setUint16(pos + 10, 0, true); // mod time
    view.setUint16(pos + 12, 0x5421, true); // deterministic mod date
    view.setUint32(pos + 14, item.checksum, true);
    view.setUint32(pos + 18, item.dataBytes.length, true);
    view.setUint32(pos + 22, item.dataBytes.length, true);
    view.setUint16(pos + 26, item.nameBytes.length, true);
    view.setUint16(pos + 28, 0, true); // extra len
    out.set(item.nameBytes, pos + 30);
    pos += 30 + item.nameBytes.length;
    out.set(item.dataBytes, pos);
    pos += item.dataBytes.length;
  }

  const cdOffset = pos;
  for (let i = 0; i < prepared.length; i++) {
    const item = prepared[i];
    view.setUint32(pos, 0x02014b50, true); // central dir signature
    view.setUint16(pos + 4, 20, true); // version made by
    view.setUint16(pos + 6, 20, true); // version needed
    view.setUint16(pos + 8, 0x0800, true); // UTF-8 flag
    view.setUint16(pos + 10, 0, true); // store
    view.setUint16(pos + 12, 0, true); // mod time
    view.setUint16(pos + 14, 0x5421, true); // mod date
    view.setUint32(pos + 16, item.checksum, true);
    view.setUint32(pos + 20, item.dataBytes.length, true);
    view.setUint32(pos + 24, item.dataBytes.length, true);
    view.setUint16(pos + 28, item.nameBytes.length, true);
    view.setUint16(pos + 30, 0, true); // extra len
    view.setUint16(pos + 32, 0, true); // comment len
    view.setUint16(pos + 34, 0, true); // disk start
    view.setUint16(pos + 36, 0, true); // internal attrs
    view.setUint32(pos + 38, 0, true); // external attrs
    view.setUint32(pos + 42, offsets[i], true);
    out.set(item.nameBytes, pos + 46);
    pos += 46 + item.nameBytes.length;
  }

  // End of central directory record
  view.setUint32(pos, 0x06054b50, true);
  view.setUint16(pos + 4, 0, true); // disk num
  view.setUint16(pos + 6, 0, true); // cd disk
  view.setUint16(pos + 8, prepared.length, true);
  view.setUint16(pos + 10, prepared.length, true);
  view.setUint32(pos + 12, cdTotal, true);
  view.setUint32(pos + 16, cdOffset, true);
  view.setUint16(pos + 20, 0, true); // comment len

  return out;
}

export function listZipEntries(
  bytes: Uint8Array,
  options?: ZipReadOptions,
): { ok: true; entries: ZipReadEntry[] } | { ok: false; error: string } {
  const maxEntryBytes = options?.maxEntryBytes ?? DEFAULT_MAX_ZIP_ENTRY_BYTES;
  const maxTotalBytes = options?.maxTotalBytes ?? DEFAULT_MAX_ZIP_TOTAL_BYTES;
  const maxEntries = options?.maxEntries ?? DEFAULT_MAX_ZIP_ENTRIES;

  if (bytes.length < 22) {
    return { ok: false, error: 'Invalid or truncated ZIP archive.' };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minPos = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    return { ok: false, error: 'Invalid ZIP archive: central directory footer not found.' };
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (totalEntries > maxEntries) {
    return {
      ok: false,
      error: `ZIP archive contains too many entries (${totalEntries}; limit ${maxEntries}).`,
    };
  }
  if (cdOffset + cdSize > bytes.length) {
    return { ok: false, error: 'Invalid ZIP archive: central directory out of bounds.' };
  }

  const entries: ZipReadEntry[] = [];
  let pos = cdOffset;
  const cdEnd = cdOffset + cdSize;
  let declaredTotal = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > cdEnd || view.getUint32(pos, true) !== 0x02014b50) {
      return { ok: false, error: 'Invalid ZIP archive: malformed central directory entry.' };
    }
    const compressionMethod = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);

    if (pos + 46 + nameLen + extraLen + commentLen > cdEnd) {
      return { ok: false, error: 'Invalid ZIP archive: truncated entry metadata.' };
    }
    const name = utf8Decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    if (!isSafeZipEntryPath(name)) {
      return { ok: false, error: `Unsafe path detected inside archive: "${name}".` };
    }
    if (uncompressedSize > maxEntryBytes) {
      return {
        ok: false,
        error: `Archive entry "${name}" exceeds size limit (${Math.round(maxEntryBytes / (1024 * 1024))} MB).`,
      };
    }
    declaredTotal += uncompressedSize;
    if (declaredTotal > maxTotalBytes) {
      return { ok: false, error: 'Archive exceeds total extracted size limit.' };
    }
    entries.push({
      name: name.replace(/\\/g, '/'),
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
  }

  return { ok: true, entries };
}

function toArrayBufferCopy(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  return copy;
}

async function inflateRawBytes(
  compressed: Uint8Array,
  maxBytes: number,
): Promise<Uint8Array | null> {
  if (typeof DecompressionStream !== 'function') {
    return null;
  }
  try {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    const writePromise = writer.write(toArrayBufferCopy(compressed)).then(() => writer.close());
    const reader = ds.readable.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    await writePromise;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  } catch {
    return null;
  }
}

export async function extractZipEntry(
  bytes: Uint8Array,
  entry: ZipReadEntry,
  maxEntryBytes = DEFAULT_MAX_ZIP_ENTRY_BYTES,
): Promise<Uint8Array | null> {
  if (entry.localHeaderOffset + 30 > bytes.length) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(entry.localHeaderOffset, true) !== 0x04034b50) return null;
  const nameLen = view.getUint16(entry.localHeaderOffset + 26, true);
  const extraLen = view.getUint16(entry.localHeaderOffset + 28, true);
  const dataStart = entry.localHeaderOffset + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > bytes.length) return null;
  const payload = bytes.subarray(dataStart, dataEnd);

  if (entry.compressionMethod === 0) {
    if (payload.byteLength > maxEntryBytes) return null;
    return payload.slice();
  }
  if (entry.compressionMethod === 8) {
    return await inflateRawBytes(payload, maxEntryBytes);
  }
  return null;
}
