# Adapter guide

An adapter turns engine- or debugger-specific state into the public frame-bundle contract. It is a translator, not a second diagnosis engine.

No production adapter ships in v0.1. This guide defines the boundary contributors should target.

## Recommended two-step flow

```text
engine/debugger capture authority
        │
        │ writes to a staging directory
        ▼
manifest.json + relative artifacts
        │
        │ explicit `game-debug ingest`
        ▼
sealed, immutable project bundle
        │
        │ read-only MCP tools
        ▼
deterministic diagnosis
```

The exporter may need editor APIs, a debug layer, command-line capture, or GPU authority. Keep that capability in a separately invoked adapter. Do not add `run_game`, `capture_path`, `shell`, or an executable argument to the analyzer MCP.

## Minimum adapter output

An adapter must emit:

1. a schema-v1 manifest without `bundle_seal`;
2. stable suite, set, case, and bundle identifiers;
3. exact source, workload, frame, backend, resolution, scale, settings, and camera identity where available;
4. at least one supported PNG or NPY semantic buffer;
5. explicit `color_space` for every color semantic and explicit encoding/space metadata where interpretation depends on it;
6. relative paths only; and
7. honest proof-axis declarations.

The CLI computes hashes and the manifest seal during ingestion. An adapter may precompute artifact hashes, but ingestion recomputes them from the bytes it copies.

## Semantic mapping

Prefer the built-in semantic even when an engine uses a different name. Examples:

| Engine/debugger concept | Public semantic |
|---|---|
| Final scene color, post-tonemap output | `beauty` |
| Primitive coverage or visibility mask | `coverage` |
| Actor, entity, primitive, or instance index | `object_id` |
| Material slot or shading-model identity | `material_id` |
| Base color before lighting | `albedo` |
| G-buffer normal | `normal` |
| Motion or velocity target | `motion` |
| Temporal rejection or validity mask | `history_validity` |
| Selected mip, page state, or residency class | `residency` |

Use `custom.<name>` only when no standard semantic preserves the meaning. Supply an explicit kind and document:

- dtype and channel layout;
- coordinate system and handedness;
- units and valid range;
- background or invalid sentinel;
- stable-ID lifetime;
- whether the buffer is pre- or post-transform; and
- which identity fields must match before comparison.

## Producer receipts

An adapter should distinguish request counters from completed results. A useful capture receipt contains:

```json
{
  "schema": "your.adapter.capture_receipt.v1",
  "bundle_id": "candidate-town-night",
  "requested_frames": 1,
  "submitted_frames": 1,
  "completed_frames": 1,
  "failed_frames": 0,
  "real_readbacks": 1,
  "placeholder_readbacks": 0,
  "captured_frame_index": 480,
  "captured_width": 1920,
  "captured_height": 1080
}
```

The public analyzer preserves this file and its hash. It does not understand a private receipt schema automatically; an adapter conformance test should reconcile its counters and manifest identity.

## Candidate integrations

These tools already own valuable capture or inspection capabilities. The intended approach is translation or contribution, not copying their implementation into this repository.

### RenderDoc

[RenderDoc](https://github.com/baldurk/renderdoc) provides frame capture and a Python replay API for several desktop graphics APIs. A bridge could export selected resources, pipeline identity, event ranges, and draw-call metadata into semantic buffers and a graph artifact. Capture remains a separately authorized step; Game Debug MCP would consume only exported evidence.

### Open Image Debugger

[Open Image Debugger](https://github.com/OpenImageDebugger/OpenImageDebugger) inspects image-like buffers in native debugger sessions. Its repository also documents an experimental MCP surface that is explicitly opt-in because it can expose debuggee memory. A safe bridge should run beside that debugger, copy only deliberately selected views into a staging bundle, and keep live-memory access out of the read-only analyzer.

### Perfetto

[Perfetto Trace Processor](https://perfetto.dev/docs/analysis/trace-processor) exposes trace data through SQL. A translator could execute a fixed query pack and write `org.gamedebug.frame_trace.v1` with exact hardware/workload identity. Raw SQL should not be accepted through the public MCP surface.

### GFXReconstruct

[GFXReconstruct](https://github.com/LunarG/gfxreconstruct) captures and replays graphics API calls and includes machine-readable conversion tooling. A bridge could map a selected frame and resource set to a bundle while preserving capture provenance.

### Platform capture APIs

Apple documents [programmatic Metal capture](https://developer.apple.com/documentation/metal/mtlcapturemanager), Microsoft documents [programmatic PIX capture](https://devblogs.microsoft.com/pix/programmatic-capture/), and NVIDIA documents [Nsight Graphics CLI capture](https://docs.nvidia.com/nsight-graphics/UserGuide/graphics-capture-cli.html). Platform adapters should remain opt-in executables with explicit target, frame, timeout, and output directories. The analyzer should never invoke them implicitly.

## Conformance checklist

An adapter pull request should demonstrate:

- a deterministic synthetic export that requires no proprietary engine installation;
- one positive and one negative fixture for every mapped semantic;
- path containment and no symbolic links;
- exact dimensions and dtype validation;
- stable identity across repeated exports;
- artifact hashes reproducible after ingestion;
- no placeholder image presented as a real readback;
- failure and timeout terminals;
- explicit proof-axis mapping;
- no credentials, source paths, player data, or project secrets in the fixture; and
- a license audit for every optional dependency.

Hardware capture tests should be separately marked and must not run by default in generic CI.

## Adapter SDK direction

A future SDK should provide manifest builders, semantic encoders, receipt helpers, and conformance fixtures. It should not provide a universal “run whatever command the agent asks” wrapper. The durable interface is the evidence schema.
