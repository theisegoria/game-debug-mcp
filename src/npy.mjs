import { DEFAULT_LIMITS } from "./constants.mjs";
import { fail } from "./errors.mjs";

const MAGIC = Buffer.from([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59]);

function parseHeader(header) {
  const descriptor = header.match(/["']descr["']\s*:\s*["']([^"']+)["']/)?.[1];
  const fortran = header.match(/["']fortran_order["']\s*:\s*(True|False)/)?.[1];
  const shapeText = header.match(/["']shape["']\s*:\s*\(([^)]*)\)/)?.[1];
  if (!descriptor || !fortran || shapeText === undefined) {
    fail("invalid_npy", "NPY header is missing descr, fortran_order, or shape");
  }
  const shape = shapeText
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map(Number);
  if (!shape.length || shape.some((value) => !Number.isSafeInteger(value) || value <= 0)) {
    fail("invalid_npy", "NPY shape must contain positive integer dimensions");
  }
  if (fortran === "True") fail("unsupported_npy", "Fortran-order NPY arrays are not supported");
  const match = descriptor.match(/^([<>=|])([fiu])([1248])$/);
  if (!match) fail("unsupported_npy", `Unsupported NPY dtype: ${descriptor}`);
  const kind = match[2];
  const size = Number(match[3]);
  if ((kind === "f" && ![2, 4, 8].includes(size)) || (["i", "u"].includes(kind) && ![1, 2, 4, 8].includes(size))) {
    fail("unsupported_npy", `Unsupported NPY dtype: ${descriptor}`);
  }
  return { descriptor, endian: match[1], kind, size, shape };
}

function readNumber(view, offset, meta) {
  const little = meta.endian !== ">";
  if (meta.kind === "f" && meta.size === 2) {
    const bits = view.getUint16(offset, little);
    const sign = bits & 0x8000 ? -1 : 1;
    const exponent = (bits >>> 10) & 0x1f;
    const fraction = bits & 0x03ff;
    if (exponent === 0) return sign * 2 ** -14 * (fraction / 1024);
    if (exponent === 0x1f) return fraction ? NaN : sign * Infinity;
    return sign * 2 ** (exponent - 15) * (1 + fraction / 1024);
  }
  if (meta.kind === "f" && meta.size === 4) return view.getFloat32(offset, little);
  if (meta.kind === "f" && meta.size === 8) return view.getFloat64(offset, little);
  if (meta.kind === "u" && meta.size === 1) return view.getUint8(offset);
  if (meta.kind === "u" && meta.size === 2) return view.getUint16(offset, little);
  if (meta.kind === "u" && meta.size === 4) return view.getUint32(offset, little);
  if (meta.kind === "i" && meta.size === 1) return view.getInt8(offset);
  if (meta.kind === "i" && meta.size === 2) return view.getInt16(offset, little);
  if (meta.kind === "i" && meta.size === 4) return view.getInt32(offset, little);
  if (meta.size === 8 && meta.kind === "u") {
    const value = view.getBigUint64(offset, little);
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) fail("unsafe_integer", "NPY integer exceeds JavaScript safe range");
    return Number(value);
  }
  if (meta.size === 8 && meta.kind === "i") {
    const value = view.getBigInt64(offset, little);
    if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
      fail("unsafe_integer", "NPY integer exceeds JavaScript safe range");
    }
    return Number(value);
  }
  fail("unsupported_npy", `Unsupported NPY dtype: ${meta.descriptor}`);
}

export function decodeNpy(bytes, limits = DEFAULT_LIMITS) {
  if (!Buffer.isBuffer(bytes)) bytes = Buffer.from(bytes);
  const maxElements = Math.min(DEFAULT_LIMITS.maxElements, limits?.maxElements ?? DEFAULT_LIMITS.maxElements);
  const maxDecodedBytes = Math.min(
    DEFAULT_LIMITS.maxDecodedBytes,
    limits?.maxDecodedBytes ?? DEFAULT_LIMITS.maxDecodedBytes,
  );
  if (bytes.length < 10 || !bytes.subarray(0, 6).equals(MAGIC)) fail("invalid_npy", "File is not an NPY array");
  const major = bytes[6];
  if (major !== 1 && bytes.length < 12) fail("invalid_npy", "NPY v2/v3 header is truncated");
  const headerLength = major === 1 ? bytes.readUInt16LE(8) : bytes.readUInt32LE(8);
  const prefixLength = major === 1 ? 10 : 12;
  if (![1, 2, 3].includes(major) || prefixLength + headerLength > bytes.length) {
    fail("invalid_npy", `Unsupported or truncated NPY version: ${major}.${bytes[7]}`);
  }
  const encoding = major === 3 ? "utf8" : "latin1";
  const meta = parseHeader(bytes.subarray(prefixLength, prefixLength + headerLength).toString(encoding));
  const elements = meta.shape.reduce((total, value) => total * value, 1);
  if (!Number.isSafeInteger(elements) || elements > maxElements) {
    fail("array_too_large", "NPY array exceeds the configured element limit", {
      elements,
      maxElements,
    });
  }
  const dataOffset = prefixLength + headerLength;
  const expectedBytes = elements * meta.size;
  if (dataOffset + expectedBytes !== bytes.length) {
    fail("invalid_npy", "NPY payload byte count does not match its shape and dtype", {
      expectedBytes,
      actualBytes: bytes.length - dataOffset,
    });
  }
  const constructor =
    meta.kind === "f" && meta.size === 2
      ? Float32Array
      : meta.kind === "f" && meta.size === 4
        ? Float32Array
        : meta.kind === "f" && meta.size === 8
          ? Float64Array
          : meta.kind === "u" && meta.size === 1
            ? Uint8Array
            : meta.kind === "u" && meta.size === 2
              ? Uint16Array
              : meta.kind === "u" && meta.size === 4
                ? Uint32Array
                : meta.kind === "i" && meta.size === 1
                  ? Int8Array
                  : meta.kind === "i" && meta.size === 2
                    ? Int16Array
                    : meta.kind === "i" && meta.size === 4
                      ? Int32Array
                      : Float64Array;
  const decodedBytes = elements * constructor.BYTES_PER_ELEMENT;
  if (!Number.isSafeInteger(decodedBytes) || decodedBytes > maxDecodedBytes) {
    fail("decoded_array_too_large", "NPY exceeds the configured decoded-byte limit", {
      decodedBytes,
      maxDecodedBytes,
    });
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset + dataOffset, expectedBytes);
  const data = new constructor(elements);
  for (let index = 0; index < elements; index += 1) data[index] = readNumber(view, index * meta.size, meta);
  const [height, width, channels] =
    meta.shape.length === 1
      ? [1, meta.shape[0], 1]
      : meta.shape.length === 2
        ? [meta.shape[0], meta.shape[1], 1]
        : meta.shape.length === 3
          ? meta.shape
          : [0, 0, 0];
  if (!height || !width || !channels || channels > 32) {
    fail("unsupported_npy_shape", "NPY evidence must have shape [N], [H,W], or [H,W,C] with C <= 32", {
      shape: meta.shape,
    });
  }
  const maxValue =
    meta.kind === "u" ? 2 ** (meta.size * 8) - 1 : meta.kind === "i" ? 2 ** (meta.size * 8 - 1) - 1 : 1;
  return {
    format: "npy",
    width,
    height,
    channels,
    data,
    dtype: meta.descriptor,
    maxValue,
    shape: meta.shape,
  };
}

export function encodeNpy(shape, values, descriptor = "<f4") {
  if (!Array.isArray(shape) || !shape.length || shape.some((value) => !Number.isInteger(value) || value <= 0)) {
    fail("invalid_npy_shape", "NPY shape must contain positive integers");
  }
  const count = shape.reduce((total, value) => total * value, 1);
  if (values.length !== count) fail("invalid_npy_data", "NPY value count does not match shape");
  if (!["<f4", "<u4", "|u1"].includes(descriptor)) fail("unsupported_npy", "Encoder supports <f4, <u4, and |u1");
  const size = Number(descriptor.at(-1));
  const shapeLiteral = `(${shape.join(", ")}${shape.length === 1 ? "," : ""})`;
  const baseHeader = `{'descr': '${descriptor}', 'fortran_order': False, 'shape': ${shapeLiteral}, }`;
  const prefixLength = 10;
  const padding = (16 - ((prefixLength + Buffer.byteLength(baseHeader) + 1) % 16)) % 16;
  const header = Buffer.from(`${baseHeader}${" ".repeat(padding)}\n`, "latin1");
  const prefix = Buffer.alloc(prefixLength);
  MAGIC.copy(prefix, 0);
  prefix[6] = 1;
  prefix[7] = 0;
  prefix.writeUInt16LE(header.length, 8);
  const payload = Buffer.allocUnsafe(count * size);
  for (let index = 0; index < count; index += 1) {
    if (descriptor === "<f4") payload.writeFloatLE(values[index], index * 4);
    else if (descriptor === "<u4") payload.writeUInt32LE(values[index], index * 4);
    else payload.writeUInt8(values[index], index);
  }
  return Buffer.concat([prefix, header, payload]);
}
