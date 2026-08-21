# Contributing

Contributions are welcome, especially engine adapters, semantic-buffer conventions, deterministic analyzers, adversarial fixtures, and documentation.

Before opening a pull request:

1. Keep the analysis core engine-neutral and model-neutral.
2. Do not add arbitrary command execution or caller-supplied paths to MCP tools.
3. Keep capture adapters separate from the read-only analyzer.
4. Add a counterexample test for every diagnosis rule.
5. Run `npm run check` on Node.js 20 or newer.
6. State the evidence boundary: static, CPU, GPU submission, GPU completion, pixels, performance, and human review are different claims.

For a new adapter, follow [docs/ADAPTERS.md](docs/ADAPTERS.md). For a new semantic, document units, encoding, valid range, stable identity requirements, and a synthetic positive and negative fixture.
