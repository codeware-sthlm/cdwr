import { deflateRawSync } from 'node:zlib';

import { createZip } from '@codeware/shared/util/pure';

import { readZipEntry } from './unzip';

/** One deflated file the way GitHub writes it: a data descriptor, zero sizes in the local header */
const deflatedZip = (name: string, text: string): Buffer => {
  const data = deflateRawSync(Buffer.from(text));
  const raw = Buffer.from(text);
  const nameBytes = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x0808, 6);
  local.writeUInt16LE(8, 8);
  local.writeUInt16LE(nameBytes.length, 26);
  local.writeUInt16LE(4, 28);
  const extra = Buffer.from([0xaa, 0xbb, 0x00, 0x00]);
  const descriptor = Buffer.alloc(16);
  descriptor.writeUInt32LE(0x08074b50, 0);
  descriptor.writeUInt32LE(data.length, 8);
  descriptor.writeUInt32LE(raw.length, 12);
  const body = Buffer.concat([local, nameBytes, extra, data, descriptor]);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x0808, 8);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(raw.length, 24);
  central.writeUInt16LE(nameBytes.length, 28);
  const directory = Buffer.concat([central, nameBytes]);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(body.length, 16);
  return Buffer.concat([body, directory, end]);
};

describe('readZipEntry', () => {
  it('reads a stored file out of several', () => {
    const zip = Buffer.from(createZip({ 'a.txt': 'one', 'b.json': '[1,2]' }));
    expect(readZipEntry(zip, 'b.json')?.toString()).toBe('[1,2]');
    expect(readZipEntry(zip, 'a.txt')?.toString()).toBe('one');
  });

  it('inflates a deflated file whose local header has zero sizes', () => {
    const text = JSON.stringify([{ action: 'deploy', app: 'x' }]).repeat(20);
    const zip = deflatedZip('fly-projects.json', text);
    expect(readZipEntry(zip, 'fly-projects.json')?.toString()).toBe(text);
  });

  it('gives null for a file that is not in the archive', () => {
    expect(readZipEntry(Buffer.from(createZip({ 'a.txt': 'x' })), 'b')).toBe(
      null
    );
  });

  it('throws on bytes that are no zip', () => {
    expect(() =>
      readZipEntry(Buffer.from('not a zip at all, no'), 'a')
    ).toThrow('not a zip archive');
  });
});
