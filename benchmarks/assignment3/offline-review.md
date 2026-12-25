# Tweetverse 1.31.6 · Offline acceptance review

Local working tree based on 3ce63bd. No live X or model calls, personal content, real browser profiles, publication or LMS activity. Tests used fictional records, public synthetic example logs already in this repository, mocked browser boundaries and local simulated providers. Earlier OpenAI examples are historical evidence only.

## Requirement-by-requirement matrix

| Requirement | Offline finding | Evidence and remaining checks |
| --- | --- | --- |
| Working Chrome extension | Passed in isolated Chromium | [Browser harness](../../tests/provider-browser.cjs) loaded the extracted manifest, captured fictional markup, saved a thread with notes, searched My Feed and reloaded. Real active-tab injection and permission prompts remain unverified. |
| Task requiring information outside the model | Passed with fixtures | Local searches, thread continuation lookup, saved matches, taxonomy lookup and pending reading lists in [agent tools](../../agent-tools.mjs). No claim of complete X coverage. |
| Repeated LLM calls with full context | Passed with simulated model and historical replay | [Loop](../../curator.mjs) sends instructions, goal and prior exchanges. [Tests](../../tests/curator.test.mjs) check raw responses and tool results, including errors. Browser check compares the downloaded transcript with prior calls. No fresh provider inference. |
| Show tool selection and results | Passed with fixtures | The harness pauses turn two to check turn one's open result. It expands arguments, schema and prior prompt. [Trace](../../agent-trace.mjs) presents the stated purpose and observable decisions, not private model reasoning. |
| At least three custom tools | Seven implemented | [Tool mapping and examples](README.md). Search by text, search by classification, inspect stored thread, check saved matches, extract links, read hierarchy, propose reading list. Finish is separate. Uniqueness across other students cannot be verified. |
| Named contracts and useful errors | Passed tested cases | [Schemas](../../agent-schema.mjs) and [tests](../../tests/curator.test.mjs) cover missing fields on all seven, invalid IDs, enum values, prerequisites and error recovery. This does not prove all provider output is accurate. |
| Simple user experience | Functional checks passed | Editable starters, custom drafts, model switching, follow mode and opt-in changes. Readability, accessibility and recording quality need human review. |
| GitHub code, logs and example README | Existing local evidence checked | [Index](README.md) and public fictional transcript replay. Copy and download agree in the harness. Clipboard writes intercepted. Updated release is local and uncommitted. No remote verification or publication. |
| YouTube video and two LMS links | Pending owner | No recording, upload or submission attempted. Social sharing is optional. |

## Findings and limits

1. **Spending guard**. A ten-turn ceiling does not bound charges. The [guard](../../agent-budget.mjs) rejects any required dollar ceiling before requesting provider access or dispatching a model request. This includes $0.10 and zero. No adapter currently has a verified all-in billing guarantee. **Blank allows uncapped spending.** Do not run a paid acceptance test under a required cap by clearing the field.
2. **Rate uncertainty**. The bundled short-context rates are estimates. The owner supplied Luna input/output rates of $0.10/$0.50 per million tokens for short context and $0.20/$0.75 for long context. These were not independently verified offline. Context tier, cache writes and reads, pricing changes, service tier, encoding, schema and message overhead, repeated history, retries and incomplete usage can change the bill. OpenAI curation requests now specify at most 2,000 completion tokens per request through the shared request builder. That setting is not a monetary guarantee. A future enforceable cap must cover every attempt and these costs even after disconnects. Missing usage on failed calls now prevents a partial total being shown as a complete price. See [regressions](../../tests/offline-guards.test.mjs).
3. **Bookmark refresh**. The reader previously reclassified a foreground timeout as sign-in required. [Reader](../../x-reader.mjs) now distinguishes explicit login evidence, missing identity, empty/stalled timeline and account change. It recognizes a profile marker wrapped by or containing a same-origin profile link. Missing identity during pagination is an interruption, not a login verdict. Fixtures cover foreground recovery and failure. No real account was connected or sync setting changed. The exact cause on installed 1.31.0 and the current X DOM remain unverified.
4. **Approval and evidence**. Disposable extension storage retained the fictional topic after approval and recorded the decision in history. A second account's bookmark stayed unchanged. Tests cover invalid and repeated decisions, cancellation, injected instructions and unsupported filters. They cannot prove general model safety, semantic accuracy or production latency. The saved-match tool intentionally compares candidates with My Feed and may return matching IDs outside the visible selection. Review exported content before sharing.
5. **Providers**. Simulations covered pairing failure/success, model discovery and switching, local/custom providers, key export preview, plain and encrypted restore tests and split streams. No actual credentials, remote connectivity, provider billing, real Terminal approval or real profile migration were tested.

## Reproduction and package

Run from the repository root with installed Node, Python 3, Playwright and Chromium. Use a clean process environment and no live provider configuration. No dependency installation is required in the tested setup.

- `node --test tests/*.test.mjs` passed 132 tests, zero failures or skips.
- `node tests/provider-browser.cjs --offline` uses disposable Chromium extension storage and simulated servers. The source harness grants loopback in its disposable manifest only.
- `node tests/provider-browser.cjs --memory-only` separately substitutes a Map and intentionally skips approval.
- `python3 tests/package-offline.py --browser` verifies the existing ZIP and runs the full approval harness against extracted, unchanged files. Loopback permission responses are simulated for that run. Set NODE_PATH to the installed Playwright module directory if needed. Use `--build` only to create an absent ZIP.
- Browser runs exercise 44 simulated local requests plus intercepted companion routes. They are not live model runs. A page reload in a disposable profile is not an OS restart.
- `Tweetverse-Chrome-v1.31.6.zip` contains 50 explicitly listed runtime files including companion source and fictional comparison fixtures. The verifier checks exact membership, CRC and extracted contents. It excludes handoff notes, credentials, databases, logs, test harnesses, documentation and repository metadata. The ZIP is ignored by Git.

SHA-256: `018c5ddc76d00d76cfe322f4b88af4a8458ff70534a7d5df0b80d6f8a07e9ca8`

**Readiness**. Ready for offline review. Live sign-in, successful real bookmark collection, a verified spend ceiling and genuine live inference on this release remain open. No live acceptance or publication is implied.
