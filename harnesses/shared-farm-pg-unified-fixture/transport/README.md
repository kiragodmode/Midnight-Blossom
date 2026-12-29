# Shared Farm HTTPS entry seam (source only)
In-process Fetch handler; no server, live origin, account or credentials configured. Fixed HTTPS route and exact origin CORS, no wildcard/cookies, explicit allowed headers, streaming max 16 KiB body; proof and bearer only in headers. The actual command/control/sync constructors must remain production-gated; the runtime eligibility callback also fails closed. Error/commit shapes owned by service, actual full wire schema validation must run at integration boundaries. Tests use dummy services and Fetch API, no socket/network/browser. Do not deploy until qualified kernel, disposable native SQL, auth/session and end-to-end UI gating. No activity or state recorded by this adapter.

Ratified REV7 exact request/control/command/sync schemas are pinned by SHA-256.
Narrow fail-closed evaluator supports only the used schema keywords; no
coercion or unsupported keywords, plus request and response correlation.
Nine mock HTTP groups and reference differential across all staged wire
fixtures, each tested unchanged, with an extra unknown property, and without
protocolVersion. This is not a general JSON Schema implementation or a
qualified endpoint; production qualification, independent full-validator
crosscheck, actual trusted auth and native PostgreSQL remain HOLD.
