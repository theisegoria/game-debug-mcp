# Marketing copy

This copy is proof-aligned with v0.1. “Capture adapter” language is future-facing unless a specific adapter has shipped.

## Positioning

**Category:** evidence debugger for AI-assisted game development

**Primary audience:** independent game developers, technical artists, rendering engineers, and “vibe coders” using an AI agent to build or modify a game

**Primary promise:** turn visual symptoms into measurable, causally ordered evidence so an AI can find the first observed divergence and request the smallest useful next capture

**Primary tagline:** **Give your AI evidence, not another screenshot.**

Alternative short lines:

- Visual debugging that shows its work.
- The evidence layer for AI game development.
- Stop asking your AI to guess what broke the frame.
- From “it looks wrong” to the first measurable divergence.

## GitHub description

Model-neutral MCP and JSON CLI for sealed frame evidence, first-divergence visual diagnosis, and identity-safe performance comparison.

## One-sentence pitch

Game Debug MCP is an open, engine-neutral tool that lets any MCP-capable or JSON-driving AI inspect sealed frame buffers and traces, localize the earliest visual divergence it can prove, and ask for the smallest missing observation instead of guessing from a screenshot.

## Elevator pitch

AI can write shader code, edit scenes, and suggest optimizations—but visual debugging often collapses to “here is a screenshot; what do you think happened?” Game Debug MCP gives the agent structured evidence instead: beauty, coverage, object and material IDs, albedo, normals, depth, motion, lighting contributions, residency state, and timing traces. It verifies exact bytes, compares identity-compatible baselines and candidates, walks intermediate state in causal order, and reports the first divergence with coordinates and measurements. When evidence is missing, it says exactly what to capture next. The core is local, deterministic, read-only over MCP, engine-neutral, and available through the same JSON contract for other models and CI.

## Landing-page hero

### Give your AI evidence, not another screenshot.

Game Debug MCP turns saved render buffers and traces into deterministic visual diagnoses. Find the first observed divergence, reject incomparable performance claims, and capture only the next piece of evidence that matters.

**Primary CTA:** Try the synthetic demo

**Secondary CTA:** Read the evidence model

Trust line:

> Local analysis. Read-only MCP. No engine launch. No arbitrary commands. No fake visual approval.

## “How it works” section

### 1. Export what the renderer knew

Put final color and useful intermediate state into one portable bundle: coverage, IDs, material inputs, normals, depth, motion, lighting, residency, overdraw, or custom buffers. Add exact workload, frame, camera, backend, and resolution identity.

### 2. Seal and measure the bytes

Game Debug MCP validates contained paths, regular files, PNG CRCs, NumPy shapes, exact SHA-256 artifact hashes, and the manifest seal. It computes deterministic pixel, distribution, categorical, normal, and timing measurements locally.

### 3. Walk upstream from the symptom

For a wrong-material defect, the workflow checks material assignment, residency, albedo, normals, roughness, occlusion, and final color in causal order. For missing geometry, it starts with coverage and object identity. The result names the earliest observed divergence—not the most dramatic-looking screenshot.

### 4. Ask for less, learn more

If an earlier buffer is missing, the tool does not invent it. It gives the agent a capture plan for the smallest observation that can narrow the cause.

### 5. Keep the final judgment human

The report brings baseline, candidate, heatmap, measurements, and proof boundaries together. Visual approval remains explicitly pending until a person reviews it.

## Differentiation copy

### It is an evidence plane, not an editor remote control

Editor-control MCPs are useful for creating scenes and making changes. Game Debug MCP has a different job: determine what changed after the edit. Its public MCP surface cannot launch a game, invoke a debugger, run a shell command, or browse arbitrary paths.

### It diagnoses intermediate state, not just final screenshots

A beauty image proves that some bytes exist. It rarely tells you where the pipeline first went wrong. Game Debug MCP compares semantic boundaries—coverage, IDs, material inputs, lighting, temporal state, and final output—then localizes the earliest captured divergence.

### It separates proof axes

A requested capture is not a submitted frame. Submission is not completion. Completion is not readback. Readback is not controlled performance evidence. A pixel metric is not human approval. Game Debug MCP keeps those claims independent instead of turning one green flag into universal success.

