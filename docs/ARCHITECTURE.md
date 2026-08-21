# Architecture

Game Debug MCP separates capture authority, deterministic analysis, and AI interaction. The separation is the product: an engine integration can be powerful without giving that power to every model tool call.

## System boundary

```text
privileged, engine-specific                     local, read-only

┌─────────────────────────┐      files      ┌──────────────────────────┐
│ optional capture adapter├────────────────▶│ sealed evidence project  │
│ engine / debugger / CI  │                 │ manifests + artifacts    │
└─────────────────────────┘                 └─────────────┬────────────┘
                                                        │ stable IDs
                                             ┌──────────▼───────────┐
                                             │ deterministic core   │
                                             │ validate / measure   │
                                             │ compare / diagnose   │
                                             └──────┬────────┬──────┘
                                                    │        │
                                             JSON CLI      MCP stdio
                                                    │        │
                                             CI / agents   AI host
```

Capture adapters are outside the v0.1 MCP server. They can use an engine API, debugger, or automation runner, but they write a portable bundle to a staging directory. A separate explicit CLI invocation ingests that bundle. MCP calls never cross into capture authority.

## Layers

### Evidence layer

`src/project.mjs`, `src/evidence.mjs`, and `src/fs-guard.mjs` own the trust boundary:

- fixed `.game-debug/evidence` root;
- stable project, suite, set, case, and bundle identifiers;
- regular-file and directory checks;
- traversal and symbolic-link refusal;
- hard source-byte, decoded-element, decoded-byte, and simultaneous-comparison-byte ceilings;
- exact SHA-256 artifact validation; and
- a canonical JSON manifest seal.

The seal is deliberately described as integrity, not authenticity. No key or trusted signer exists in v0.1.

### Data layer

`src/png.mjs`, `src/npy.mjs`, and `src/tensor.mjs` decode artifacts into one in-memory tensor shape:

```text
width × height × channels + dtype + semantic kind + source hash
```

PNG decoding supports 8-bit and 16-bit grayscale, grayscale-alpha, RGB, and RGBA, plus 8-bit indexed color. It validates chunk CRCs, inflates to the exact expected byte count, reverses PNG row filters, and rejects interlacing. NPY decoding supports C-order `[N]`, `[H,W]`, and `[H,W,C]` arrays with common floating-point and signed/unsigned integer widths. The default hard envelope is 64 MiB per source artifact, 64 MiB per decoded typed array, and 128 MiB of decoded tensors in one comparison.

The analysis representation keeps compact typed arrays (`Uint8Array`, `Uint16Array`, integer arrays, `Float32Array`, or `Float64Array` according to the input) and reads values through one numerical interface. Categorical integer values are kept unnormalized and compared exactly. PNG color values are normalized only for color metrics.

### Analysis layer

`src/analyze.mjs` computes properties of one artifact:

- finite, NaN, and infinity counts;
- min, max, mean, standard deviation, zero rate, and percentiles;
- luminance range, entropy, clipping, blackness, edge density, and literal blankness;
- mask occupancy and non-binary values;
- categorical ID counts and dominant IDs; and
- normal-vector length validity.

`src/compare.mjs` compares two shape-compatible tensors:

- differing pixels and elements;
- first differing coordinate and channel;
- difference bounding rectangle;
- MAE, RMSE, and maximum absolute error when all compared differences are finite;
- color-only PSNR and tile-local SSIM;
- categorical transitions;
- normal angular error; and
- a bounded difference heatmap.

Non-finite mismatches remain divergent and counted, but invalidate aggregate error metrics rather than being silently excluded. Metrics operate on decoded evidence. They do not infer producer identity, GPU completion, or aesthetic quality.

### Diagnosis layer

`src/diagnose.mjs` maps a symptom to an ordered causal workflow. It compares each matching baseline/candidate semantic and selects the earliest observed divergence. Missing observations are first-class results:

- no earlier missing observation + divergence → `bounded_first_divergence`;
- earlier observation missing + later divergence → `divergence_observed_but_earlier_evidence_missing`;
- missing evidence + no divergence → `inconclusive_missing_evidence`; and
- complete workflow + no divergence → `no_divergence_within_threshold`.

This is not probabilistic fault classification. It is deterministic localization within the declared workflow.

`src/performance.mjs` independently handles traces. A trace must first reconcile hardware, backend, workload, resolution, render scale, and settings with its containing bundle. Baseline and candidate traces must then match those fields before the tool reports an A/B delta. Trace JSON is pre-parse limited to 16 MiB, then limited to 100,000 frames, 4,096 passes per frame, 1,000,000 total pass rows, and 1,024 characters per trace identifier or pass name.

### Interface layer

`src/service.mjs` is the only orchestration facade. Both interfaces call it:

- `src/cli.mjs` exposes JSON commands and explicit filesystem writes.
- `src/mcp-server.mjs` implements JSON-RPC MCP over standard input/output and exposes read-only tools only.

`src/contract.mjs` is the MCP catalog authority. Runtime tool discovery and catalog tests both consume the same array, preventing a stale hand-maintained tool count.

## MCP behavior

v0.1 implements the standard-input/output transport defined by MCP. Each line is one JSON-RPC message. The server supports protocol negotiation, initialization notifications, ping, `tools/list`, and `tools/call`.

The server deliberately does not implement Streamable HTTP. A future network transport would need origin validation, loopback binding by default, authentication, request limits, and a separate threat review, consistent with the [MCP transport security guidance](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports).

Tool input schemas are closed (`additionalProperties: false`). The runtime performs its own validation instead of assuming the client obeyed the advertised JSON Schema.

## Determinism

- No network calls occur in the analysis core.
- There are no runtime package dependencies.
- Artifact identity is content-addressed with SHA-256.
- The manifest seal uses recursively key-sorted JSON.
- Percentile sampling uses a fixed stride rather than randomness.
- Categorical reports use stable count and identifier tie-breaking.
- Synthetic fixtures have fixed dimensions, pixels, traces, timestamps, and identifiers.

An HTML report is self-contained: previews and heatmaps are embedded as data URLs and structured measurements are embedded as escaped text.

## Failure policy

The core fails closed on malformed or schema-drifted structure, unsupported formats, traversal, symlinks, missing artifacts, artifact-role aliasing, hash drift, seal drift, decoded-to-manifest dimension mismatch, shape mismatch, empty masks, incompatible identities, trace-to-bundle identity mismatch, comparison-memory excess, and unsafe integer conversion.

An expected negative result is returned structurally—for example, an incompatible performance comparison returns `not_a_performance_result`. An invalid or unsafe request throws a typed error, which the CLI renders on standard error and MCP returns with `isError: true`.

## Extension rules

New contributions should preserve these invariants:

1. Engine-specific code belongs in adapters, not the core.
2. Model-specific code belongs in hosts, not the core.
3. MCP analysis tools remain path-free, command-free, and read-only.
4. A new semantic defines encoding, units, coordinate space, valid range, and identity requirements.
5. A new diagnosis rule includes a counterexample where it must not fire.
6. A new proof claim names its axis and receipt; it does not borrow authority from another axis.
7. Human visual approval is never synthesized from a metric.
