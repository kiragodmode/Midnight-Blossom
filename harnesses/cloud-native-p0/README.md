# MiniVerse Cloud native P0 synthetic harness
Source commit `0ad4578fa97a051509e147bf87b05bd5d479572e`. Copied source modules are byte-identical to verified tick checkpoint. No real account, player save, production deployment, auth or backend changes. No external dependency installation. This self-contained harness pins the named source commit; branch-only QA evidence, not a release.
**Native P0 BLOCKED / NOT RUN**, see NATIVE-STATUS.txt. Not a browser green result.

## Independent QA instructions
Use a supported modern browser and the server on the same local machine, fresh isolated browser profile without production sessions, standard browser security sandbox enabled. From this directory:
```sh
python3 -m http.server 18765 --bind 127.0.0.1
```
Open http://127.0.0.1:18765/ in that machine's browser, title “MiniVerse Cloud native P0 — synthetic only”. Allow the loopback contender popup, click Run native acceptance, keep main tab visible/foreground. Unique synthetic IndexedDB (no real account/player), native lock and same-world contender, explicit abort and duplicate-key constraint rollback, raw legacy backup, 600 paced fixed ticks ~30s, JSON queue/key serialization and approximate storage estimate, bounded 100-op pages. Actual navigation/reload verifies durable state and ambiguous same-ID tick receipt exactly once; successful run removes only its uniquely named synthetic database and session marker. Final DOM JSON is evidence. If popup blocked, separate-tab check marked blocked. If failure retains synthetic DB, never delete unrelated databases. Native quota exhaustion is intentionally not induced; no filling a device. Hidden iterations invalidate performance qualification. No native results available here.

## Separate verified host/mock benchmark
Run `node mock-growth.mjs`, no dependencies, no network, no native IDB. `MOCK-GROWTH.json` exact output.
- 600 ticks in 29,956.593ms / ~20.029Hz host mock. Mean commit 5.097ms, p95 8.682ms, p99 18.955ms, max 25.260ms, 0 >50ms. Mock clones maps, no real browser, IDB disk or handset timing.
- 602 visible operations, 600 tick markers, exactly 602 through bounded pages, one command receipt, tick 846/localRevision 601.
- 458,022 added UTF-8 serialized key+value bytes; 763.4 bytes/tick, ~916KB/min, 54.963MB/hour linear estimate at 20Hz. ~440MB/8h illustrative, not disk/quota. Tick ops 218,458 bytes, tick markers 239,564 (~52%). Actual origin size, longer identifiers and indexes/overhead may differ.
- Native P0 and compaction remain open. Never evict unacknowledged/conflicted operations or command/tick identity solely by age. Verified acknowledged contiguous checkpoint and exact receipt retention proof required before any compaction; per-tick 20Hz disk cost not measured.
