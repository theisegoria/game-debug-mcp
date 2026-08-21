import { encodeRgbaPng } from "./png.mjs";
import { normalizedValue } from "./tensor.mjs";

function categoricalColor(id) {
  if (id === 0) return [0, 0, 0];
  let value = Number(id) >>> 0;
  value ^= value << 13;
  value ^= value >>> 17;
  value ^= value << 5;
  return [64 + (value & 0xbf), 64 + ((value >>> 8) & 0xbf), 64 + ((value >>> 16) & 0xbf)];
}

function finiteRange(tensor) {
  let min = Infinity;
  let max = -Infinity;
  for (let index = 0; index < tensor.data.length; index += tensor.channels) {
    const value = normalizedValue(tensor, tensor.data[index]);
    if (Number.isFinite(value)) {
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }
  return min === Infinity ? [0, 1] : min === max ? [min, min + 1] : [min, max];
}

export function tensorPreviewPng(tensor, maxDimension = 1024) {
  const scale = Math.min(1, maxDimension / Math.max(tensor.width, tensor.height));
  const width = Math.max(1, Math.ceil(tensor.width * scale));
  const height = Math.max(1, Math.ceil(tensor.height * scale));
  const rgba = Buffer.alloc(width * height * 4);
  const [scalarMin, scalarMax] = finiteRange(tensor);
  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.min(tensor.height - 1, Math.floor(y / scale));
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(tensor.width - 1, Math.floor(x / scale));
      const source = (sourceY * tensor.width + sourceX) * tensor.channels;
      let color;
      if (tensor.kind === "categorical") {
        color = categoricalColor(tensor.data[source]);
      } else if (tensor.kind === "normal") {
        color = [0, 1, 2].map((channel) => {
          const raw = channel < tensor.channels ? tensor.data[source + channel] : tensor.maxValue;
          const value = normalizedValue(tensor, raw);
          const encoded = tensor.encoding === "unorm" ? value : value * 0.5 + 0.5;
          return Math.round(Math.max(0, Math.min(1, encoded)) * 255);
        });
      } else if (tensor.kind === "color" && tensor.channels >= 3) {
        color = [0, 1, 2].map((channel) =>
          Math.round(Math.max(0, Math.min(1, normalizedValue(tensor, tensor.data[source + channel]))) * 255),
        );
      } else {
        const value = normalizedValue(tensor, tensor.data[source]);
        const mapped = Number.isFinite(value) ? (value - scalarMin) / (scalarMax - scalarMin) : 1;
        const byte = Math.round(Math.max(0, Math.min(1, mapped)) * 255);
        color = Number.isFinite(value) ? [byte, byte, byte] : [255, 0, 255];
      }
      const target = (y * width + x) * 4;
      rgba[target] = color[0];
      rgba[target + 1] = color[1];
      rgba[target + 2] = color[2];
      rgba[target + 3] = 255;
    }
  }
  return encodeRgbaPng(width, height, rgba);
}
