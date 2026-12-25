# Tweetverse 1.31.6

A personal X knowledge library for collecting, organizing and rediscovering posts and bookmarks. See the [product vision and change review](PRODUCT-VISION.md).

## Assignment 3 · Personal research agent

[Account Catch-up · setup, tool contracts and offline demo](benchmarks/assignment3/catchup.md) defaults to cached My accounts posts for the selected accounts and time window. Live X is opt-in. The chosen model still receives the prompt and evidence. It runs separately from local curation and bookmark sync.

[Current Session 3 audit](benchmarks/assignment3/verification.md) · [Earlier packaging review](benchmarks/assignment3/offline-review.md)

**Spending limits**. A blank field allows an uncapped run. Entering a required USD ceiling blocks dispatch because no current provider adapter verifies an all-in billing bound. The ten-turn limit and 2,000-token OpenAI output limit per curation request control workload only. Displayed costs are estimates.

Open **Curate with AI** from the shelf. Start with the current collection or choose **Organize my saved bookmarks**. The agent searches stored posts, reads threads, checks saved matches and suggests topics or a reading list. You choose which changes to apply. Search by an account category and a parent topic to rediscover saved posts even when their text lacks those words.

Choose a **Starter prompt**, edit it, or select **Write my own**. Research offers useful posts, reading lists, GitHub resources, duplicate checks and topic suggestions. **Organize my saved bookmarks** switches to two prompts for untagged bookmarks with existing topic paths. Switching prompts keeps edits until you close the dialog. **Reset prompt** discards edits to just the selected prompt after confirmation. Only **Run agent** submits the goal.

Enable **Follow live steps** before running to expand each new action as it arrives. The activity view shows the model’s stated purpose, tool arguments, result or error, available schemas and prior turns. [Assignment checklist and verification](benchmarks/assignment3/verification.md).

The extension validates one action per model turn and sends the full conversation and tool results into the next turn. Expand a step to inspect the request and response. **Run history & evidence** keeps past runs locally. **Export agent log** downloads JSON. Review it before sharing because it can include private posts. Cloud models receive the goal and tool results. Curation itself makes no X requests.

[Assignment 3 evidence, tools and results](benchmarks/assignment3/README.md) · [Product requirements](benchmarks/assignment3/requirements.md)

## AI Providers

Open **AI Providers → Connections**. Saved installations reopen at Models. Use **Add provider** to switch connection type.

| Connection | Setup |
|---|---|
| Local server | Start Ollama with a model installed and select Load models. The preset address is http://localhost:11434. No API key or pairing required. |
| Custom provider | Enter the API base, for example http://127.0.0.1:1234/v1 for local LM Studio. Choose a name and enter the provider’s own key for HTTPS servers. Local keys are optional. |
| Direct API key | Select OpenAI, Gemini or OpenRouter. A browser-stored key works independently of the companion. |
| Use keys from your Mac | Start the companion from a shell with your provider environment variables and TWEETVERSE_AI_BRIDGE_TOKEN. Pair this browser once with the separate token. Check Mac environment requests only three presence flags. It cannot validate billing or model access. |

**Load models** reads the server list. Select a model, check **Use as default** and choose **Test & save**. If a server cannot list models, enter a custom ID and test it directly. For Ollama origin errors, allow the specific installed extension origin in OLLAMA_ORIGINS and restart the server. The extension ID appears under chrome://extensions in developer mode.

**More models** searches saved targets and cached catalogues in Analyze, Chat, Suggest topic, Curate with AI and both Compare selectors. Switching here leaves the default unchanged. A model can be listed but still fail a particular task. Choose Refresh models in setup after installing or removing local models. When switching providers, the new provider receives the data for that action, including recent chat context where relevant.

Custom servers must implement OpenAI-compatible GET /models and streaming POST /chat/completions for discovery and chat respectively. Discovery is optional with a manual model ID. Models must follow the JSON instructions. Enter a base path including the API version, without the endpoint. Cross-origin HTTPS servers that accept browser requests work directly. If one blocks browser access, run `node allow-provider.mjs https://your-provider.example` with the actual host from the unpacked folder. This adds just that host to the optional permissions. Reload the extension and allow the prompt on connection. No wildcard access is added. The helper is only needed for that installation and host.

