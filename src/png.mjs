import { deflateSync, inflateSync } from "node:zlib";

import { DEFAULT_LIMITS } from "./constants.mjs";
import { fail } from "./errors.mjs";

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[n] = value >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBytes = Buffer.from(type, "ascii");
  const output = Buffer.allocUnsafe(12 + data.length);
  output.writeUInt32BE(data.length, 0);
  typeBytes.copy(output, 4);
  data.copy(output, 8);
  output.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 8 + data.length);
  return output;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function unfilterRows(inflated, width, height, rowBytes, bytesPerPixel) {
  const expected = height * (rowBytes + 1);
  if (inflated.length !== expected) {
    fail("invalid_png", "Inflated PNG byte count does not match IHDR dimensions", {
      expected,
      actual: inflated.length,
    });
  }
  const output = Buffer.allocUnsafe(height * rowBytes);
  let inputOffset = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = inflated[inputOffset];
    inputOffset += 1;
    const rowOffset = y * rowBytes;
    const priorOffset = rowOffset - rowBytes;
    for (let x = 0; x < rowBytes; x += 1) {
      const raw = inflated[inputOffset + x];
      const left = x >= bytesPerPixel ? output[rowOffset + x - bytesPerPixel] : 0;
      const above = y > 0 ? output[priorOffset + x] : 0;
      const upperLeft = y > 0 && x >= bytesPerPixel ? output[priorOffset + x - bytesPerPixel] : 0;
      let reconstructed;
      if (filter === 0) reconstructed = raw;
      else if (filter === 1) reconstructed = (raw + left) & 0xff;
      else if (filter === 2) reconstructed = (raw + above) & 0xff;
      else if (filter === 3) reconstructed = (raw + Math.floor((left + above) / 2)) & 0xff;
      else if (filter === 4) reconstructed = (raw + paeth(left, above, upperLeft)) & 0xff;
      else fail("invalid_png", `Unsupported PNG row filter: ${filter}`);
      output[rowOffset + x] = reconstructed;
    }
    inputOffset += rowBytes;
  }
  return output;
}

