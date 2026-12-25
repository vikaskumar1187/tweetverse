# Assignment 3 verification · Tweetverse 1.31.5

The agent answers a question a standalone model cannot verify. Which of my saved posts belongs under an existing topic, and can I find it again from its parent category? Tweetverse looks up local records, follows stored thread parts and validates IDs. Only an approved action changes the library.

| Requirement | Evidence and checks |
| --- | --- |
| Repeated model calls with all prior exchanges | [Loop](../../curator.mjs) sends the goal, instructions and ordered history on every turn. [Tests](../../tests/curator.test.mjs) compare each prior response and result against the Chrome exports, including a failed lookup. |
| Visible decisions and tool results | [Activity view](../../agent-trace.mjs) shows the stated purpose, arguments, results, errors, model reply, schemas and full prompt. Follow live steps expands the latest action. The [browser test](../../tests/provider-browser.cjs) holds turn two open while checking the first result is visible. |
| Three or more custom tools | Seven [local tools](../../agent-tools.mjs) appear across the [two Chrome exports](README.md). The final answer is not counted as a tool. |
| Clear names, schemas and errors | [Contracts](../../agent-schema.mjs) specify required fields and allowed actions per turn. Tests reject invalid filters, missing arguments and premature completion. In [retrieval](chrome-retrieve.json), turns five and six show an invalid reply ID followed by a successful corrected call. |
| Keep it simple | Choose a collection and editable starter, then Run agent. Technical details expand on demand. [Review](../../agent-review.mjs) handles approved changes separately. Ease of use is a design judgment. |
| Repository and LLM logs | [Evidence index](README.md) links each JSON export and lists its tools. [Evidence storage](../../agent-evidence.mjs) checks transcript continuity, not recommendation quality. |
| YouTube and LMS | Owner records the live plugin and submits the video and repository links. Submission is not verified here. Social sharing is optional. |

Run `node --test tests/*.test.mjs` from the repository root. With Playwright and Chromium installed, run `node tests/provider-browser.cjs`. Browser automation uses fictional markup and simulated providers. The archived Chrome exports used real OpenAI calls on fictional posts before this refactor. They are not fresh calls from this release. No personal bookmarks are included.