For an offline browser check with Playwright and its Chromium installed, run `node tests/provider-browser.cjs`. The test creates a disposable extension copy with loopback access for simulated servers and uses a separate browser profile.

Before uninstalling, open **AI Providers → Import & export → Export as**. Choose Encrypted JSON or Plain JSON and download it. Save the file outside the extension folder. Select it in the restore area, unlock it, verify the model count and default, then choose **Cancel**. Keep the password separately.

After reinstalling, choose **AI Providers → Restore AI settings from a backup**. Choose the same format under **Restore from**, select your file, unlock it if prompted and choose **Restore AI settings**. Check Connections for local variables and grant any requested Chrome permissions when connecting. Older plain JSON without credentials requires re-pairing and re-entering direct keys on a fresh installation.

Run `node companion/server.mjs` in the repository with your existing environment variables. Restart an older companion to enable the status check. Open **AI Providers → Connections**. If prompted, pair the browser once using TWEETVERSE_AI_BRIDGE_TOKEN. A paired installation checks only the presence of supported variables. Choose **Use OpenAI** to select an environment model. **Test & save** verifies the model with a small provider request which may be billed.

**Models** reopens your saved default. Select **Load models** to fetch an available list or **Refresh models** to update it. Pick a model, choose **Use as default** if needed, then **Test & save**. A successful standalone **Test connection** changes the main action to **Save changes**. Renaming or changing defaults reuses the successful test. Changing the model, provider, credential source, browser key or local endpoint requires verification. The last test time describes a past result. Use **Test again** after rotating a system key or changing access at your provider.

**Import & export** restores files and offers two backup formats.

| Download | Browser API keys and pairing token | System environment keys |
|---|---|---|
| Plain JSON | Readable by anyone with the file, requires confirmation | Included after Terminal approval |
| Encrypted JSON | Included under your backup password | Included after Terminal approval |

Keep private backups out of Git and shared folders. For Mac keys restart node companion/server.mjs in Terminal and type EXPORT when prompted during backup. Restored models use browser keys directly. Older backups still require their original variables. Update pairing if that companion has a different token.

## Assignment — Session 2 measured results

Measured on 19 December 2026 (IST) using six identical synthetic tweet-analysis fixtures with two OpenAI models. Streaming, JSON schema validation, one validation retry and topic resolution are implemented. Both models returned valid JSON on every request stage.

| Model | Task success | First-pass valid JSON | Final valid JSON | Median first output | Median latency | Estimated total cost (USD) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| gpt-6-luna | 4/6 (66.7%) | 7/7 (100%) | 7/7 (100%) | 1,067 ms | 1,867 ms | $0.0006871 |
| gpt-6.3-astra | 5/6 (83.3%) | 8/8 (100%) | 8/8 (100%) | 1,654 ms | 3,988 ms | $0.062760 |

Task success is evaluated against the predefined expected topic and response quality. Latencies are medians and costs are usage-based estimates. No validation retry was needed in this live run.

