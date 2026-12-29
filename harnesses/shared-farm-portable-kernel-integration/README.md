# MiniVerse Shared Farm actual portable-kernel integration (SOURCE ONLY)
Contract f7f83fea0b81af23217c3999a51cad3c11b957a5 REV7. Exact Atlas d168031541cf3a011e5bcdd31a4e8ccd3b2dd019 core.js and Will c3c72d9b9e8de2f826b318c9346836449466aff8 agriculture index.mjs. Both exact byte SHA-256 pins are enforced before import. This is a synthetic server reference, not a production server or migration.

The server no longer implements a handwritten simulation switch or increments commandRevision a second time. The trusted reference derives actor from the exclusive lease and passes the frozen actor/tick/event sequence to the pinned core. The actual core and registered Agriculture module supply all command receipts and tick transitions; the server independently validates output, snapshot revisions, unchanged rejected state, namespace boundaries and archives exact receipts before publication. Storage revision and event archive remain server-owned. Existing strict session/fencing, bounded catchup and rollback semantics are retained.

Three previously divergent rejection codes now come from the one authoritative reducer. No existing production receipt is replayed or rewritten; migration remains gated.

Run:
- node test-shared-farm.mjs
- python validate-wire.py
- node test-portable-integration.mjs

**HOLD:** known peer core omission of reducer eventSequence means checkKernelReadiness returns qualified=false. Required Agriculture module is pinned and always passed by this adapter; direct peer export can still omit modules so Atlas must make this fail closed too. ProductionAuthorized is always false; this harness cannot connect to a live database. No real PG race, auth/JWT, browser, native device, pool or release proof. 
