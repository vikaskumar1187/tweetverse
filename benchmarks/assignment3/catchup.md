# Account Catch-up · Session 3

## Cached only · default

Select 1–3 added accounts or a category containing that many accounts including descendants. Enter a topic and choose rolling days or a UTC start date. Recognized numeric windows such as “last 2 weeks” override the form. Review the exact frozen UTC bounds, accounts and provider before clicking **Run reviewed plan**. A category change that changes the approved handles stops the run.

Catch-up reads the shelf’s normalized My accounts snapshot. It makes no X request in cached mode. Independent shelf sync settings remain unchanged. The selected model still receives the topic, scope, coverage, previews, inspected text and requested My Feed matches. A cloud provider may charge. A model using the local bridge still needs that bridge.

The [cache reader](../../catchup-cache.mjs) checks inbox membership, creator and root author. It excludes skipped and archived records, flagged reposts, continuations and records present only in Home, bookmarks or My Feed. Shared roots may contain merged text. It uses post timestamps (sometimes derived from IDs), never save time. Each account shows the newest eligible post through the cutoff even if older than the requested window, unusable records, matching count and any omitted beyond the newest ten. Unusable counts precede date filtering. Last successful sync and completeness are unknown. Empty results cannot establish silence.

**Offline verification** runs with `node --test tests/catchup-cache.test.mjs tests/catchup.test.mjs`. Fictional records and scripted responses exercise scope, decisions, review, export and deliberate saving. They provide no evidence of independent model behavior. For Session 3, collect a genuine multi-turn model trace on shareable fictional cached posts, inspect the export for private content, document the tool sequence and any corrections, and verify the repository and demonstration video links before LMS submission. Historical Curate logs cover a separate workflow.

## Fictional walkthrough · simulated live mode only

With existing Playwright and Chromium, run `node tests/catchup-browser.cjs --demo` from the repository. If Playwright is installed globally, set NODE_PATH to its existing modules directory. The harness opens a disposable extension with in-memory settings, blocked HTTP, fictional accounts, simulated timelines and scripted model responses. It automatically walks through the form and pauses at the labelled simulation. Press Enter in the terminal to close. The fixture is scripted for **Retries and idempotency in a payment API** only. The simulation blocks source navigation.

1. Scroll up to **System design** and the seven-day window. Two fictional accounts returned five posts. A third, @sim_ops, is protected.
2. Read **Connection**. A charge succeeded but the reply timed out. Pair this with the API’s exact quote about reusing the same key. Key retention is unknown.
3. Read **Difference**. Backoff spreads retries out. The server’s key check guards against charging twice. The posts do not establish how concurrent requests are handled.
4. Expand **All fetched posts (5)** to see the bicycle update. **Agent activity** shows all five previews, the four inspected payment posts and the final prompt with three previous exchanges. These are scripted responses exercising the real agent loop and citation checks. They do not establish live model quality or X access.

## Optional live X setup and shared review controls

1. Start the updated local companion with its existing public-feed X app authorization (`node companion/server.mjs`). Bookmark OAuth alone cannot read these timelines. Configure a saved model in AI Providers and add accounts in My accounts.
2. Choose **Account Catch-up** and explicitly select **Live X**, enter a topic, choose 1–3 added accounts or one category including descendants of that size. Choose rolling 24-hour days or a UTC calendar date. The local filter includes both endpoints, from at most 365 days ago through the whole UTC second frozen when the confirmation was prepared. Review the frozen timestamps, accounts, model and possible charges before approving.
3. Inspect coverage, citations, missing context and all accepted posts. Save individual posts only if wanted. Saving marks the root record in My Feed. Merge text keeps the longer text and preserves divergent alternatives in the stored post. Length is a heuristic. Alternatives have no separate viewer. Skipped and archived records require restoration outside Catch-up. No ingestion into My accounts or bookmark sync occurs.
4. Export JSON before replacing the run, closing the shelf tab or reloading. After closing the dialog, reopen it and choose **Export last trace from this tab**. One trace, including failed or stopped runs, stays in memory only. It includes prompts, responses, schemas, calls, results and reported usage when available. Keep private data out of public logs. A real run, shareable evidence, video and LMS submission remain separate tasks.

