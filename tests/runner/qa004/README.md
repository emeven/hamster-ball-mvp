# QA-004 local controls

Run at repository root on ee865f1 (runtime 1e3fd51). Use Node 24 and Python 3.12 with Playwright. Set CHROMIUM_BIN to Chromium and RUNNER_PORT to an unused local port. Start the unmodified local runner on that port. Each browser run requires a **new** RUNNER_OUT. The driver connects to loopback only.

```sh
node --test tests/runner/qa004/boundaries.test.mjs
RUNNER_OUT=/tmp/q4-fresh python3 tests/runner/qa004/pair.py sample B 50 stable
node tests/runner/qa004/replay.mjs /tmp/q4-fresh/A.json
RUNNER_OUT=/tmp/q4-full python3 tests/runner/qa004/pair.py full A 220 flip500
```

- Arguments are route (sample or full), host (A or B), initial round-trip delay in milliseconds, and scenario. Two separate Chromium processes use ordered proxies and 420×640 light view. Stable dispatches page-local DOM keydown events, serial uses cross-page Playwright keyboard events, noVideo removes recording. Compare these as different input paths. stallA/stallB block one thread for 330 ms before A1/B2. delay defers only A1 transport by 245 ms. These positive controls can exit nonzero under the unchanged clean-run expectations.
- flip500/flip600 change both links at the first observed 36.35/72.35 s threshold. drop disconnects B during play. reverse uses two additional A edges and restores B four seconds ahead of A. Position is a supplemental estimate based on snapshot distance plus current speed over the extrapolation interval. Keep results separate from the fixed-time route.
- Read A/B JSON and run.json even on failure. Local times are per page. Use game timestamps for cross-page comparisons. An extended crouch can receive buffered. Inspect the authoritative extend event. A failed or incomplete session cannot count as a pass.
- Replay reads A.json and its sibling B.json. Compare the unmodified effective-input hit times and identifiers first. Edits are single or joint counterfactual inputs. The historical time inserted into a new run is a sensitivity check only. The tool uses shared physics, so verify geometry independently.
- Keep captures private. Recordings can contain short-lived local room codes. Do not commit raw outputs.
