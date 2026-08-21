import assert from "node:assert/strict";
import test from "node:test";

import { decodeNpy, encodeNpy } from "../src/npy.mjs";
import { decodePng, encodeRgbaPng } from "../src/png.mjs";
import { analyzeTensor } from "../src/analyze.mjs";

test("PNG round-trips RGBA bytes and validates CRC", () => {
  const rgba = Buffer.from([255, 0, 0, 255, 0, 128, 255, 64]);
  const encoded = encodeRgbaPng(2, 1, rgba);
  const decoded = decodePng(encoded);
  assert.deepEqual({ width: decoded.width, height: decoded.height, channels: decoded.channels }, { width: 2, height: 1, channels: 4 });
  assert.deepEqual([...decoded.data], [...rgba]);
  const corrupted = Buffer.from(encoded);
  corrupted[29] ^= 1;
  assert.throws(() => decodePng(corrupted), /CRC mismatch/);
});

test("NPY round-trips float and categorical arrays", () => {
  const floats = decodeNpy(encodeNpy([2, 2], [0, 0.25, 0.5, 1], "<f4"));
  assert.equal(floats.data.constructor, Float32Array);
  assert.deepEqual(floats.shape, [2, 2]);
  assert.deepEqual([...floats.data], [0, 0.25, 0.5, 1]);
  const ids = decodeNpy(encodeNpy([1, 3], [0, 17, 4_000_000_000], "<u4"));
  assert.deepEqual([...ids.data], [0, 17, 4_000_000_000]);
});

test("NPY rejects unsupported scalar widths before allocating output", () => {
  const encoded = encodeNpy([1], [1], "<f4");
  const descriptor = encoded.indexOf("<f4");
  encoded.write("<f1", descriptor, "ascii");
  assert.throws(() => decodeNpy(encoded), /Unsupported NPY dtype/);
});

test("decoded-byte ceilings apply independently of element count", () => {
  const encoded = encodeNpy([2, 2], [0, 0.25, 0.5, 1], "<f4");
  assert.throws(
    () => decodeNpy(encoded, { maxElements: 64, maxDecodedBytes: 8 }),
    /configured decoded-byte limit/,
  );
  assert.deepEqual([...decodeNpy(encoded, { maxElements: 64 }).data], [0, 0.25, 0.5, 1]);
});

test("NPY rejects unsupported dimensions", () => {
  const encoded = encodeNpy([1, 1, 1, 1], [1], "<f4");
  assert.throws(() => decodeNpy(encoded), /shape \[N\], \[H,W\], or \[H,W,C\]/);
});

test("normal analysis distinguishes signed and normalized encodings", () => {
  const signed = analyzeTensor({
    semantic: "normal",
    kind: "normal",
    format: "npy",
    dtype: "<f4",
    path: "signed.npy",
    sha256: "a".repeat(64),
    width: 1,
    height: 1,
    channels: 3,
    maxValue: 1,
    encoding: "signed",
    data: Float64Array.from([0, 0, 1]),
  });
  const unorm = analyzeTensor({
    semantic: "normal",
    kind: "normal",
    format: "png",
    dtype: "u8",
    path: "unorm.png",
    sha256: "b".repeat(64),
    width: 1,
    height: 1,
    channels: 3,
    maxValue: 255,
    encoding: "unorm",
    data: Float64Array.from([127.5, 127.5, 255]),
  });
  assert.equal(signed.diagnostics.normal.non_unit_vectors, 0);
  assert.equal(unorm.diagnostics.normal.non_unit_vectors, 0);
});

test("two-channel grayscale color produces finite luminance", () => {
  const result = analyzeTensor({
    semantic: "beauty",
    kind: "color",
    format: "png",
    dtype: "u8",
    path: "gray-alpha.png",
    sha256: "c".repeat(64),
    width: 1,
    height: 1,
    channels: 2,
    maxValue: 255,
    data: Float64Array.from([128, 255]),
  });
  assert.equal(Number.isFinite(result.diagnostics.color.luminance.mean), true);
});
