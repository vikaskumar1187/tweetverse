# Session 3 audit · Tweetverse 1.31.6

Local source review based on `22e536e` plus uncommitted evidence fixes. The current tests use fictional data. No new live inference, X session, public repository check, video upload or LMS submission is represented here.

## Requirement matrix

| Requirement | Source and concrete evidence | Finding |
| --- | --- | --- |
| Chrome plugin solves a task an unaided model cannot verify | [Manifest](../../manifest.json), [shelf](../../shelf.mjs), [library tools](../../agent-tools.mjs). The browser harness captures a fictional thread, reloads the shelf and checks that the agent reads the actual stored continuation. | Passed offline. The model needs tools to know this library's posts, existing tags and saved matches. Live account coverage remains unknown. |
| Multiple model calls with full previous interactions | [runCurator and conversationTurn](../../curator.mjs), [stream adapter](../../ai-stream.mjs), [browser harness](../../tests/provider-browser.cjs). The mock server records four exchanges. The test compares each actual prompt, schema and reply with the export and checks the ordered history. | Passed with a simulated provider. Each turn repeats the fixed goal and policy and includes earlier step numbers, call IDs, raw replies, purposes, actions and results or errors. Prior prompts are not nested recursively. This is a single-goal loop, not a multi-session chat. |
| Show decisions, individual tool calls and results | [traceRow](../../agent-trace.mjs), [workspace](../../curator-ui.mjs). Follow live steps expands the latest action. The browser test holds turn two open and checks turn one's result, then opens the arguments, schema and prompt. | Passed offline. Observable rationale comes from the model's stated purpose. A rejected response and an attempted tool error are labelled separately. This is not access to hidden reasoning. |
| At least three custom tools | [Seven implementations](../../agent-tools.mjs) and [example-to-tool mapping](README.md). The six-file test checks README order against every recorded action. | Seven distinct functions across the examples. The final answer is excluded. Originality relative to other students is not independently verifiable. |
| Names, described schemas and helpful errors | [Contracts and turn-specific validation](../../agent-schema.mjs), [tool preconditions](../../agent-tools.mjs), [tests](../../tests/curator.test.mjs). Invalid IDs, missing fields, invalid enums, premature completion and malformed replies are exercised. | Passed tested cases. [Retrieval](chrome-retrieve.json) records the erroneous continuation ID in turn five and the corrected root ID in turn six. |
| Simplicity | [Editable starters](../../agent-prompts.mjs), [review](../../agent-review.mjs). Choose the collection, edit a goal and run. Details are expandable. Applying changes is a separate decision. | Workflow exercised in Chromium. No independent usability or accessibility study. |
| Repository, LLM logs and short README | [Evidence index](README.md), [storage and verification](../../agent-evidence.mjs), [copy formats](../../agent-copy.mjs). The browser test compares intercepted clipboard payloads with a downloaded log after approval and reload. | Present in the local checkout. No remote or public-access verification. These working-tree changes are uncommitted. |
| Session 3 YouTube video | The root README's YouTube demonstration is labelled Session 2. | [Offline recording plan and trace viewer](recording.md) prepared. No Session 3 recording or video link found in the reviewed materials. Obtain and verify the correct link. |
| Two LMS links | A video URL and an accessible repository URL are required. | Submission unverified. No LMS access or submission attempted. Social sharing is optional. |

## Evidence boundaries

- The historical Chrome files identify version 1.31.0. [Organization](chrome-organize.json) records four model turns and three successful tool calls. [Retrieval](chrome-retrieve.json) records eight turns and six successful calls in seven attempts. They cover all seven tools together. The project describes them as OpenAI runs on fictional posts. Offline checks establish internal consistency only.
- The four older Node examples support action replay and tool mapping. They do not independently prove that full previous conversations were transmitted. No missing evidence was reconstructed.
- Transcript verification checks continuity, request metadata and agreement with recorded replies. It cannot certify authorship, model quality, whether a provider actually processed a historical request, or billing. Simulated action choices exercise the controller but do not demonstrate independent live model planning.
- The current budget guard blocks a required dollar cap because the provider adapters cannot guarantee a billing ceiling. A blank field permits uncapped use. This is a live acceptance limitation, not an assignment prerequisite.
- The historical [packaging report](offline-review.md) describes a different working tree. Its ZIP checksum and test counts are not evidence for this audit.

## Reproducible offline checks

With existing Node, Playwright and Chromium available, run from the repository root in a clean environment with no provider configuration.

| Command | Result |
| --- | --- |
| `node --test tests/*.test.mjs` | 149 passed, zero failed or skipped |
| `node tests/provider-browser.cjs --offline` | Passed with temporary Chromium extension storage, fictional X markup, simulated providers, and loopback permission in the disposable manifest. Includes fictional approval, page reload and exports. |
| `node tests/bookmark-route-browser.cjs` | Passed with a locally fulfilled fictional history page. Covers selected panels, hidden content and ambiguous views. |

The browser harness intercepts clipboard writes. Real clipboard access, real permission prompts, real X markup, paid model behavior and end-to-end submission remain unverified.
