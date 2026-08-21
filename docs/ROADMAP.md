# Roadmap

The roadmap is organized by proof-bearing capability, not feature count. A box is complete only when its negative path is tested.

## v0.1 — portable evidence core

- [x] Engine-neutral frame-bundle schema.
- [x] Exact artifact hashes and canonical manifest seal.
- [x] PNG and NPY decoders with hard limits.
- [x] Color, mask, categorical, normal, scalar, and vector analysis.
- [x] Pixel, categorical, normal, and perceptual comparisons.
- [x] Symptom-specific first-divergence workflows.
- [x] Identity-gated performance trace comparison.
- [x] Read-only, path-free 13-tool MCP server over standard input/output.
- [x] JSON CLI, deterministic demo, and self-contained HTML report.
- [x] Tamper, stale-seal, traversal, ancestor/leaf symlink, schema, resource-limit, catalog, and protocol tests.
- [ ] Engine capture adapters. Deliberately not claimed in v0.1.
- [ ] Producer authentication. Deliberately not claimed in v0.1.

## v0.2 — adapter SDK and conformance

Release gate: an adapter author can emit a conforming bundle without importing internal analyzer modules.

- Public manifest builder and semantic encoder helpers.
- Adapter conformance command with positive and adversarial fixtures.
- Versioned producer-receipt profile.
- Optional OpenEXR decoding behind a separately audited dependency boundary.
- Depth-space, motion-vector, normal-space, and HDR encoding metadata.
- Multiple regions of interest and stable object/material selection sets.
- SARIF and JUnit exports for CI alongside JSON and HTML.

## v0.3 — capture-tool bridges

Release gate: each bridge is opt-in, independently invokable, and proves that no capture authority is reachable through analyzer MCP calls.

- RenderDoc resource and event exporter.
- Open Image Debugger selected-view exporter.
- Perfetto fixed-query trace translator.
- GFXReconstruct metadata translator.
- Templates for common engine render-target exports.
- Platform capture recipes for Metal, PIX, and Nsight.

These are candidate integrations, not commitments to vendor or fork upstream projects.

## v0.4 — evidence history

Release gate: history never silently promotes a baseline or rewrites evidence.

- Append-only suite index.
- Explicit, reviewed baseline promotion.
- Cross-revision trend reports.
- Artifact deduplication by digest.
- Retention policy with dry-run and recoverable deletion.
- Signed producer receipts as an optional trust layer.

## v1.0 — stable public contract

Release gate: two unrelated engines and three unrelated AI hosts consume the same evidence bundles without core forks.

- Stable schema compatibility policy and migrations.
- Stable adapter SDK.
- Documented large-suite performance envelope.
- Reproducible release artifacts and provenance.
- Independent security review.
- A maintained corpus of real-world, redistributable rendering defects.

## Ideas that remain out of scope

- General editor control.
- Arbitrary shell execution.
- Autonomous GPU capture hidden inside a read-only analysis call.
- Model-generated aesthetic approval.
- A proprietary hosted evidence format.

Those would weaken the central trust boundary rather than extend it.
