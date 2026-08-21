# Evidence model

The evidence model answers three different questions:

1. **Identity:** are these artifacts observations of the same intended frame and workload?
2. **Integrity:** are these the exact bytes named by the manifest?
3. **Meaning:** what do the decoded bytes measure at each rendering boundary?

It does not answer producer authenticity in v0.1.

## Project

A project is rooted at a directory containing `.game-debug/config.json`. Schema v1 fixes the evidence root to `.game-debug/evidence`; configuration cannot redirect the MCP server elsewhere.

Configured safety limits may reduce the built-in ceilings but cannot raise them. Separate ceilings cover source artifact bytes, element count, decoded typed-array bytes, and bytes resident in one comparison. This prevents a repository-controlled config from turning a local MCP process into an unbounded decoder.

## Frame bundle

One bundle describes one case in one set:

- `suite_id`: a group of comparable cases;
- `set_id`: usually `baseline` or `candidate`;
- `case_id`: the stable workload/camera case;
- `bundle_id`: the unique artifact directory; and
- `identity`: the exact observation coordinates.

The required visual identity fields are:

| Field | Meaning |
|---|---|
| `workload_id` | Stable scenario, replay, or scripted workload. |
| `frame_index` | Exact frame or deterministic step. |
| `backend` | Rendering backend or adapter family. |
| `hardware_id` | Stable device or certified hardware profile. |
| `width`, `height` | Captured buffer dimensions. |
| `render_scale` | Internal render scale when known. |
| `camera_hash` | Stable camera state when supplied. |

`source_revision` is expected to change across an A/B source comparison, so it is recorded but not required to match. `settings_hash` is recorded for provenance; visual comparisons may intentionally test a settings change. Performance comparison is stricter and requires `settings_hash` to match.

Performance trace comparison requires:

```text
hardware_id + backend + workload_id + width + height + render_scale + settings_hash
```

Every trace must first match those same fields in its containing bundle. Any baseline/candidate mismatch then produces `not_a_performance_result`, even when the candidate number looks better; a trace/bundle mismatch is invalid evidence and fails closed.

## Artifact entries

Each artifact entry has a bundle-relative `path` and SHA-256 digest. Buffer entries also have:

- `semantic`: stable meaning such as `depth` or `material_id`;
- `kind`: inferred for built-in semantics and required for `custom.*`; and
- optional `color_space` or adapter metadata.

Color comparisons require the same explicit `color_space` on both sides. v0.1 does not silently convert color spaces: its pixel errors, luminance, PSNR, and SSIM measure values in the declared encoded sample space. A missing or mismatched declaration refuses the comparison. Declared buffer encodings must likewise match.

Paths cannot be absolute, escape with `..`, traverse through a symbolic link, or identify a non-regular file. Different artifact roles—including proof-axis receipts—cannot alias the same path.

Supported v0.1 buffer containers are PNG and NPY. The filename extension chooses the decoder. Every decoded buffer must match the width and height declared by its containing bundle before inspection or comparison; baseline and candidate channel counts must also match each other.

## Integrity seal

Ingestion performs two seals:

1. every artifact receives the SHA-256 digest of its copied bytes; and
2. `bundle_seal` receives the SHA-256 digest of canonical, recursively key-sorted manifest JSON with the `bundle_seal` field omitted.

`validate_bundle` re-reads every regular file, recomputes every digest, and recomputes the manifest seal. This detects accidental or adversarial byte changes inside the evidence directory.

It does **not** prove:

- who wrote the bundle;
- whether the named source revision exists;
- whether the image came from a GPU;
- whether a command buffer completed;
- whether the timing came from stable hardware; or
- whether a person approved the image.

Signed producer receipts are roadmap work.

## Proof axes

Every manifest can declare these independent axes:

| Axis | Question |
|---|---|
| `source_validation` | Was source or configuration checked? |
| `cpu_execution` | Did a CPU-side scenario or host execute? |
| `gpu_submission` | Was GPU work submitted? |
| `gpu_completion` | Did the relevant GPU work complete successfully? |
| `pixel_readback` | Were real output bytes read back and joined to the intended frame? |
| `performance` | Was a controlled performance measurement completed? |
| `human_review` | Did an identified reviewer accept the visual result? |

Each declared axis has one state:

- `unproven`: no supporting claim;
- `declared`: a producer says the event was configured or requested;
- `observed`: a receipt records an observation;
- `passed`: the producer says its explicit gate passed; or
- `failed`: the producer says its explicit gate failed.

Game Debug MCP labels these as **declared proof axes**. Hash validation proves the receipt bytes have not changed; it does not independently validate the receipt's truth. A trustworthy adapter should include a receipt path and hash, exact frame identity, result counters, and failure terminals.

No axis inherits another axis. In particular:

```text
source validation ≠ CPU execution
CPU execution ≠ GPU submission
GPU submission ≠ GPU completion
GPU completion ≠ pixel readback
pixel readback ≠ performance
pixel metrics ≠ human approval
```

## Semantic kinds

The semantic determines how values are interpreted:

- `color`: normalized color metrics and luminance diagnostics;
- `mask`: occupancy and binary-value diagnostics;
- `categorical`: exact IDs, unique counts, and transitions;
- `normal`: encoded or signed vectors plus angular comparison;
- `scalar`: numerical distributions and absolute differences; and
- `vector`: per-channel numerical distributions and differences.

Categorical IDs are never normalized. A 32-bit object ID remains exact. Color PNG channels are normalized to `[0,1]` for error metrics. Floating-point NPY values retain their declared numerical scale.

## Thresholds and verdicts

The default categorical threshold is exact equality. The default non-categorical comparison threshold is `1/255` in normalized space. Callers can provide a non-negative threshold.

`equivalent_within_threshold` means only that no selected pixel differed beyond that threshold. It does not mean equivalent source, equivalent GPU work, or accepted appearance.

NaN and infinity mismatches are always counted as divergences. MAE, RMSE, maximum aggregate error, PSNR, and SSIM are returned as unavailable when such a mismatch makes the aggregate mathematically misleading. PSNR and SSIM are emitted only for color semantics.

Masks may select all nonzero pixels or exact IDs. An empty selection is an error rather than a vacuous pass.

## Human review

The HTML report always starts with human review pending. A future reviewed artifact should include reviewer identity, decision, timestamp, report or bundle seal, and notes. Promoting a baseline should be a separate explicit operation; analysis must never silently bless its own output.
