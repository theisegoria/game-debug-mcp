import path from "node:path";

import { BUFFER_CATALOG } from "./constants.mjs";
import { fail } from "./errors.mjs";
import { readRegularFileContained, sha256 } from "./fs-guard.mjs";
import { decodeNpy } from "./npy.mjs";
import { decodePng } from "./png.mjs";

const KNOWN_SEMANTICS = new Map(BUFFER_CATALOG.map((entry) => [entry.semantic, entry]));

export function semanticDefinition(semantic, declaredKind) {
  const known = KNOWN_SEMANTICS.get(semantic);
  if (known) {
    if (declaredKind !== undefined && declaredKind !== known.kind) {
      fail("semantic_kind_mismatch", `Known semantic ${semantic} must use kind ${known.kind}`, {
        semantic,
        expected: known.kind,
        actual: declaredKind,
      });
    }
    return known;
  }
  if (
    typeof semantic === "string" &&
    /^custom\.[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(semantic) &&
    ["color", "mask", "categorical", "normal", "scalar", "vector"].includes(declaredKind)
  ) {
    return { semantic, kind: declaredKind, description: "Adapter-defined custom evidence buffer." };
  }
  fail("unknown_semantic", `Unknown buffer semantic: ${semantic}`, {
    hint: "Use a catalog semantic or custom.<name> with an explicit kind.",
  });
}

export async function loadBufferTensor(bundleRoot, entry, limits, expectedIdentity = undefined) {
  if (!entry || typeof entry !== "object") fail("invalid_buffer", "Buffer entry must be an object");
  const definition = semanticDefinition(entry.semantic, entry.kind);
  const artifact = await readRegularFileContained(bundleRoot, entry.path, {
    maxBytes: limits.maxArtifactBytes,
    field: `buffer:${entry.semantic}`,
  });
  const actualHash = sha256(artifact.bytes);
  if (!entry.sha256) fail("unsealed_artifact", `Buffer has no SHA-256 seal: ${entry.semantic}`);
  if (entry.sha256 !== actualHash) {
    fail("hash_mismatch", `Buffer hash does not match manifest: ${entry.semantic}`, {
      expected: entry.sha256,
      actual: actualHash,
    });
  }
  const extension = path.extname(entry.path).toLowerCase();
  const tensor =
    extension === ".png"
      ? decodePng(artifact.bytes, limits)
      : extension === ".npy"
        ? decodeNpy(artifact.bytes, limits)
        : fail("unsupported_buffer_format", `Unsupported buffer extension: ${extension}`);
  if (expectedIdentity && (tensor.width !== expectedIdentity.width || tensor.height !== expectedIdentity.height)) {
    fail("buffer_identity_mismatch", `Decoded buffer dimensions do not match bundle identity: ${entry.semantic}`, {
      semantic: entry.semantic,
      decoded: { width: tensor.width, height: tensor.height },
      identity: { width: expectedIdentity.width, height: expectedIdentity.height },
    });
  }
  return {
    ...tensor,
    semantic: entry.semantic,
    kind: definition.kind,
    colorSpace: entry.color_space ?? null,
    encoding: entry.encoding ?? (definition.kind === "normal" ? (extension === ".png" ? "unorm" : "signed") : null),
    sha256: actualHash,
    path: entry.path,
  };
}

export function assertSameShape(a, b) {
  if (a.width !== b.width || a.height !== b.height || a.channels !== b.channels) {
    fail("shape_mismatch", "Buffers must have identical width, height, and channel count", {
      baseline: { width: a.width, height: a.height, channels: a.channels },
      candidate: { width: b.width, height: b.height, channels: b.channels },
    });
  }
}

export function normalizedValue(tensor, value) {
  if (!Number.isFinite(value)) return value;
  if (tensor.format === "png" && tensor.maxValue > 1) return value / tensor.maxValue;
  return value;
}
