# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
- 2026-12-27 · 在不改品牌、路径、权限流程、导出和既有功能的前提下，为录制工具补上真实录制与本地试听（可试听、暂停、清除），并确保结束或离开页面时释放摄像头与麦克风。 — owner's words: "仅按指定版本原文件做下述小范围修复。保留原品牌、语言、页面路径、内链、SEO、无障碍、登录、定价、支付、权益、数据、统计、API、安全头及既有功能。…补齐录制结果和本地试听，离开工具释放设备" — examples, not rules: 保留拒权错误; 倒计时可取消; 单独的无声演示; 真实画幅 — why: 操作者要求只做小范围修复，保留站点原有行为与配置，只补缺失的录制结果、试听与设备释放。 (from owner)
- 2026-12-27 · 在修复本次预览问题时只做小范围修复，不动部署、后台配置、品牌、定价、权限策略及其他工具。 — owner's words: "仅按指定版本原文件做下述小范围修复。保留原品牌、语言、页面路径、内链、SEO、无障碍、登录、定价、支付、权益、数据、统计、API、安全头及既有功能。" — examples, not rules: 三秒倒计时、取消与暂停; 五秒回放 — why: 操作者要求这次只修当前预览的录制、摄像头和麦克风工具的相关缺陷。 (from owner)
- 2026-12-27 · 该站保留现行权限策略和三秒倒计时、取消与暂停等既有录制流程，只修录制、摄像头和麦克风三个工具的指定位错处。 — owner's words: "保留现行权限策略和其他工具。 修复拒绝摄像头后误显直播、录屏操作位置和麦克风回放" — examples, not rules: 三秒倒计时; 录屏操作位置; 麦克风回放 — why: 运营者要求在保留既有功能与品牌的前提下只做小范围修复。 (from owner)
- 2026-12-25 · POST /api/_site/events must actually persist non-probe events into the D1 shipsite_events table (columns id, name, path, props, occurred_at, sid) instead of acknowledging and dropping them, keeping the {ok:true, received — owner's words: "Fix only the broken POST /api/_site/events persistence. Today backend/events.mjs acknowledges events and drops them without writing D1, so shipsite_events stays empty forever even though the browser sends valid page_view events. Persist non-probe events into the existing shipsite_events table with columns (id, name, path, props, occurred_at, sid) as the prepared files do, pass env into handleEvent" — examples, not rules: shipsite_events stays empty; keep response {ok:true, received} that the kit reads; Do not change analytics tags, consent, checkout or other routes — why: backend/events.mjs acknowledged valid page_view events but never wrote them, leaving shipsite_events empty forever. (from owner)
- 2026-12-25 · On this site, only wire the sign-in, payment and worker/D1 configuration the operator specified; create no new pages and leave pricing unchanged. — owner's words: "never create pages or change pricing, and set the verified isolated preview and production D1 bindings and worker-first API handling in wrangler.toml." — examples, not rules: never create pages; change pricing — why: The change is a wiring and configuration pass, not a content or pricing change. (from owner)

## Never do
_(none yet)_

## Product decisions
_(none yet)_

## Open issues
- 2026-12-27 · QA keeps finding: real-use-run:webcam-recorder: the tool showed its error state 0.6 s after the start with its inputs ("No camera found. Check that one is connected, then try again — or run the Webcam Test to see what yo — why: it blocked 11 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 11×] (from run_57e7633d-d5f-infra-qa)
- 2026-12-27 · QA keeps finding: real-use-regressed:webcam-recorder:run: the live version's real-use run of this tool passed and this change fails it. Put that run back. — why: it blocked 6 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 6×] (from run_57e7633d-d5f-infra-qa)
- 2026-12-27 · QA keeps finding: build-gate:/:tool-sample-regressed:webcam-test/capture-frame: the previous version passed this acceptance sample and this build fails it (contains: expected output to include Capture a frame; saw: Live  — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_57e7633d-d5f-infra-qa)
- 2026-12-27 · QA keeps finding: build-gate:/:tool-sample-regressed:webcam-test/release-on-leave: the previous version passed this acceptance sample and this build fails it (contains: expected output to include Camera released; saw: Li — why: it blocked 3 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 3×] (from run_57e7633d-d5f-infra-qa)
- 2026-12-27 · QA keeps finding: build-gate:/microphone-test/:rendered-layout:desktop-1440 A section is named by a heading in another section because both titles have the same ID. Give each heading its own ID and point its section’s ar — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_57e7633d-d5f-infra-qa)
- 2026-12-27 · QA keeps finding: route-4:jtbd-e2e-failed:tool-spec:webcam-recorder:sample:preview-and-record:acceptance_failed:webcam-recorder:preview-and-record: click "[data-action=record]": nothing on the page matches it, 10 s after — why: it blocked 6 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 6×] (from run_24ed282a-b5b)
- 2026-12-27 · webcam-recorder/webcam-test/mic-test acceptance: error samples (recover-*) get their failure ONLY from the tool's own data-tool-input given values (camera:"first"/"default", microphone:"none") — QA's probe injects NO get — why: Read of .shipsite/qa/scripts-*/tool-sample-probe.generated.mjs (lines 125-200 binding, 372-374 mic-denied-fallback, 648 error-skip, 266 error verdict) and lib/site-config.json toolSpecs samples; QA transcripts show given binds succeed yet no error occurs. (from run_2b809aab-4b5)
- 2026-12-27 · QA keeps finding: build-gate:/:tool-sample-failing:webcam-recorder/recover-denied-permission: the built tool does not give what this acceptance sample expects (expected state error, observed none) — the tool shows "click — why: it blocked 4 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 6×] (from run_1f9f1471-075-infra-qa)
- 2026-12-27 · QA keeps finding: build-gate:/:tool-sample-failing:webcam-test/recover-busy-camera: the built tool does not give what this acceptance sample expects (expected state error, observed none) — the tool shows "clicked <button — why: it blocked 4 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 4×] (from run_1f9f1471-075-infra-qa)
- 2026-12-27 · QA keeps finding: build-gate:/:tool-sample-failing:microphone-test/live-meter: the built tool does not give what this acceptance sample expects (contains: expected output to include Input level; saw: 0% Idle The test run — why: it blocked 4 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 4×] (from run_1f9f1471-075-infra-qa)
- 2026-12-27 · QA keeps finding: build-gate:/:tool-sample-failing:microphone-test/record-and-replay-sample: the built tool does not give what this acceptance sample expects (click "[data-action=record-sample]": nothing on the page matc — why: it blocked 4 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 4×] (from run_1f9f1471-075-infra-qa)
- 2026-12-25 · QA keeps finding: route-4:jtbd-e2e-failed:tool-spec:webcam-recorder:sample:preview-and-record:acceptance_failed:webcam-recorder:preview-and-record: camera_preview_not_ready: no live camera device frame — why: it blocked 4 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 4×] (from run_5d477e40-d82)
- 2026-12-25 · QA keeps finding: site-outcome:unreachable: / did not open (navigation timeout) — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_96e05e67-162-infra-qa)

## Lessons
_(none yet)_
