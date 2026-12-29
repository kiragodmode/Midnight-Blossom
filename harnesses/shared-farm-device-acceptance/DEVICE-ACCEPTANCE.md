# MiniVerse Shared Farm v0.2.1 — real-device acceptance
Owner-approved sprint 29 Dec 22:21:14–23:21:14 WIB. Contract f7f83fea0b81af23217c3999a51cad3c11b957a5. This checklist is a test protocol, not evidence that any test ran.

## Gate before contacting the player
- Exact pinned Core/Will/Orin/Vesper/Cloud build and reproducible test records; portable kernel context qualification true, required module registration fail-closed, strict wire/renderer integration pass.
- Actual PostgreSQL 17 disposable tests passed: lock waits/race, RLS, role grants, pool scope reset, CAS and rollback, archive, heartbeat, clock catch-up. Real verified JWT auth-session and proof binding tested against a segregated candidate.
- Staging service has an HTTPS URL, restricted to the approved account/test world. No production account data is accessed by assistants; users sign in themselves in each browser. An isolated fresh test world ID and generation; no importing or changing the real farm. No new paid service or public player data.
- Approved staging schema/deployment, explicit old-writer barrier only for later migration. No privileged secret in any browser or repo. Production remains 0.0.3 until gates and owner-approved release.
- Record route/build SHA, database/service environment, actor test IDs (not account tokens), device type/OS/browser, WIB execution time and network conditions. Use only synthetic farm state. Do not request passwords or screenshots of credentials.

## Real two-device steps
| ID | Device A (PC) | Device B (phone) | Expected proof |
|---|---|---|---|
| D01 | Sign in using approved account, open test world; choose Ren | Sign in independently with same account, open test world | Two sessions distinct; B offered Calla only; no global character overwrite |
| D02 | Keep Ren active | Choose Calla | Each device shows own controls and both avatars; other marked remote |
| D03 | Move Ren to known tile | Move Calla to different tile | Both show both positions after authoritative sync; same event sequence and tick; exact state hashes |
| D04 | Plant a selected empty tile | Attempt planting same tile at nearly same time | One accepted, other typed rejection, one seed deducted; duplicate receipt exact; no double economy |
| D05 | Water crop | Continue rendering, then harvest only at ready | Confirmed tick growth, one harvest, shared inventory/coins |
| D06 | Disable network for over lease expiry | Continue movement and heartbeat | A becomes read-only and cannot write; B stays authorized; reconnect cannot silently resurrect stale lease; old sent command resolves once |
| D07 | Reload while offline or after losing receipt | Continue current activity | A preserves exact pending envelope, no new client ID or duplicate action; valid resume or explicit claim as allowed |
| D08 | Release Ren or close after lease expiry | Verify room remains active with Calla | Ren becomes available only after authoritative release/expiry; third competing session cannot claim occupied slot |
| D09 | Reopen candidate and select Ren | Refresh Calla | State persisted under same test world/generation; consistent shared event sequence, no stale restore or invented receipt |
| D10 | View current count/latency | Same | Capture p50/p95 command ACK/sync latency, actual bytes, DB/edge requests, errors, device frame performance. Do not extrapolate a single test to production capacity |

## Pass rule
Every D01–D09 must be actual two physical devices with separately authenticated session evidence. D10 reports measured values, no arbitrary promise. Browser emulation, single-computer tabs or synthetic transport are explicitly separate evidence; no claim of a real device pass from them. Record one immutable test result per ID, include exact result hashes and timestamps, redacted from secrets. If a device fails, hold release and preserve current player save.
