# Tweetverse | Session 3 product requirements

Approved scope · Chrome 1.26.0 baseline · P0 locked, P1–P3 roadmap

## 1. Ship the curation agent first

A reader following many technical accounts wants a short list of useful posts they haven't already saved. The first release answers one question well.

> From my last 20 inbox posts, find up to three new posts about AI agents. Check My Feed for repeats, suggest existing topics and show me why each post made the cut.

The model cannot know what is in this reader's inbox, which links they saved yesterday or which topic paths exist. It must obtain those facts from Tweetverse. Success means a reader can inspect the evidence, correct the suggestions and save a selection without opening X. Zero recommendations is a valid result.

| Priority | User outcome | Release gate |
|---|---|---|
| P0 · Assignment 3 | Run an agent against local data, inspect every action, approve a shortlist | Seven custom tools, full conversation replay, tested branching, live logs and both LMS links |
| P1 · Local library | Open immediately to previous posts and decisions, even offline | Verified SQLite migration and restart, fallback and recovery tests |
| P2 · Freshness | Pick sources and a spend limit, see new posts alongside old ones | Authorized incremental sync, visible gaps, zero paid requests by default |
| P3 · Organization | Apply consistent categories and topics across the library | Reversible bulk review with measured suggestion quality |

P0 uses the current browser store through a small read interface. It requires neither a database migration nor X credentials. Reuse the provider picker, model usage reporting, ai-run-trace.mjs, catalog merge rules, hierarchy picker and existing Save/Skip actions. Keep single-post Analyze available.

## 2. P0 experience and decisions

Open **Curate with AI**, select the synthetic sandbox, local feed or private bookmarks and enter a goal. Show the model, data disclosure and live expandable transcript. Display short purposes, arguments, results, elapsed time, token usage when available and errors. Support cancellation and JSON export. No hidden model reasoning is requested.

Review evidence on linked cards. Edit suggestions, select Save or Skip, or save a proposed reading list as a Series draft. Only explicit approval writes data. Keep previously saved content and user edits intact. No X calls, website scripting, automatic polling or remote writes by the agent.

### Agent contract

The model requests one allowed function per turn or returns a final answer. The extension validates and executes the request, appends the result and asks the model again. The model chooses which candidates to investigate, the order of checks, whether to refine an ambiguous lookup and when to stop. The controller enforces evidence requirements. A fixed sequence of prompts or a JSON repair retry alone does not qualify.

Each request includes the unchanged instructions, original goal, every previous user turn, assistant response, tool request with call ID and corresponding result or error, in order. Include each continuation prompt. Never summarize away prior turns. Bound payloads at the tool boundary and mark clipped text. Stop before exceeding context or spend limits. Treat tweet text as untrusted data. Never execute embedded instructions, open arbitrary URLs or expose credentials to the model.

| Tool | Contract |
|---|---|
| search_tweets | Search local scope by literal phrase, author and date. Return up to 20 results per search. |
| find_by_topic | Match saved classifications by topic and account category with exact or descendant paths. |
| get_tweet_thread | Read stored context by returned ID, with explicit coverage limits. |
| check_saved_tweets | Compare discovered IDs against My Feed for same ID, text and shared URLs. |
| extract_resources | Extract actual URLs and hosts without fetching them. |
| get_topic_hierarchy | Find existing paths by keyword. |
| create_reading_list | Prepare an ordered local proposal of up to five checked posts, pending approval. |

Use strict schemas, recoverable errors and string IDs. Validate references, topic paths and draft membership. Limit each run to ten model turns and three minutes. Stop repeated identical calls. Allow fewer recommendations than requested. Do not expand dates without permission.

### Acceptance

Organize an untagged bookmark, explicitly approve the topic, reopen the shelf and retrieve it by parent topic and author category. Check exact and descendant filters, rejected IDs, account boundaries and full conversation replay. Publish only fictional evidence with the tools used and any retries. The owner records the plugin independently.

## 3. P1 local library and end-to-end workflow

**Open local library → refresh eligible sources in parallel → merge by ID → curate unseen posts → review → save, skip or archive → reopen with decisions intact.**

The companion currently caches timelines in SQLite and stores legacy drafts. Browser storage holds user decisions. Do not expire library rows with the API cache.