## Live X boundaries and failure handling

- The companion advertises Catch-up protocol 2 only when its handler is present. The extension checks this and public API configuration before dispatching a model call. This cannot verify token validity, X plan or billing.
- Date assumptions follow the supplied X endpoint description and Tweepy documentation summary. Send both bounds on every page as UTC seconds without milliseconds. Never widen the interval to compensate for possible exclusive end semantics. An exclusive end could omit the final second. Fractional time after confirmation’s frozen second is outside the request. Neither endpoint behavior nor live coverage has been verified.
- Counts describe readable pages and accepted posts. An unreadable page or failed request may still cost money. Simultaneous warnings are retained. The raw X text can already be incomplete even when the local clipping flag is false.
- Scope checks re-read the configured accounts before and after each account request and around model calls. These are handle checks. They cannot detect reassignment of an X handle or recall a request already sent.
- Stop or close cancels the browser request. The companion aborts on client disconnect and checks before continuing pagination. A request already dispatched before cancellation reaches the companion may still complete or cost money.
- Posts are untrusted input. The tool sequence allows no write action. Exact quote and ID checks, distinct comparison sources and a narrow check for unquoted numeric figures in ideas and impacts cannot verify meaning. Check original posts before relying on an interpretation. A response with a valid quote and a false conclusion can still pass.

## Tool sequence

The [agent](../../catchup-agent.mjs) uses one constrained JSON model call per turn, up to six turns in three minutes. Each prompt includes the same scope and instructions plus all preceding raw responses, calls and results. A purpose describes the action. After scope confirmation and preview retrieval the model can choose a saved check (cache only), inspect batches of new IDs, or finish early. The final turn only accepts an explanation, which may be empty.

| Tool | Input and result |
| --- | --- |
| resolve_accounts | Recheck the approved handles against My accounts and return the fixed UTC interval. No model-supplied accounts. |
| read_cached_posts | Cached only. Read the approved snapshot once and return coverage and up to 400 characters per preview. |
| check_saved_posts | Cached only. Optionally check exact My Feed membership for all preview IDs once before inspection. |
| fetch_timelines | Live only. Use that scope once via the [companion](../../companion/catchup.mjs). Return per-account page counts, errors and up to 400 characters per accepted post. |
| inspect_posts | Select up to five distinct preview IDs. Return up to 3,000 characters each, clipping flags and local My Feed membership by exact ID. |
| explain_topic | Return up to four interpretations with implications, gaps and exact excerpts from inspected IDs. Connections and differences require two distinct sources. |

Empty previews or an empty inspection selection stop early. Invalid cached inspection IDs return a tool error for correction within the remaining turns. Invalid JSON or schema violations stop the run.

In cached mode a rejected `explain_topic` identifies the idea and source by position (starting at 1), numeric ID when available and the failed check. Expand **Agent activity** or export the trace to compare each rejected draft with the inspected text. For example, a rejection on turn five leaves one of the six model calls for a corrected brief. Only `explain_topic` is available during correction. The model must use existing inspections and may drop unsupported ideas or return none. Every revised brief is validated in full. The extension never rewrites quotations or publishes part of a rejected draft. If no turn remains, or the time or prompt limit is reached, the run fails. Live mode retains its stop-on-rejection behavior.

Quotes must occur verbatim in the cited ID’s inspected text, including whitespace and punctuation, within the inspection cutoff. Each quote may contain at most 220 characters and must retain at least eight after URL removal and trimming. Links are built locally from validated handles and IDs. Quote matching checks provenance only. It cannot establish that an interpretation follows from the quote. No linked articles, media or surrounding conversations are retrieved.

Live X only. One user lookup and at most two pages of five public posts per handle, including replies and excluding reposts. At most three lookups, 30 returned post slots and six model calls. No expansions or automatic retries. X access, history limits, truncated text, timing and partial errors can reduce coverage even without a next token. No guaranteed spending cap. Closing stops future agent steps but cannot undo in-flight charges. The [offline tests](../../tests/catchup.test.mjs) use fictional data only.