### It is model-neutral and engine-neutral

MCP gives compatible AI hosts a standard read-only tool surface. The JSON CLI gives other models and automation the same structured results. Engine adapters translate native concepts into a public semantic schema; the analysis core does not embed one engine's object model.

### It refuses seductive performance numbers

The candidate can be faster on paper and still produce `not_a_performance_result`. Hardware, backend, workload, resolution, render scale, and settings must reconcile before Game Debug MCP reports an A/B median delta.

### It composes with specialist tools

Frame debuggers, image inspectors, profilers, and platform capture APIs already do difficult capture work. Game Debug MCP is designed to normalize selected outputs into one AI-readable evidence contract, not replace every established debugger.

## Feature copy

### First-divergence diagnosis

Move from “the frame is wrong” to “the first captured difference is albedo at pixel 32,14; material assignment and residency still match.”

### Sealed frame bundles

Bind every artifact to exact workload identity and SHA-256. The manifest seal is checked before every analysis, and consumed artifacts are re-hashed. Detect changed bytes, manifest drift, path escape, symlinks, malformed formats, mismatched dimensions, and incompatible color spaces.

### Semantic buffer analysis

Inspect color ranges, blankness, clipping, entropy, edges, mask occupancy, categorical IDs, normal validity, non-finite values, and per-channel distributions.

### Exact comparisons

Measure different-pixel fraction, MAE, RMSE, color PSNR and tiled SSIM, maximum error, first coordinate, difference bounds, ID transitions, normal angles, and optional masked regions. Non-finite mismatches stay visible and invalidate misleading aggregate metrics.

### Honest performance comparison

Summarize median, p95, p99, budget breaches, spread, and top GPU passes. Refuse A/B claims when required identities do not match.

### Model-neutral interfaces

Use 13 read-only MCP tools in a compatible host or call the same deterministic core through a JSON CLI and CI.

### Self-contained review reports

Package baseline, candidate, heatmap, causal walk, measurements, and explicit proof boundaries into one portable HTML file.

## Launch announcement

### Long version

I’m releasing **Game Debug MCP**, an open-source evidence debugger for AI-assisted game development.

AI agents are getting surprisingly good at writing game code and making editor changes. Visual debugging is still often primitive: send the model a screenshot, describe that it “looks flat,” and hope its next guess is better.

Game Debug MCP gives the agent something stronger. It reads sealed bundles of final and intermediate frame evidence—coverage, IDs, material inputs, normals, depth, motion, lighting, residency, overdraw, and timing traces. It measures those bytes deterministically, compares identity-compatible baseline and candidate frames, and walks the relevant buffers in causal order.

Instead of only saying “the images differ,” it can say: material ID matches, residency matches, albedo first diverges at a specific pixel, and final color diverges downstream. If an earlier observation is missing, it asks for that buffer rather than filling the gap with confidence.

The v0.1 MCP surface is deliberately read-only: no engine launches, no arbitrary shell commands, no caller-supplied paths. The same core is available as a JSON CLI, so it is not tied to one model vendor or even to MCP. It also keeps GPU submission, GPU completion, pixel readback, performance evidence, and human visual approval separate.

The repository includes a deterministic synthetic demo, 13 MCP tools, PNG and NumPy analysis, first-divergence workflows, identity-gated trace comparison, self-contained HTML reports, schemas, tests, and an adapter contract.

What it does not include yet is equally important: v0.1 does not ship a production engine adapter, does not initiate GPU capture, and does not pretend a metric can approve art. The next phase is connecting established engine and capture tools to this public evidence contract.

Source: https://github.com/theisegoria/game-debug-mcp

### Short version

I built **Game Debug MCP**: an open, model-neutral evidence debugger for AI game development.

It compares sealed final and intermediate frame buffers, finds the first observed divergence in causal order, rejects mismatched performance traces, and tells the agent what smallest buffer to capture next.

Read-only MCP. JSON CLI. Local analysis. No engine launch. No arbitrary commands. No fake human approval.

https://github.com/theisegoria/game-debug-mcp

## Social copy

### Compact post

“Here’s a screenshot; guess what broke” is a poor visual-debugging loop for AI.

