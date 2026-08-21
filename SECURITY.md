# Security policy

Please report suspected vulnerabilities privately through GitHub's security-advisory interface rather than opening a public issue.

The v0.1 MCP surface is intentionally read-only. Tools receive stable project identifiers, not filesystem paths or shell commands. The server is bound to one real project root at process startup; `.game-debug`, evidence roots, bundle paths, and artifact components must remain beneath that root, symbolic links are rejected, source and decoded bytes are bounded, simultaneous comparison bytes are bounded, and hashes are checked before analysis.

The JSON CLI has explicit write commands (`init`, `ingest`, `demo`, and `report`) because a human or automation invokes it directly. Those commands are not exposed through MCP.

An integrity seal detects changed artifact bytes or manifest fields. Each evidence role must have a unique path, and decoded buffer or trace identity must reconcile with the containing bundle before analysis. A seal is not a signature and does not authenticate the producer. Treat untrusted evidence directories as untrusted input even when a seal validates.

Supported security fixes target the latest tagged release and the `main` branch.