- [Full benchmark report and task-level evaluation](benchmarks/session-2/session-2-results.md)
- [Original JSON evidence — exact inputs, outputs, timings and usage](benchmarks/session-2/session-2-evidence.json)
- [Reproduce the benchmark and choose models/providers](benchmarks/session-2/README.md)
- [Session 2 YouTube demonstration](https://youtu.be/5M88pOBtVx8)

## Install

1. Extract the ZIP, visit `chrome://extensions`, and enable **Developer mode**.
2. Choose **Load unpacked** and select the `tweetverse` folder.
3. Pin Tweetverse, then choose **Open shelf**. Add people by X handle and select **Refresh inbox**.

## Everyday use

| View | Use it for |
| --- | --- |
| Inbox | Manually refresh recent posts by selected accounts. Like a post to put it in My Feed or Skip it to clear the inbox. |
| My Feed | Search posts and notes, filter by author or topic, expand posts inline, or export the filtered collection. |
| X Bookmarks | Collect bookmarks from your signed-in X page, analyze and assign topics, or explicitly remove bookmarks on X. |
| Skipped and Archive | Recover skipped or archived content. |

Open any individual X post and use the extension popup to save it with the replies or continuations you select. In a feed card, **Conversation → Find visible continuations** collects later rendered posts by the same author as suggestions. Their exact reply relationships are unavailable to this browser capture, so choose the continuations manually through the popup when exact grouping matters.

## Refresh without setup

Open Inbox, leave Source on **Browser**, and click **Refresh inbox**. Grant X site access when prompted. Tweetverse uses the selected account, category, date range, and maximum to collect posts as it scrolls through the timeline. The browser reader stops at your limit, repeated empty batches, or its per-account scroll cap. X may require sign-in. This works without a companion or app token and is limited to what X renders.

The Inbox range also filters the posts already collected. Selecting a longer range does not guarantee that X serves older posts. **See X API setup** explains the optional advanced history requirements.

**Refresh results** shows what each account returned. If X asks for sign-in, use **Sign in to X**, then **Retry failed sources**. Successful sources and previously collected posts are retained. Advanced setup is shown when using the X API refresh or opening X name search. Review X API access and billing before using these options.

## Reading posts and threads

Long posts expand and collapse directly in the feed. Full text already cached locally requires no network request. Truncated posts show an inline loading indicator while the original post is read. If X still exposes only an excerpt, the card provides Retry and Open on X. Saved threads expand under the original post, with optional continuation discovery. AI analysis and topic actions remain on the card.

## Everyday synchronization

X Home reads the personalized timeline X renders for the signed-in browser account. My accounts reads the accounts you curate locally, and X Bookmarks loads the signed-in bookmark collection. Choose Connect and enable sync once, or start with Enable automatic sync for public profiles. Automatic refresh runs on the active shelf view when opened, when the browser window regains focus, and every five minutes while the shelf is visible. It avoids foregrounding worker tabs and stops after reaching known posts or a bounded collection budget. Pause sync at any time. Manual refresh remains available if X needs a visible tab.

Scroll through cached posts in batches of 30. X Home also requests older batches at the end of the list, up to 500 posts per collection session, subject to what X renders. Saved posts remain in My accounts until skipped or archived. The last selected view and sync preference persist. Feed settings holds advanced limits and source options.

The extension collects rendered X content and does not intercept session credentials. It cannot guarantee an exact replica of X's timeline ordering, complete history, or immediate reconciliation of changes made outside Tweetverse.

## Signed-in X account and coverage

Open Accounts → Connect and manage X. Sign in on X and choose Connect and enable sync. Load your following list, search it and import selected accounts into local categories. Use Follow or Unfollow on X from the account list. X Bookmarks has its own refresh limit, and bookmark cards support topic assignment, AI analysis, and removal on X. Each remote change requires confirmation and is checked against the signed-in account. Removing a bookmark retains the local copy and its topics.

Browser refresh scrolls through X's rendered timeline, with optional replies and reposts. Refresh results report the requested count, collected count and stop reason. X may restrict history or stop rendering before the requested limit. Repost date filtering uses the original post date. Previously collected posts remain available after partial refreshes. X cookies remain in the browser session.

## Advanced X API and Series Studio

From the extracted extension directory, run the bundled companion with Node.js 22.13 or newer:

```sh
node companion/server.mjs
```

The companion listens on `127.0.0.1:43127`. It creates its SQLite database at `companion/tweetverse.sqlite` by default. Set `TWEETVERSE_DB` to an absolute path outside the extracted folder if you want a legacy draft database or API cache to carry across updates. Series Studio works without starting the companion.

- **Find accounts.** Use **Search saved** to filter saved handles or **Use handle** to add an exact @handle locally. **Search X API** is a separate opt-in for discovery by name and uses the companion.
- **Optional X API refresh.** Select **X API** as the Inbox source for deeper retrieval. Set `X_APP_BEARER_TOKEN` privately in the companion environment before starting it. Use the app-only bearer token for an X developer app with timeline access and billing configured. X API reads may incur charges. The token stays in the companion process. Choose an Inbox category to refresh only its accounts, or All categories for the combined inbox. Starter accounts are added once: Alex Xu and Arpit Bhayani in System Design, @golang in Go, and Karpathy in AI. In Inbox, choose a person, a category, or both. Fetch public posts supports the latest available posts or a 7-, 30-, 90-, or 365-day window, with a limit of 1–500 posts per account (50 by default, with 30/50/100 presets and a custom option). Results are newest first and subject to X timeline coverage. The companion caches each account/range/limit separately for two minutes. Use Advanced X API setup → Check connection to distinguish a stopped companion from a missing credential.
- **Series.** Filter posts, choose **Add filtered posts** in Series Studio or add individual posts, enter a title and an optional day count, then preview. The day count describes the series. Use the date filter to choose dated posts already in your collection. Reorder entries, add notes, and select replies individually. Each source links to its conversation on X. Save a draft, then open **Saved drafts** to edit, export, or delete it.
- **Personal data.** X Bookmarks still uses your signed-in browser session. Account lists, review choices, saved posts and Series Studio drafts stay in browser extension storage. The optional companion database holds temporary API results and any legacy drafts. X sign-in uses the existing browser session.

## Architecture

- `x-reader.mjs` contains the X DOM adapter and browser refresh. Selector changes live here.
- `catalog.mjs` defines canonical X URLs, search, record merging, and storage helpers.
- `feed.mjs` manages source membership and review state. Writes serialize across extension pages via one Web Lock.
- `capture.mjs` and `shelf.mjs` implement the extension popup and reading workspace.

Records from the prototype keep their IDs and remain readable. The release uses native Chrome Manifest V3 and JavaScript modules with no external runtime packages. Advanced public refresh uses the bundled Node.js companion.

## Tests

See [local verification](TESTING.md) for the latest results, remaining live checks, and the bounded provider smoke test.

From the extension directory, run `node --test tests/*.test.mjs` with Node.js 22 or newer. The suite covers the manifest, source normalization, thread ordering, concurrent writes, review state, and compatibility with prototype records. The assignment demo doubles as a signed-in Chrome acceptance check.

## Next releases

1. Add editorial account discovery by named technology, with editable account suggestions and their public source links.
2. Add optional LLM relevance ranking after the manual review loop, followed by linked summaries and learning roadmaps.
3. Add private backup and web sync, then blog drafting and explicit publishing.

## Assignment demo

Add a technical account, refresh the inbox, Like one useful post, Skip another, and show the result in My Feed and Skipped. Refresh X Bookmarks, then expand a saved thread in place. End by showing that tags and notes make the feed searchable. Aim for 60–90 seconds.

## Firefox desktop

The Firefox package targets Firefox 140 or newer on macOS, Windows and Linux. Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select the Firefox ZIP. This unsigned development build is removed when Firefox restarts. A persistent release requires Mozilla signing.

The Firefox package uses the same feed and storage code as Chrome. Firefox for Android and Firefox for iOS are outside this desktop build.

## Find by topic and organize the inbox

- Open **Find by topic**, type a topic, and choose **Posts and threads**, **Threads**, or **Posts**. This searches text, tags, and notes already in Tweetverse. Results matched inside a collected thread show an excerpt. Ignored and archived items remain available through their own views.
- In **Organize**, select **Account categories** or **Post topics**. Create, rename, or delete branches with up to 64 levels. Assign multiple categories to an account using commas, with a full path such as `Go → Concurrency` for a subcategory.
- On a post, open **Topics and note** to add an existing topic from the dropdown or create a new topic under an optional parent. New topics are reusable across posts in this browser. To build a draft, filter by topic and choose **Build reading series**. Arrange the posts, add day labels and notes, then preview, save, or export Markdown.
- In **Inbox**, a parent category includes accounts assigned to its children. A subcategory refresh includes its accounts and accounts in its descendants. Latest visible refresh uses X in your browser. Local topic search and tagging work independently.

## Test the build

1. Install it in a test browser profile. Open **Find by topic**, save a link using the sidebar, and confirm topic search can find that saved item.
2. Add the saved link to Series Studio. Enter a title, add a note, and preview. Save, reopen, edit, and delete a disposable draft without starting the companion. These steps require no X credential.
3. With a separately configured app credential, test account lookup and Inbox refresh. Use a test X account for bookmarks and browser capture when checking those paths.

The app credential belongs in the companion's environment. Access to the companion is local to this machine. The browser profile controls access to local drafts. On POSIX the companion restricts the legacy database file to its owner. The archive excludes local databases, exports, and environment files. Exported notes and bookmark records can contain private material if you choose to include them.

## Rich posts
Refresh existing accounts to enrich older text-only cards. Feed cards show links, avatars, images and video previews when X exposes them. Show more expands the same card. If X supplied only an excerpt, Tweetverse reads the exact original post and caches any fuller text. Show less collapses the card without discarding it. View on X is available for the original, unavailable media and video playback.

## Extension-only workflows

Use **Use handle** for a known X handle, and **Search by name** for the optional X API lookup. You can organize accounts and previously collected posts, and create, save, edit, or export Series Studio drafts without X sign-in or a companion. Drafts are saved in local browser storage for this extension. Use **Saved drafts → Import old companion drafts** once to copy drafts from a previous companion database. It does not overwrite local copies or delete the originals.

Live refresh depends on what X displays in your browser. The companion is used for X API account discovery and historical fetching, or to import legacy drafts.


## Session 2: AI tweet analysis

1. Open **AI Providers → Add model**. Choose OpenAI, Google Gemini, OpenRouter, or Ollama. **Use sample model** fills in an example model ID and name for that provider. Enter your own cloud API key. For Ollama, install the selected model with `ollama pull qwen2.5:3b` and use a loopback URL such as `http://localhost:11434`.
2. Save the target and choose a default. Search saved models by name, provider, or exact model ID. **Form** edits its fields. **JSON** displays the generated configuration and whether a credential is configured. Keys are stored separately in the browser profile and omitted from the copyable JSON.
3. Click **Analyze tweet** on a card with saved text. Choose the default or a one-run override under **More models…**, set **Auto-tag**, then click **Analyze**. The selected provider receives the displayed text and relevant topic paths. Grant access to that provider when the browser prompts. For an Ollama origin rejection, configure Ollama to allow the installed extension’s origin in `OLLAMA_ORIGINS` and restart it.
4. Watch the live response. Tweetverse validates the finished JSON and retries once on validation failure. A new or ambiguous suggestion can trigger a streamed follow-up to compare similar topics. Existing matches can be applied automatically with **Undo tag**. New topics require confirmation.

See [the Session 2 benchmark](benchmarks/session-2/README.md) for reproducible inputs, scoring, and demo steps.


## Session 2 — Tweet workspace (1.9.0)

Open **Analyze tweet** on a saved post. The workspace has three tabs:

- **Analyze** returns a summary, key points, practical relevance and ranked topic suggestions.
- **Chat** starts from saved analysis and retains recent conversation history. Switching tabs does not call the model. Sending a question makes a streamed, schema-validated request. Related tagged tweets are opt-in and can be selected individually.
- **Suggest topic** reuses the last validated suggestions when available. Otherwise it runs a smaller classification request. **Refresh AI result** explicitly requests a fresh response.

Set the default automatic or manual classification mode in AI Providers. Select any ranked topic, modify its parent/name, choose an existing topic or reject the suggestions. New topics require an explicit creation action. Existing tags outside the workspace's current selection are preserved.

Analysis and conversation history are stored locally per tweet. Requests use a bounded topic shortlist, the last six conversation turns, and up to six explicitly selected related tweets. This release supports a 64-level topic-tree limit.

The live two-model assignment benchmark requires credentials for your chosen cloud providers; Ollama requires a running local model only when selected. See benchmarks/session-2/README.md. The automated tests exercise streaming, validation, retry, topic resolution and chat context with deterministic fixtures.


## 1.10.0 — Reading and organization

The Organize panel has separate account-category and post-topic trees, live search, expandable branches, descendant counts and contextual add-child, rename/move and delete actions. Click a label to filter the feed. Favourites are independent of Save and Ignore. The AI workspace displays first-output latency, total duration, request count, provider-reported tokens and estimated USD cost when available. The OpenAI sample is GPT-6 Luna with reasoning disabled and a bounded completion budget. Standard public pricing references: https://developers.openai.com/api/docs/models/gpt-6-luna and https://developers.openai.com/api/docs/models/gpt-5.4-nano.

## 1.11.0 — Credential setup

Open AI Providers when enabling AI. Use the masked key field, import a local JSON or .env file, or use an environment credential. JSON imports support targets with provider, model, displayName, optional id, apiKey or apiKeyEnv, optional baseUrl (Ollama), and top-level defaultId and autoTag. Import displays model metadata and credential presence only. Use Remove credential to disconnect a target, or Remove model to delete it and its local credential. Imported secrets are stored in browser extension local storage; they are not encrypted by Tweetverse. Protect the browser profile and the original import file.

For system environment credentials, launch the companion with OPENAI_API_KEY, GEMINI_API_KEY or OPENROUTER_API_KEY in its environment plus a randomly generated TWEETVERSE_AI_BRIDGE_TOKEN of at least 32 printable characters. On macOS or Linux, generate a token with `openssl rand -hex 32`, set it privately, then run `node companion/server.mjs`. In AI Providers → Connections → Pair this browser, save the same token. Select System environment via companion for each model. The companion forwards streamed requests to the fixed provider endpoint and does not return the provider key to the extension. Removing a browser credential does not revoke the provider key. Stop the companion or rotate its token to revoke bridge access.

The local bridge listens on loopback, checks the pairing token and restricts provider destinations and environment variable names. No API keys or pairing tokens are included in distributed builds. Masked browser storage is accessible to software with access to the browser profile; system environment mode keeps provider keys outside that profile.

## 1.12.0 — Feed-first navigation and assignment benchmark

Organize is at the top of the sidebar, with root branches expanded and account creation collapsed under Add or find accounts. Account category and post topic trees remain independent. Click an entry to filter the relevant feed; use its contextual menu to add, rename, move or delete branches. Topic paths support up to 64 levels.

Open **Compare models** in the main header, choose two configured targets, and run the six fixed assignment tasks on each. This sends real requests and records streamed first output, total latency, first-attempt/final validation, usage-based estimated cost and the output for manual review. Grade each result for factual accuracy and the expected topic behavior, then export Markdown. Put the measured table in the repository. Missing rates or missing usage are marked unavailable. The CLI benchmark is still available for reproducibility.

## 1.13.0 — Provider discovery and connection test

Choose a provider, credential source, and a recommended model. The display name is populated automatically and can be edited. Load available models queries the selected provider account (or installed Ollama models). Test connection exercises a small streamed structured response and reports validation or transport failures. Existing saved keys can be reused when adding a second model from the same provider. JSON imports support either model targets or the standard provider environment-variable key names; dotenv imports let you select a preset before applying.

To verify live OpenAI integration on the machine where OPENAI_API_KEY is available, run `node benchmarks/session-2/verify-live.mjs` from the extracted extension directory. It fetches available models and exercises Analyze, Chat and Suggest Topic with streaming and schema validation. It prints model IDs and diagnostics without printing credentials. Restart the companion after updating the extension for environment-based discovery.

## 1.14.0 — Live model catalogue and sorting

Choose provider and credential, then **Load models**. Reopening uses saved models locally. Choose **Refresh models** for an updated list. Gemini pages are combined, OpenRouter returns supported text models and live token rates, and Ollama returns installed model sizes. OpenAI returns the API account's text-model IDs. Use search, choose a model, and mark it default.

Sort by estimated cost (1,000 input and 300 output tokens), input price, output price, published capability tier, measured task success, measured median latency, or local model size, in either direction. Unknown rates and unmeasured values sort last. Capability tiers are a coarse published model positioning classification; use Compare Models for actual task accuracy and speed. Published rate snapshots are dated 2026-12-19 and reference the official provider pricing pages. OpenRouter rates come from its catalogue API. Ollama has zero API cost and consumes machine resources.


## 1.15.0 — Direct API authentication and verification

Manual and imported credentials connect straight to the selected provider. The optional companion is used only for environment-backed targets. Open AI Providers, select Direct API key, enter or replace the key, choose a model and click **Test & save**. The exact credential is validated using a minimal streamed JSON response and saved only after success. Test connection is available for diagnostics without changing the stored configuration. Authentication errors identify the failing endpoint and never reproduce the upstream error message or key. OpenAI 401 errors offer a shortcut to its credential editor.

The complete direct path is exercised in deterministic automated tests. Run `node benchmarks/session-2/verify-live.mjs` from the extracted source directory to verify discovery and all three workflows using a locally configured OpenAI key. No companion is required for that diagnostic.


## 1.16.0 — Persistent model catalogue

On first setup, enter a direct API key and use Test & save. Tweetverse requests the provider catalogue, selects an available economical model if the preset is unavailable, validates a streamed JSON response, and saves the credential and model. Model lists are cached in browser local storage by provider, endpoint, credential scope and a SHA-256 fingerprint of the credential. Revisiting the settings or configuring another model with the same credential reuses the saved catalogue. Refresh models explicitly fetches a new list. Failed discovery never replaces a successful saved list. The cache retains up to 20 recent catalogues and stores no raw credentials. Manual/JSON/dotenv setup requires no companion.

Live API verification still requires provider access from the installed extension or the included local diagnostic.

## 1.17.0 — Portable AI backup

Use AI Providers → Import & export → Export as → Plain JSON before removing the extension or loading it with a different browser extension ID. Import the generated JSON using Restore a backup on the new installation. The backup includes configured model names, IDs, default and auto-tag preference plus saved provider model lists and pricing metadata. Plain JSON includes browser credentials and the pairing token in readable text. Imported catalogues can be used offline and are marked imported until refreshed; enter keys again and use Test & save to validate actual access.

## 1.18.0 — Encrypted credential backup

AI Providers → Import & export → Export as creates a password-protected JSON file containing saved models, default model, auto-tag preference, catalogues, locally stored cloud API credentials and the optional local pairing token. Encryption uses AES-256-GCM with a random salt, random IV and PBKDF2-SHA256 with 600,000 iterations. Keep the password separately. Restore a backup → select the encrypted file → enter password → Unlock & preview → Import models. Wrong passwords and altered ciphertext are rejected. Keys are never shown in the preview. Older exports preserved only environment references. Current plain JSON exports include browser credentials after confirmation.

## 1.19.0 — Per-tweet AI history and same-provider comparisons

Analyze, Chat and Suggest topic maintain model-specific context per tweet. Selecting a different configured model opens its own saved results, or a fresh session. Run again with selected model explicitly starts a fresh request. AI results & measurements retains up to 100 completed/failed runs for each tweet and displays response details, model ID, latency, validation and estimated cost. Clear this model’s chat removes its local conversation, while Clear this tweet’s AI history resets AI history across models for that tweet.

Compare models accepts two distinct model IDs from the same provider, including OpenAI. Choose Analyze (assignment baseline), Chat (identical question), or Suggest topic. For the CLI, set BENCHMARK_PROVIDERS=openai,openai and optionally OPENAI_MODEL and OPENAI_MODEL_2. The published live comparison uses GPT-6 Luna and GPT-6.3 Astra. Reproduction defaults to these models.

### Runtime model selection

Analyze, Chat, Suggest topic and Compare models can select any model from the cached catalogues of configured providers. Each selection reuses its provider credential and preserves the configured default. Load or refresh a catalogue in AI Providers when additional models are needed.


### Shared conversations and benchmark evidence

A tweet has one active conversation across configured models. Switching models in Chat preserves its analysis and conversation, with model provenance for each answer. Only the six most recent turns are sent as context. Analyze always requests a new independent analysis. Start fresh chat retains measurements, Chat from selected analysis starts a new conversation using that analysis, and Clear this tweet’s AI history deletes the tweet's local AI evidence and conversations.

Compare models runs the same six baseline fixtures on two model IDs, regardless of provider. Each comparison retains a timestamp and ID, fixed topic paths, exact prompt and schema for each attempt, streamed raw output, validated result, retry reason, first-output and total latency, usage and estimated API cost. Review task accuracy, then export the Markdown results table and JSON evidence. The first-pass and final valid JSON rates count distinct request stages, including additional topic resolution, and the final rate includes the one validation retry. Missing costs or usage remain unavailable. Benchmarks are measured by actual requests, and the preview uses simulated responses. 

### 1.22.1 — Benchmark reliability

The CLI validates the configuration and reserves a new output directory before any model request. Transport and validation failures produce a nonzero exit status with saved evidence. The regression suite exercises same-provider and mixed-provider CLI runs, all four provider adapters, all three modes, separate keys, output collisions, authentication failures and the browser benchmark workflow with simulated responses.

### 1.25.0 — Workflow reliability and local data integrity

Improves partial-post refresh, legacy records, duplicate handling, explicit selection of visible continuations, topic name validation and correction, concurrent AI and benchmark writes, custom model selection, backup restoration and provider error handling. Local storage uses unlimitedStorage for growing collections and benchmark evidence, and Chrome restricts extension storage to trusted extension contexts. Provider-side availability and X rendering still determine live coverage. Automated browser-API simulations exercise automatic topic reuse, undo and confirmed nested topic creation.