Game Debug MCP gives agents sealed buffers, IDs, traces, exact comparisons, and causal first-divergence workflows. If evidence is missing, it asks for the smallest next capture.

Open source, engine-neutral, model-neutral, local, and read-only over MCP.

https://github.com/theisegoria/game-debug-mcp

### Developer-focused post

New open-source project: Game Debug MCP.

`wrong_material` is not one screenshot comparison. It is:

`material_id → residency → albedo → normal → roughness → ao → beauty`

The tool compares each saved boundary, reports the first divergent semantic and pixel, and downgrades confidence when an earlier observation is missing.

It also refuses performance comparisons when hardware/workload/render identity differs. MCP is read-only; non-MCP agents get the same JSON CLI.

https://github.com/theisegoria/game-debug-mcp

## Demo narration

> This demo uses generated fixtures, so it does not start a game or GPU workload. The baseline and candidate have the same material ID and residency state. When we ask Game Debug MCP to diagnose a wrong-material symptom, those first two boundaries compare equal. Albedo is the first buffer to diverge, at pixel 32,14, and the beauty buffer differs downstream. The diagnosis is therefore bounded to albedo within the captured workflow. The performance trace comparison separately reports a 3.1 millisecond median regression because its hardware, backend, workload, resolution, render scale, and settings identities match. The report keeps human visual review pending.

## FAQ copy

### Is this another MCP that controls a game editor?

No. It is the evidence layer after a change. Editor-control tools can create or modify content; Game Debug MCP analyzes saved render evidence and plans the next capture. The v0.1 MCP server has no write, execution, or arbitrary-path tool.

### Does it work with my engine?

The analysis core is engine-neutral. Today, your engine or script must export PNG/NPY semantic buffers and the public manifest. Production engine adapters are roadmap work, and the repository documents the adapter contract honestly.

### Does it work with any AI model?

Any model used through an MCP-compatible host can call the MCP tools. Models or automation without MCP can invoke the JSON CLI and consume the same structured measurements. The model itself does not need a proprietary SDK.

### Does it decide whether my game looks good?

No. It measures artifacts and localizes differences. Composition, style, readability, and overall visual approval remain human judgments. Generated reports mark human review pending.

### Can it capture a frame for me?

Not in v0.1. It returns an engine-neutral capture plan. Capture adapters should be separately authorized because engines and graphics debuggers can be powerful and occasionally disruptive.

### Why sealed bundles instead of loose screenshots?

A useful comparison needs exact identity and exact bytes. Bundles bind suite, case, set, source, workload, frame, backend, dimensions, camera, buffers, traces, receipts, hashes, and proof axes into one portable unit.

### Why both MCP and a CLI?

MCP provides discoverable tools to compatible AI hosts. JSON CLI output makes the same core available to other models, scripts, and CI. Neither interface owns the diagnosis rules.

### Is the bundle seal a security signature?

No. It detects mutation; it does not authenticate the producer. Signed receipts are future work.

## Press or directory boilerplate

Game Debug MCP is an Apache-2.0 open-source visual and performance evidence debugger for AI-assisted game development. Its local Node.js core validates sealed frame bundles, analyzes PNG and NumPy buffers, compares rendering intermediates and traces, localizes first divergence through symptom-specific causal workflows, and produces structured JSON or self-contained HTML reports. It exposes 13 read-only tools through the Model Context Protocol and the same capabilities through a JSON CLI. Version 0.1 is engine-neutral and capture-adapter-ready; it does not launch engines or GPU workloads.

## Claims to avoid until later releases

Do not market v0.1 as:

- automatic one-click capture from a named engine;
- live debugger memory access;
- a replacement for established frame debuggers or profilers;
- GPU-completion verification without a trusted adapter receipt;
- production-authenticated evidence;
- support for OpenEXR or arbitrary image formats;
- a remote multi-user service;
- autonomous art direction or visual approval; or
- proof of an optimization when identities or measurement conditions differ.

The strongest honest v0.1 claim is: **it deterministically analyzes and compares sealed saved evidence, bounds the first divergence within captured workflows, refuses known-invalid proof upgrades, and plans missing observations through model-neutral interfaces.**
