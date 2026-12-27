# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
- 2026-12-25 · POST /api/_site/events must actually persist non-probe events into the D1 shipsite_events table (columns id, name, path, props, occurred_at, sid) instead of acknowledging and dropping them, keeping the {ok:true, received — owner's words: "Fix only the broken POST /api/_site/events persistence. Today backend/events.mjs acknowledges events and drops them without writing D1, so shipsite_events stays empty forever even though the browser sends valid page_view events. Persist non-probe events into the existing shipsite_events table with columns (id, name, path, props, occurred_at, sid) as the prepared files do, pass env into handleEvent" — examples, not rules: shipsite_events stays empty; keep response {ok:true, received} that the kit reads; Do not change analytics tags, consent, checkout or other routes — why: backend/events.mjs acknowledged valid page_view events but never wrote them, leaving shipsite_events empty forever. (from owner)
- 2026-12-25 · On this site, only wire the sign-in, payment and worker/D1 configuration the operator specified; create no new pages and leave pricing unchanged. — owner's words: "never create pages or change pricing, and set the verified isolated preview and production D1 bindings and worker-first API handling in wrangler.toml." — examples, not rules: never create pages; change pricing — why: The change is a wiring and configuration pass, not a content or pricing change. (from owner)

## Never do
_(none yet)_

## Product decisions
_(none yet)_

## Open issues
- 2026-12-27 · QA keeps finding: route-4:jtbd-e2e-failed:tool-spec:webcam-recorder:sample:preview-and-record:acceptance_failed:webcam-recorder:preview-and-record: click "[data-action=record]": nothing on the page matches it, 10 s after — why: it blocked 5 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 5×] (from run_1f9f1471-075-infra-qa)
- 2026-12-27 · QA keeps finding: real-use-run:webcam-recorder: the tool showed its error state 0.6 s after the start with its inputs ("No camera found. Check that one is connected, then try again — or run the Webcam Test to see what yo — why: it blocked 7 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 7×] (from run_1f9f1471-075-infra-qa)
- 2026-12-27 · QA keeps finding: real-use-regressed:webcam-recorder:run: the live version's real-use run of this tool passed and this change fails it. Put that run back. — why: it blocked 5 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 5×] (from run_1f9f1471-075-infra-qa)
- 2026-12-27 · QA keeps finding: build-gate:/:tool-sample-regressed:webcam-test/release-on-leave: the previous version passed this acceptance sample and this build fails it (contains: expected output to include Camera released; saw: Li — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_1f9f1471-075-infra-qa)
- 2026-12-27 · QA keeps finding: build-gate:/:tool-sample-failing:webcam-recorder/recover-denied-permission: the built tool does not give what this acceptance sample expects (expected state error, observed none) — the tool shows "click — why: it blocked 4 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 6×] (from run_1f9f1471-075-infra-qa)
- 2026-12-27 · QA keeps finding: build-gate:/:tool-sample-failing:webcam-test/recover-busy-camera: the built tool does not give what this acceptance sample expects (expected state error, observed none) — the tool shows "clicked <button — why: it blocked 4 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 4×] (from run_1f9f1471-075-infra-qa)
- 2026-12-27 · QA keeps finding: build-gate:/:tool-sample-failing:microphone-test/live-meter: the built tool does not give what this acceptance sample expects (contains: expected output to include Input level; saw: 0% Idle The test run — why: it blocked 4 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 4×] (from run_1f9f1471-075-infra-qa)
- 2026-12-27 · QA keeps finding: build-gate:/:tool-sample-failing:microphone-test/record-and-replay-sample: the built tool does not give what this acceptance sample expects (click "[data-action=record-sample]": nothing on the page matc — why: it blocked 4 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 4×] (from run_1f9f1471-075-infra-qa)
- 2026-12-25 · QA keeps finding: route-4:jtbd-e2e-failed:tool-spec:webcam-recorder:sample:preview-and-record:acceptance_failed:webcam-recorder:preview-and-record: camera_preview_not_ready: no live camera device frame — why: it blocked 4 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 4×] (from run_5d477e40-d82)
- 2026-12-25 · QA keeps finding: site-outcome:unreachable: / did not open (navigation timeout) — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_96e05e67-162-infra-qa)

## Lessons
_(none yet)_
