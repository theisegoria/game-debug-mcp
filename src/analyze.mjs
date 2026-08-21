import { DEFAULT_LIMITS } from "./constants.mjs";

const MAX_SAMPLES = 200_000;

function round(value, digits = 6) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : value;
}

function percentile(sorted, fraction) {
  if (!sorted.length) return null;
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  return sorted[lower] * (upper - position) + sorted[upper] * (position - lower);
}

function channelStats(tensor, channel) {
  let finite = 0;
  let nan = 0;
  let positiveInfinity = 0;
  let negativeInfinity = 0;
  let zero = 0;
  let min = Infinity;
  let max = -Infinity;
  let mean = 0;
  let m2 = 0;
  const totalPixels = tensor.width * tensor.height;
  const stride = Math.max(1, Math.ceil(totalPixels / MAX_SAMPLES));
  const sample = [];
  for (let pixel = 0; pixel < totalPixels; pixel += 1) {
    const value = tensor.data[pixel * tensor.channels + channel];
    if (Number.isNaN(value)) {
      nan += 1;
      continue;
    }
    if (value === Infinity) {
      positiveInfinity += 1;
      continue;
    }
    if (value === -Infinity) {
      negativeInfinity += 1;
      continue;
    }
    finite += 1;
    if (value === 0) zero += 1;
    min = Math.min(min, value);
    max = Math.max(max, value);
    const delta = value - mean;
    mean += delta / finite;
    m2 += delta * (value - mean);
    if (pixel % stride === 0) sample.push(value);
  }
  sample.sort((a, b) => a - b);
  return {
    finite,
    nan,
    positive_infinity: positiveInfinity,
    negative_infinity: negativeInfinity,
    zero,
    zero_fraction: round(totalPixels ? zero / totalPixels : 0),
    min: finite ? round(min) : null,
    max: finite ? round(max) : null,
    mean: finite ? round(mean) : null,
    stddev: finite ? round(Math.sqrt(m2 / finite)) : null,
    percentiles: {
      p01: round(percentile(sample, 0.01)),
      p50: round(percentile(sample, 0.5)),
      p99: round(percentile(sample, 0.99)),
    },
  };
}

function normalized(tensor, value) {
  return tensor.format === "png" && tensor.maxValue > 1 ? value / tensor.maxValue : value;
}

