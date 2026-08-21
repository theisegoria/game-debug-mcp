import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const skipped = new Set([".git", ".game-debug", "node_modules", "coverage"]);
const extensions = new Set([".mjs", ".js", ".json", ".md", ".yml", ".yaml", ".txt"]);
const denied = [
  ["Gen", "ome", " Game"].join(""),
  ["Gen", "ome"].join(""),
  ["e", "vo_"].join(""),
  ["e", "vo."].join(""),
  ["Hem", "era"].join(""),
  ["Tri", "dent Bay"].join(""),
  ["/Users/", "benjamin", "haire"].join(""),
];
const files = [];

async function walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (skipped.has(entry.name)) continue;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) await walk(absolute);
    else if (entry.isFile() && (extensions.has(path.extname(entry.name)) || entry.name === "LICENSE")) files.push(absolute);
  }
}

await walk(root);
const findings = [];
for (const absolute of files) {
  const lines = (await readFile(absolute, "utf8")).split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const lower = lines[index].toLowerCase();
    for (const token of denied) {
      if (lower.includes(token.toLowerCase())) {
        findings.push({ file: path.relative(root, absolute), line: index + 1, token });
      }
    }
  }
}

if (findings.length) {
  process.stderr.write(`${JSON.stringify({ clean: false, findings }, null, 2)}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(`${JSON.stringify({ clean: true, files_scanned: files.length, deny_rules: denied.length })}\n`);
}
