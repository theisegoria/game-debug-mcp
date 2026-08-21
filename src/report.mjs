import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function dataUrl(media) {
  return `data:${media.mimeType};base64,${media.data.toString("base64")}`;
}

export async function generateReport(
  service,
  { baselineBundleId, candidateBundleId, symptom, outputPath, threshold } = {},
) {
  const diagnosis = await service.diagnoseVisual({
    baseline_bundle_id: baselineBundleId,
    candidate_bundle_id: candidateBundleId,
    symptom,
    threshold,
  });
  const comparison = await service.compareBuffers({
    baseline_bundle_id: baselineBundleId,
    candidate_bundle_id: candidateBundleId,
    semantic: "beauty",
    threshold,
    include_heatmap: true,
  });
  const baseline = await service.inspectBuffer(baselineBundleId, "beauty", { includePreview: true });
  const candidate = await service.inspectBuffer(candidateBundleId, "beauty", { includePreview: true });
  const baselineMedia = baseline._media?.[0];
  const candidateMedia = candidate._media?.[0];
  const heatmap = comparison.comparison.heatmap_png;
  delete baseline._media;
  delete candidate._media;
  delete comparison.comparison.heatmap_png;
  const steps = diagnosis.steps
    .map(
      (step, index) =>
        `<tr><td>${index + 1}</td><td><code>${escapeHtml(step.semantic)}</code></td><td>${escapeHtml(step.verdict)}</td><td>${escapeHtml(step.differing_pixel_fraction ?? "—")}</td></tr>`,
    )
    .join("");
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="icon" href="data:,">
  <title>Game Debug report — ${escapeHtml(symptom)}</title>
  <style>
    :root { color-scheme: dark; --bg:#0b1017; --panel:#131b26; --ink:#e9f0f7; --muted:#9eb0c2; --accent:#63d2a6; --line:#283747; }
    * { box-sizing: border-box; }
    body { margin:0; background:var(--bg); color:var(--ink); font:15px/1.55 ui-sans-serif,system-ui,sans-serif; }
    main { width:min(1180px,calc(100% - 32px)); margin:36px auto 72px; }
    h1 { font-size:clamp(28px,5vw,54px); line-height:1.02; margin:0 0 12px; letter-spacing:-.035em; }
    h2 { margin:0 0 14px; font-size:20px; }
    .eyebrow { color:var(--accent); font-weight:700; letter-spacing:.12em; text-transform:uppercase; font-size:12px; }
    .lede { color:var(--muted); max-width:780px; font-size:18px; }
    .verdict,.panel { background:var(--panel); border:1px solid var(--line); border-radius:14px; padding:20px; margin-top:22px; overflow-x:auto; }
    .verdict strong { color:var(--accent); }
    .frames { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:14px; margin-top:22px; }
    figure { margin:0; background:var(--panel); border:1px solid var(--line); border-radius:14px; overflow:hidden; }
    figure img { display:block; width:100%; aspect-ratio:1; object-fit:contain; image-rendering:auto; background:#05080c; }
    figcaption { padding:12px 14px; color:var(--muted); }
    table { width:100%; border-collapse:collapse; }
    th,td { padding:10px 12px; text-align:left; border-bottom:1px solid var(--line); }
    th { color:var(--muted); font-weight:600; }
    code { color:#a7e8d0; }
    details pre { white-space:pre-wrap; overflow-wrap:anywhere; color:#bac9d7; }
    .boundary { border-left:3px solid #f0b35a; padding-left:14px; color:var(--muted); }
    @media (max-width:760px) { .frames { grid-template-columns:1fr; } }
  </style>
</head>
<body><main>
  <div class="eyebrow">Game Debug MCP · evidence report</div>
  <h1>${escapeHtml(diagnosis.conclusion)}</h1>
  <p class="lede">Baseline <code>${escapeHtml(baselineBundleId)}</code> versus candidate <code>${escapeHtml(candidateBundleId)}</code> for <code>${escapeHtml(symptom)}</code>.</p>
  <section class="verdict"><strong>${escapeHtml(diagnosis.confidence)}</strong><br>${escapeHtml(diagnosis.next_observation ? `Next smallest observation: ${diagnosis.next_observation}` : "The captured workflow has no earlier missing observation.")}</section>
  <section class="frames">
    <figure><img alt="Baseline beauty buffer" src="${dataUrl(baselineMedia)}"><figcaption>Baseline beauty</figcaption></figure>
    <figure><img alt="Candidate beauty buffer" src="${dataUrl(candidateMedia)}"><figcaption>Candidate beauty</figcaption></figure>
    <figure><img alt="Absolute-difference heatmap" src="data:image/png;base64,${heatmap.toString("base64")}"><figcaption>Difference heatmap · brighter means larger error</figcaption></figure>
  </section>
  <section class="panel"><h2>Causal walk</h2><table><thead><tr><th>#</th><th>Observation</th><th>Verdict</th><th>Differing pixels</th></tr></thead><tbody>${steps}</tbody></table></section>
  <section class="panel"><h2>Beauty comparison</h2><p>MAE ${escapeHtml(comparison.comparison.mae)}, RMSE ${escapeHtml(comparison.comparison.rmse)}, local SSIM ${escapeHtml(comparison.comparison.local_ssim)}.</p><details><summary>Structured measurements</summary><pre>${escapeHtml(JSON.stringify({ diagnosis, comparison, baseline, candidate }, null, 2))}</pre></details></section>
  <section class="panel boundary"><strong>Proof boundary</strong><br>${escapeHtml(diagnosis.proof_boundary)} Human review status: pending.</section>
</main></body></html>`;
  const absolute = path.resolve(outputPath);
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, html, { flag: "wx" });
  return {
    report_path: absolute,
    bytes: Buffer.byteLength(html),
    first_divergence: diagnosis.first_divergence,
    human_review: "pending",
  };
}