function luminanceAt(tensor, pixel) {
  const offset = pixel * tensor.channels;
  if (tensor.channels < 3) return normalized(tensor, tensor.data[offset]);
  const r = normalized(tensor, tensor.data[offset]);
  const g = normalized(tensor, tensor.data[offset + 1]);
  const b = normalized(tensor, tensor.data[offset + 2]);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function colorDiagnostics(tensor) {
  const count = tensor.width * tensor.height;
  let min = Infinity;
  let max = -Infinity;
  let mean = 0;
  let m2 = 0;
  let black = 0;
  let clipped = 0;
  const histogram = new Uint32Array(64);
  for (let pixel = 0; pixel < count; pixel += 1) {
    const luma = luminanceAt(tensor, pixel);
    min = Math.min(min, luma);
    max = Math.max(max, luma);
    const delta = luma - mean;
    mean += delta / (pixel + 1);
    m2 += delta * (luma - mean);
    if (luma <= 1 / 1024) black += 1;
    if (luma >= 1 - 1 / 1024) clipped += 1;
    histogram[Math.max(0, Math.min(63, Math.floor(luma * 64)))] += 1;
  }
  let entropy = 0;
  for (const bin of histogram) {
    if (bin) {
      const probability = bin / count;
      entropy -= probability * Math.log2(probability);
    }
  }
  let edges = 0;
  let comparisons = 0;
  for (let y = 0; y < tensor.height; y += 1) {
    for (let x = 0; x < tensor.width; x += 1) {
      const here = luminanceAt(tensor, y * tensor.width + x);
      if (x + 1 < tensor.width) {
        edges += Math.abs(here - luminanceAt(tensor, y * tensor.width + x + 1)) > 0.05 ? 1 : 0;
        comparisons += 1;
      }
      if (y + 1 < tensor.height) {
        edges += Math.abs(here - luminanceAt(tensor, (y + 1) * tensor.width + x)) > 0.05 ? 1 : 0;
        comparisons += 1;
      }
    }
  }
  const stddev = Math.sqrt(m2 / count);
  return {
    luminance: {
      min: round(min),
      max: round(max),
      mean: round(mean),
      stddev: round(stddev),
      dynamic_range: round(max - min),
      black_fraction: round(black / count),
      clipped_fraction: round(clipped / count),
      entropy_bits: round(entropy),
      edge_density: round(comparisons ? edges / comparisons : 0),
    },
    literal_blank: max - min <= 1e-6 && stddev <= 1e-6,
  };
}

function categoricalDiagnostics(tensor, limits) {
  const counts = new Map();
  const pixels = tensor.width * tensor.height;
  let nonInteger = 0;
  for (let pixel = 0; pixel < pixels; pixel += 1) {
    const value = tensor.data[pixel * tensor.channels];
    if (!Number.isFinite(value)) continue;
    if (!Number.isInteger(value)) nonInteger += 1;
    if (counts.size < limits.maxUniqueIds || counts.has(value)) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const top = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, 32)
    .map(([id, count]) => ({ id, count, fraction: round(count / pixels) }));
  return {
    unique_ids: counts.size,
    unique_ids_truncated: counts.size >= limits.maxUniqueIds,
    non_integer_values: nonInteger,
    top_ids: top,
  };
}

function maskDiagnostics(tensor) {
  const pixels = tensor.width * tensor.height;
  let occupied = 0;
  let nonBinary = 0;
  for (let pixel = 0; pixel < pixels; pixel += 1) {
    const value = normalized(tensor, tensor.data[pixel * tensor.channels]);
    if (value > 0.5) occupied += 1;
    if (Math.abs(value) > 1e-6 && Math.abs(value - 1) > 1e-6) nonBinary += 1;
  }
  return {
    occupied_pixels: occupied,
    occupancy_fraction: round(occupied / pixels),
    non_binary_pixels: nonBinary,
  };
}

function normalDiagnostics(tensor) {
  const pixels = tensor.width * tensor.height;
  let valid = 0;
  let zero = 0;
  let invalid = 0;
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (let pixel = 0; pixel < pixels; pixel += 1) {
    const offset = pixel * tensor.channels;
    const components = [0, 1, 2].map((channel) => {
      const raw = channel < tensor.channels ? tensor.data[offset + channel] : channel === 2 ? tensor.maxValue : 0;
      const value = normalized(tensor, raw);
      return tensor.encoding === "unorm" ? value * 2 - 1 : value;
    });
    const length = Math.hypot(...components);
    if (!Number.isFinite(length)) continue;
    valid += 1;
    sum += length;
    min = Math.min(min, length);
    max = Math.max(max, length);
    if (length < 1e-6) zero += 1;
    if (Math.abs(length - 1) > 0.2) invalid += 1;
  }
  return {
    finite_vectors: valid,
    length_min: valid ? round(min) : null,
    length_max: valid ? round(max) : null,
    length_mean: valid ? round(sum / valid) : null,
    zero_vectors: zero,
    non_unit_vectors: invalid,
    non_unit_fraction: round(valid ? invalid / valid : 0),
  };
}

export function analyzeTensor(tensor, { limits = DEFAULT_LIMITS } = {}) {
  const channels = Array.from({ length: tensor.channels }, (_, channel) => channelStats(tensor, channel));
  const diagnostics = {};
  const findings = [];
  if (tensor.kind === "color") {
    diagnostics.color = colorDiagnostics(tensor);
    if (diagnostics.color.literal_blank) findings.push({ severity: "error", code: "literal_blank", message: "Color is constant at every pixel." });
    if (diagnostics.color.luminance.black_fraction > 0.99) findings.push({ severity: "warning", code: "nearly_black", message: "More than 99% of pixels are near black." });
  }
  if (tensor.kind === "mask") {
    diagnostics.mask = maskDiagnostics(tensor);
    if (diagnostics.mask.occupancy_fraction === 0) findings.push({ severity: "error", code: "empty_mask", message: "Mask has zero occupied pixels." });
  }
  if (tensor.kind === "categorical") diagnostics.categorical = categoricalDiagnostics(tensor, limits);
  if (tensor.kind === "normal") {
    diagnostics.normal = normalDiagnostics(tensor);
    if (diagnostics.normal.non_unit_fraction > 0.05) findings.push({ severity: "warning", code: "invalid_normals", message: "More than 5% of normals differ from unit length by over 0.2." });
  }
  const nonFinite = channels.reduce(
    (total, channel) => total + channel.nan + channel.positive_infinity + channel.negative_infinity,
    0,
  );
  if (nonFinite) findings.push({ severity: "error", code: "non_finite", message: `${nonFinite} channel values are NaN or infinite.` });
  return {
    semantic: tensor.semantic,
    kind: tensor.kind,
    artifact: { path: tensor.path, sha256: tensor.sha256, format: tensor.format, dtype: tensor.dtype },
    shape: { width: tensor.width, height: tensor.height, channels: tensor.channels },
    channels,
    diagnostics,
    findings,
    measurement_scope: "Decoded artifact bytes only; producer, GPU, and visual-quality claims remain separate evidence axes.",
  };
}
