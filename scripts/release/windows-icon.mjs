import { readFile, writeFile } from 'node:fs/promises';

const sizes = [[16, 'icon_16x16'], [32, 'icon_32x32'], [64, 'icon_32x32@2x'],
  [128, 'icon_128x128'], [256, 'icon_256x256']];
const icoDirectory = Buffer.alloc(6 + sizes.length * 16);
icoDirectory.writeUInt16LE(1, 2);
icoDirectory.writeUInt16LE(sizes.length, 4);
let offset = icoDirectory.length;
const images = [];
for (const [index, [size, name]] of sizes.entries()) {
  const image = await readFile(`assets/brand/Clipkeep-v2.iconset/${name}.png`);
  if (!image.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    || image.readUInt32BE(16) !== size || image.readUInt32BE(20) !== size) {
    throw new Error(`Unexpected icon asset dimensions for ${name}`);
  }
  const record = 6 + index * 16;
  icoDirectory[record] = icoDirectory[record + 1] = size % 256;
  icoDirectory.writeUInt16LE(1, record + 4);
  icoDirectory.writeUInt16LE(32, record + 6);
  icoDirectory.writeUInt32LE(image.length, record + 8);
  icoDirectory.writeUInt32LE(offset, record + 12);
  offset += image.length;
  images.push(image);
}
await writeFile('assets/brand/Clipkeep-v2.ico', Buffer.concat([icoDirectory, ...images]));
