/** CSV files in a ZIP, so a firm's data opens in Excel. Small on purpose: no streaming, no folders, no ZIP64 (4 GB at most). */
import { deflateRawSync } from "node:zlib";

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of data) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Quoted where needed. Text that a spreadsheet would run as a formula gets an apostrophe in front; phone numbers are left alone. */
export function csvCell(value: string): string {
  const v = /^[=+\-@\t\r]/.test(value) && !/^[+-]?[\d\s().,-]*$/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** The mark at the start tells Excel that the file is UTF-8. */
export const toCsv = (rows: string[][]): string => "\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

export function zip(files: { name: string; content: string }[], at = new Date()): Buffer {
  const time = (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1);
  const date = ((at.getUTCFullYear() - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate();
  const parts: Buffer[] = [], directory: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8"), raw = Buffer.from(f.content, "utf8"), packed = deflateRawSync(raw);
    // Shared by the local header and the directory: version, flags (UTF-8 names), deflate, time, date, checksum, sizes, name length.
    const common = Buffer.alloc(26);
    [20, 0x0800, 8, time, date].forEach((v, i) => common.writeUInt16LE(v, i * 2));
    [crc32(raw), packed.length, raw.length].forEach((v, i) => common.writeUInt32LE(v, 10 + i * 4));
    common.writeUInt16LE(name.length, 22);
    parts.push(Buffer.from("PK\x03\x04", "latin1"), common, name, packed);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    directory.push(Buffer.from("PK\x01\x02", "latin1"), Buffer.from([20, 0]), common, tail, name);
    offset += 30 + name.length + packed.length;
  }
  const dir = Buffer.concat(directory), end = Buffer.alloc(18);
  end.writeUInt16LE(files.length, 4);
  end.writeUInt16LE(files.length, 6);
  end.writeUInt32LE(dir.length, 8);
  end.writeUInt32LE(offset, 12);
  return Buffer.concat([...parts, dir, Buffer.from("PK\x05\x06", "latin1"), end]);
}