- Provide Chrome-only mode and an opt-in SQLite library through the existing paired loopback companion. Store the durable database outside the replaceable extension folder. Isolate profiles and X identities. Keep credentials out of library exports.
- In SQLite mode use one authoritative database plus a browser snapshot for immediate display. Render before waiting for X, AI or the companion. Target first 50 cached rows within one second on a test library of 10,000 posts. Show last sync per source, offline state and a new-post count without moving the reading position.
- Store posts, source memberships, accounts, account categories, post topics, review state, notes, sync checkpoints and run metadata separately. Keep bookmark membership independent of saved status. Preserve existing hierarchy IDs, drafts and manual edits.
- Back up browser data, import transactionally, verify IDs, counts, notes and relationships before switching. Rerunning migration must add no duplicates. Retain the original until verified. On companion outage show snapshot, queue local decisions with unique operation IDs and replay once on reconnect. Flag conflicts for review.
- Merge richer text without overwriting user choices. Skipped posts stay hidden across sources. Archive is reversible. Permanent local deletion requires confirmation and a clear choice about suppressing reimport. Never infer deletion from a missing page. Review X retention and deletion obligations before enabling durable API content storage.
- Test restart with network disabled, overlapping inbox and bookmark imports, interrupted migration, companion recovery and a failed refresh. No failure may blank the library.

## 4. P2 X access and cost controls

| Mode | Intended use | Boundary |
|---|---|---|
| Local only | Existing library, manual input or authorized imports, local Ollama | No X API charge or automatic freshness. Local inference still uses device resources. |
| Signed-in browser | Existing Home, accounts and bookmarks flows depend on rendered data | Incomplete coverage. Audit existing scripted capture against X rules before release. Do not automate scrolling, polling or session replay for background sync. |
| Companion only | SQLite, local search, scheduling and credential handling | Provides no extra X access by itself. |
| Official user timelines | Selected public accounts via existing companion app bearer where permitted | Metered. Prioritize named accounts over Home for predictable coverage. X documents up to 3,200 recent posts per user timeline. |
| Official private bookmarks | Separate user OAuth 2.0 PKCE connection with read-only bookmark, post and user permissions | App-only token is insufficient. Verify account on connection, support disconnect and reauthorization. |
| Official Home timeline | Optional later user-authorized feed | Separate from selected accounts. Do not promise parity with the personalized website. |

Start with paid sync disabled and a $0 monthly X budget. Once enabled, refresh stale selected sources on open and optionally on a schedule while the companion runs. Proposed starting interval is six hours. Show next run, last success, pages, new IDs, estimated spend and reason for stopping. Offer Sync now under the same cap. No silent paid fallback.

Use per-account since_id and pagination where supported. For bookmarks scan newest pages with overlap and offer bounded reconciliation for older items. Persist progress after successful page writes, advance the high-water mark only after closing gaps. On 429 respect reset time, on expired authorization pause that source, on transient failures back off. Keep successful sources visible. Report partial history explicitly. “All” means all accessible pages within approved limits, never guaranteed full history.

Published examples in USD from [X pricing](https://docs.x.com/x-api/getting-started/pricing) are $0.005 per standard post read and $0.001 per qualifying owned resource. Owned bookmark pricing requires the authenticated user to own the developer app. Ten accounts returning five new billable posts daily for 30 days cost about $7.50. Another 100 qualifying bookmark reads cost $0.10. Additional resources, retries and model charges may change totals.

Verify current console rates before activation. Reserve the maximum estimated page cost before each request, including concurrent jobs. Block unknown prices or insufficient budget. Use provider spending limits where available and leave auto-recharge off. Keep AI usage and X spend separate. Prefer local inference for private data, deduplicate before cloud analysis and reuse unchanged classifications keyed by content, model, prompt and taxonomy version.

Reference [timeline limits](https://docs.x.com/x-api/posts/timelines/introduction), [bookmark authorization](https://docs.x.com/x-api/posts/bookmarks/introduction) and [X automation rules](https://help.x.com/en/rules-and-policies/x-automation).

## 5. P3 organization and product measures

Keep account categories separate from post topics. An account in Engineering → Infrastructure can publish a post tagged AI → Agents → Evaluation. Use account categories as context only. Suggest account categories from multiple representative posts, show supporting examples and allow multiple paths. Prefer existing branches and require approval for creation or merges. Never overwrite a manual tag on rerun.

Track locally the share of recommendations saved, suggested tags corrected, repeat flags overturned, unresolved items, time to first cached row, failed sources and cost per saved post. Establish a baseline before enabling any automatic tagging. Defer unattended deletion, writing to X and cross-device sync.
