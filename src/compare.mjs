import { fail } from "./errors.mjs";
import { encodeRgbaPng } from "./png.mjs";
import { assertSameShape, normalizedValue } from "./tensor.mjs";

function round(value, digits = 6) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : value;
}

function evidenceNumber(value) {
  if (Number.isNaN(value)) return "nan";
  if (value === Infinity) return "infinity";
  if (value === -Infinity) return "-infinity";
  return value;
}

function maskIncludes(mask, pixel, selectedIds) {
  if (!mask) return true;
  const value = mask.data[pixel * mask.channels];
  if (selectedIds?.size) return selectedIds.has(value);
  return value > (mask.format === "png" ? mask.maxValue * 0.5 : 0.5);
}

function luma(tensor, pixel) {
  const offset = pixel * tensor.channels;
  if (tensor.channels < 3) return normalizedValue(tensor, tensor.data[offset]);
  const r = normalizedValue(tensor, tensor.data[offset]);
  const g = normalizedValue(tensor, tensor.data[offset + 1]);
  const b = normalizedValue(tensor, tensor.data[offset + 2]);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function localSsim(a, b, mask, selectedIds, tileSize = 8) {
  const c1 = 0.01 ** 2;
  const c2 = 0.03 ** 2;
  let total = 0;
  let tiles = 0;
  for (let tileY = 0; tileY < a.height; tileY += tileSize) {
    for (let tileX = 0; tileX < a.width; tileX += tileSize) {
      let count = 0;
      let meanA = 0;
      let meanB = 0;
      let m2A = 0;
      let m2B = 0;
      let covariance = 0;
      for (let y = tileY; y < Math.min(a.height, tileY + tileSize); y += 1) {
        for (let x = tileX; x < Math.min(a.width, tileX + tileSize); x += 1) {
          const pixel = y * a.width + x;
          if (!maskIncludes(mask, pixel, selectedIds)) continue;
          const valueA = luma(a, pixel);
          const valueB = luma(b, pixel);
          if (!Number.isFinite(valueA) || !Number.isFinite(valueB)) continue;
          count += 1;
          const deltaA = valueA - meanA;
          const deltaB = valueB - meanB;
          meanA += deltaA / count;
          meanB += deltaB / count;
          m2A += deltaA * (valueA - meanA);
          m2B += deltaB * (valueB - meanB);
          covariance += deltaA * (valueB - meanB);
        }
      }
      if (!count) continue;
      const varianceA = m2A / count;
      const varianceB = m2B / count;
      const cov = covariance / count;
      const score =
        ((2 * meanA * meanB + c1) * (2 * cov + c2)) /
        ((meanA ** 2 + meanB ** 2 + c1) * (varianceA + varianceB + c2));
      total += score;
      tiles += 1;
    }
  }
  return tiles ? total / tiles : null;
}

function normalAngle(a, b, pixel) {
  const vectors = [a, b].map((tensor) => {
    const offset = pixel * tensor.channels;
    const values = [0, 1, 2].map((channel) => {
      const raw = channel < tensor.channels ? tensor.data[offset + channel] : tensor.maxValue;
      const value = normalizedValue(tensor, raw);
      return tensor.encoding === "unorm" ? value * 2 - 1 : value;
    });
    const length = Math.hypot(...values);
    return length > 1e-9 ? values.map((value) => value / length) : null;
  });
  if (!vectors[0] || !vectors[1]) return null;
  const dot = Math.max(-1, Math.min(1, vectors[0].reduce((sum, value, index) => sum + value * vectors[1][index], 0)));
  return (Math.acos(dot) * 180) / Math.PI;
}

export function compareTensors(
  baseline,
  candidate,
  { threshold, mask = undefined, selectedIds = undefined, includeHeatmap = false } = {},
) {
  assertSameShape(baseline, candidate);
  if (baseline.semantic !== candidate.semantic) {
    fail("semantic_mismatch", "Compared tensors must have the same semantic", {
      baseline: baseline.semantic,
      candidate: candidate.semantic,
    });
  }
  if (baseline.kind !== candidate.kind) {
    fail("kind_mismatch", "Compared tensors must have the same semantic kind", {
      baseline: baseline.kind,
      candidate: candidate.kind,
    });
  }
  if (baseline.kind === "color") {
    if (!baseline.colorSpace || !candidate.colorSpace) {
      fail("missing_color_space", "Color comparison requires an explicit color_space on both buffers", {
        baseline: baseline.colorSpace ?? null,
        candidate: candidate.colorSpace ?? null,
      });
    }
    if (baseline.colorSpace !== candidate.colorSpace) {
      fail("color_space_mismatch", "Color buffers must use the same declared color_space", {
        baseline: baseline.colorSpace,
        candidate: candidate.colorSpace,
      });
    }
  }
  if ((baseline.encoding ?? null) !== (candidate.encoding ?? null)) {
    fail("encoding_mismatch", "Compared buffers must use the same declared encoding", {
      baseline: baseline.encoding ?? null,
      candidate: candidate.encoding ?? null,
    });
  }
  if (mask) {
    if (mask.width !== baseline.width || mask.height !== baseline.height) {
      fail("mask_shape_mismatch", "Mask width and height must match compared buffers");
    }
  }
  const idSet = selectedIds?.length ? new Set(selectedIds) : undefined;
  const categorical = baseline.kind === "categorical" || candidate.kind === "categorical";
  const effectiveThreshold = threshold ?? (categorical ? 0 : 1 / 255);
  if (!Number.isFinite(effectiveThreshold) || effectiveThreshold < 0) {
    fail("invalid_threshold", "Comparison threshold must be a finite non-negative number");
  }
  let comparedPixels = 0;
  let differingPixels = 0;
  let comparedElements = 0;
  let differingElements = 0;
  let absoluteSum = 0;
  let squareSum = 0;
  let maximum = 0;
  let maximumFinite = 0;
  let firstDivergence = null;
  let minX = baseline.width;
  let minY = baseline.height;
  let maxX = -1;
  let maxY = -1;
  let angleCount = 0;
  let angleSum = 0;
  let maxAngle = 0;
  let nonFiniteMismatches = 0;
  let matchingNonFinite = 0;
  const transitions = new Map();
  const heatScale = includeHeatmap ? Math.min(1, 1024 / Math.max(baseline.width, baseline.height)) : 0;
  const heatWidth = includeHeatmap ? Math.max(1, Math.ceil(baseline.width * heatScale)) : 0;
  const heatHeight = includeHeatmap ? Math.max(1, Math.ceil(baseline.height * heatScale)) : 0;
  const heatValues = includeHeatmap ? new Float64Array(heatWidth * heatHeight).fill(-1) : null;

  for (let pixel = 0; pixel < baseline.width * baseline.height; pixel += 1) {
    const x = pixel % baseline.width;
    const y = Math.floor(pixel / baseline.width);
    const included = maskIncludes(mask, pixel, idSet);
    let pixelDiffers = false;
    let pixelMaximum = 0;
    if (included) {
      comparedPixels += 1;
      for (let channel = 0; channel < baseline.channels; channel += 1) {
        const offset = pixel * baseline.channels + channel;
        const rawA = baseline.data[offset];
        const rawB = candidate.data[offset];
        const valueA = categorical ? rawA : normalizedValue(baseline, rawA);
        const valueB = categorical ? rawB : normalizedValue(candidate, rawB);
        let difference;
        if (Number.isFinite(valueA) && Number.isFinite(valueB)) {
          difference = Math.abs(valueA - valueB);
        } else if (Object.is(valueA, valueB)) {
          difference = 0;
          matchingNonFinite += 1;
        } else {
          difference = Infinity;
          nonFiniteMismatches += 1;
        }
        comparedElements += 1;
        if (difference > effectiveThreshold) {
          differingElements += 1;
          pixelDiffers = true;
          if (!firstDivergence) {
            firstDivergence = {
              x,
              y,
              channel,
              baseline: evidenceNumber(rawA),
              candidate: evidenceNumber(rawB),
              absolute_difference: Number.isFinite(difference) ? difference : "non_finite_mismatch",
            };
          }
        }
        if (Number.isFinite(difference)) {
          absoluteSum += difference;
          squareSum += difference ** 2;
          maximum = Math.max(maximum, difference);
          maximumFinite = Math.max(maximumFinite, difference);
          pixelMaximum = Math.max(pixelMaximum, difference);
        } else {
          maximum = Infinity;
          pixelMaximum = Infinity;
        }
      }
      if (pixelDiffers) {
        differingPixels += 1;
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
        if (categorical) {
          const from = baseline.data[pixel * baseline.channels];
          const to = candidate.data[pixel * candidate.channels];
          const key = `${from}→${to}`;
          transitions.set(key, (transitions.get(key) ?? 0) + 1);
        }
      }
      if (baseline.kind === "normal" && candidate.kind === "normal") {
        const angle = normalAngle(baseline, candidate, pixel);
        if (angle !== null) {
          angleCount += 1;
          angleSum += angle;
          maxAngle = Math.max(maxAngle, angle);
        }
      }
    }
    if (heatValues && included) {
      const heatX = Math.min(heatWidth - 1, Math.floor(x * heatScale));
      const heatY = Math.min(heatHeight - 1, Math.floor(y * heatScale));
      const heatIndex = heatY * heatWidth + heatX;
      const intensity = Number.isFinite(pixelMaximum) ? Math.max(0, Math.min(1, pixelMaximum * 4)) : 1;
      heatValues[heatIndex] = Math.max(heatValues[heatIndex], intensity);
    }
  }
  if (!comparedPixels) fail("empty_comparison", "Mask selected zero pixels");
  const mae = nonFiniteMismatches ? null : absoluteSum / comparedElements;
  const rmse = nonFiniteMismatches ? null : Math.sqrt(squareSum / comparedElements);
  const psnr = baseline.kind !== "color" || rmse === null ? null : rmse === 0 ? Infinity : 20 * Math.log10(1 / rmse);
  const result = {
    semantic: baseline.semantic,
    kind: baseline.kind,
    baseline: { path: baseline.path, sha256: baseline.sha256 },
    candidate: { path: candidate.path, sha256: candidate.sha256 },
    shape: { width: baseline.width, height: baseline.height, channels: baseline.channels },
    comparison_metadata: {
      color_space: baseline.kind === "color" ? baseline.colorSpace : null,
      encoding: baseline.encoding ?? null,
      baseline: { format: baseline.format, dtype: baseline.dtype },
      candidate: { format: candidate.format, dtype: candidate.dtype },
    },
    threshold: effectiveThreshold,
    verdict: differingPixels ? "divergent" : "equivalent_within_threshold",
    compared_pixels: comparedPixels,
    differing_pixels: differingPixels,
    differing_pixel_fraction: round(differingPixels / comparedPixels),
    compared_elements: comparedElements,
    differing_elements: differingElements,
    metrics_valid: nonFiniteMismatches === 0,
    non_finite: { mismatches: nonFiniteMismatches, matching_values: matchingNonFinite },
    mae: mae === null ? null : round(mae),
    rmse: rmse === null ? null : round(rmse),
    maximum_absolute_error: nonFiniteMismatches ? null : round(maximum),
    maximum_finite_absolute_error: round(maximumFinite),
    psnr_db: psnr === null ? null : psnr === Infinity ? "infinite" : round(psnr),
    local_ssim: baseline.kind === "color" && !nonFiniteMismatches ? round(localSsim(baseline, candidate, mask, idSet)) : null,
    first_divergence: firstDivergence,
    difference_bounds: differingPixels ? { min_x: minX, min_y: minY, max_x: maxX, max_y: maxY } : null,
    mask: mask ? { semantic: mask.semantic, selected_ids: selectedIds ?? null } : null,
    measurement_scope: "Artifact pixels only; equivalence does not establish GPU execution or human visual approval.",
  };
  if (categorical) {
    result.categorical = {
      top_transitions: [...transitions.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 32)
        .map(([transition, count]) => ({ transition, count })),
    };
  }
  if (angleCount) {
    result.normal = { mean_angular_error_degrees: round(angleSum / angleCount), max_angular_error_degrees: round(maxAngle) };
  }
  if (heatValues) {
    const heatmap = Buffer.alloc(heatWidth * heatHeight * 4);
    for (let index = 0; index < heatValues.length; index += 1) {
      const intensity = heatValues[index];
      if (intensity < 0) continue;
      const target = index * 4;
      heatmap[target] = Math.round(255 * intensity);
      heatmap[target + 1] = Math.round(255 * Math.max(0, (intensity - 0.5) * 2));
      heatmap[target + 2] = 0;
      heatmap[target + 3] = 255;
    }
    result.heatmap_png = encodeRgbaPng(heatWidth, heatHeight, heatmap);
  }
  return result;
}