export function decodePng(bytes, limits = DEFAULT_LIMITS) {
  if (!Buffer.isBuffer(bytes)) bytes = Buffer.from(bytes);
  const maxElements = Math.min(DEFAULT_LIMITS.maxElements, limits?.maxElements ?? DEFAULT_LIMITS.maxElements);
  const maxDecodedBytes = Math.min(
    DEFAULT_LIMITS.maxDecodedBytes,
    limits?.maxDecodedBytes ?? DEFAULT_LIMITS.maxDecodedBytes,
  );
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    fail("invalid_png", "File does not begin with the PNG signature");
  }
  let offset = 8;
  let ihdr;
  let palette;
  let transparency;
  const idat = [];
  let sawEnd = false;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const end = offset + 12 + length;
    if (end > bytes.length) fail("invalid_png", "PNG chunk extends beyond the file");
    const typeBytes = bytes.subarray(offset + 4, offset + 8);
    const type = typeBytes.toString("ascii");
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    const expectedCrc = bytes.readUInt32BE(offset + 8 + length);
    const actualCrc = crc32(Buffer.concat([typeBytes, data]));
    if (expectedCrc !== actualCrc) fail("png_crc_mismatch", `PNG ${type} chunk CRC mismatch`);
    if (type === "IHDR") ihdr = Buffer.from(data);
    else if (type === "PLTE") palette = Buffer.from(data);
    else if (type === "tRNS") transparency = Buffer.from(data);
    else if (type === "IDAT") idat.push(Buffer.from(data));
    else if (type === "IEND") {
      sawEnd = true;
      break;
    }
    offset = end;
  }
  if (!ihdr || ihdr.length !== 13 || !idat.length || !sawEnd) {
    fail("invalid_png", "PNG is missing IHDR, IDAT, or IEND");
  }
  const width = ihdr.readUInt32BE(0);
  const height = ihdr.readUInt32BE(4);
  const bitDepth = ihdr[8];
  const colorType = ihdr[9];
  if (!width || !height) fail("invalid_png", "PNG dimensions must be non-zero");
  if (![8, 16].includes(bitDepth) || (colorType === 3 && bitDepth !== 8)) {
    fail("unsupported_png", "Only 8/16-bit non-indexed PNGs and 8-bit indexed PNGs are supported", {
      bitDepth,
      colorType,
    });
  }
  if (ihdr[10] !== 0 || ihdr[11] !== 0 || ihdr[12] !== 0) {
    fail("unsupported_png", "Compressed, filtered, interlaced, or nonstandard PNG variants are unsupported");
  }
  const sourceChannels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!sourceChannels) fail("unsupported_png", `Unsupported PNG color type: ${colorType}`);
  const bytesPerSample = bitDepth / 8;
  const rowBytes = width * sourceChannels * bytesPerSample;
  const elements = width * height * (colorType === 3 ? 4 : sourceChannels);
  if (!Number.isSafeInteger(elements) || elements > maxElements) {
    fail("image_too_large", "PNG exceeds the configured element limit", {
      elements,
      maxElements,
    });
  }
  const decodedBytes = elements * bytesPerSample;
  if (!Number.isSafeInteger(decodedBytes) || decodedBytes > maxDecodedBytes) {
    fail("decoded_image_too_large", "PNG exceeds the configured decoded-byte limit", {
      decodedBytes,
      maxDecodedBytes,
    });
  }
  let inflated;
  try {
    inflated = inflateSync(Buffer.concat(idat), { maxOutputLength: height * (rowBytes + 1) });
  } catch (error) {
    fail("invalid_png", "PNG image data could not be inflated", { cause: error.message });
  }
  const raw = unfilterRows(inflated, width, height, rowBytes, sourceChannels * bytesPerSample);
  if (colorType === 3) {
    if (!palette || palette.length % 3 !== 0) fail("invalid_png", "Indexed PNG is missing a valid palette");
    const data = new Uint8Array(elements);
    for (let index = 0; index < width * height; index += 1) {
      const paletteIndex = raw[index];
      const paletteOffset = paletteIndex * 3;
      if (paletteOffset + 2 >= palette.length) fail("invalid_png", "Indexed PNG references a missing palette entry");
      const target = index * 4;
      data[target] = palette[paletteOffset];
      data[target + 1] = palette[paletteOffset + 1];
      data[target + 2] = palette[paletteOffset + 2];
      data[target + 3] = transparency?.[paletteIndex] ?? 255;
    }
    return { format: "png", width, height, channels: 4, data, dtype: "u8", maxValue: 255 };
  }
  let data;
  if (bitDepth === 8) {
    data = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  } else {
    data = new Uint16Array(elements);
    for (let index = 0; index < elements; index += 1) data[index] = raw.readUInt16BE(index * 2);
  }
  return {
    format: "png",
    width,
    height,
    channels: sourceChannels,
    data,
    dtype: bitDepth === 8 ? "u8" : "u16",
    maxValue: bitDepth === 8 ? 255 : 65535,
  };
}

export function encodeRgbaPng(width, height, rgba) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    fail("invalid_dimensions", "PNG dimensions must be positive integers");
  }
  const bytes = Buffer.from(rgba);
  if (bytes.length !== width * height * 4) {
    fail("invalid_pixel_data", "RGBA byte count does not match PNG dimensions", {
      expected: width * height * 4,
      actual: bytes.length,
    });
  }
  const scanlines = Buffer.allocUnsafe(height * (width * 4 + 1));
  for (let y = 0; y < height; y += 1) {
    const outputOffset = y * (width * 4 + 1);
    scanlines[outputOffset] = 0;
    bytes.copy(scanlines, outputOffset + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(scanlines, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
