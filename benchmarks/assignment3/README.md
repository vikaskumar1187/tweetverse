# Assignment 3 · Organize and rediscover saved posts

[Session 3 compliance matrix and offline test scope](verification.md)

## Historical Chrome evidence · v1.31.0

The project records these two exports as coming from the unpacked extension in isolated Chromium with fictional posts and live OpenAI gpt-4.1-mini via the local companion. The same browser profile persisted the approved topic across a page reload.

| Run | Model turns | Successful tool calls | Tools in order |
| --- | --- | --- | --- |
| [Organize a bookmark](chrome-organize.json) | 4 | 3/3 | search_tweets → check_saved_tweets → get_topic_hierarchy |
| [Rediscover it](chrome-retrieve.json) | 8 | 6/7 | get_topic_hierarchy → find_by_topic → get_tweet_thread → extract_resources → check_saved_tweets twice → create_reading_list |

The first run proposed AI → Agents → Tool use for bookmark 701. The explicit Apply topic click appears in `actions`. The second run found it through the parent topic and the Researchers account category, extracted a repository link from the thread and proposed a list. No list was saved. The model initially included reply 702 in the saved check. The tool returned the valid root ID and the model corrected its request.

The score counts tool calls that returned without an error. It measures execution, not recommendation quality. Each final answer counts as a model turn. Inspect `log` for each prompt with prior history, available schema, model response, action, result, timing and usage. Costs are estimates. Personal exports may contain private text and URLs.

## Earlier development runs

These four historical Node examples use fictional fixtures. They retain request metadata, raw replies, actions and results. They lack the exact per-turn prompt and schema snapshots of the Chrome exports. Use the Chrome pair above to inspect full conversation history. Offline replay verifies recorded content and cannot establish provider provenance.

| Recorded example | Actual tool sequence before final answer | Outcome |
|---|---|---|
| [MCP research via environment bridge](research-bridge.json) | search_tweets → get_tweet_thread → extract_resources → search_tweets → extract_resources → check_saved_tweets → create_reading_list | Found both repositories and proposed a two-post list. |
| [Initial MCP research](example-1.json) | search_tweets twice → extract_resources → get_tweet_thread → check_saved_tweets → create_reading_list | Found the client. Missed the server in a continuation. |
| [Bookmark organization](example-2.json) | search_tweets → get_topic_hierarchy → check_saved_tweets → extract_resources → create_reading_list | Suggested two existing topics and an extra draft. |
| [Today only](example-3.json) | search_tweets → check_saved_tweets → get_topic_hierarchy | Found two of five requested posts and offered to expand the range. |

## Verification

Run `node --test tests/*.test.mjs` offline. The separate `node tests/provider-browser.cjs --offline` check requires Playwright and Chromium and uses simulated servers. The optional `node benchmarks/assignment3/run.mjs` uses OPENAI_API_KEY, incurs charges and creates a timestamped directory for the earlier research scenarios.

[Requirements](requirements.md) · [Product vision](../../PRODUCT-VISION.md)

## Collecting evidence from your own run

In **Curate with AI**, expand the numbered actions for the model responses, arguments, results and prior prompts. **Transcript verified** checks continuity through the final answer, including retries. It does not certify the accuracy of the recommendations. Expand **Tool scores** to see attempts per function.

After any approval, use **Export agent log** to include your decisions. Later, open **Run history & evidence**, expand the run and choose **Export full log**. Keep the original JSON privately and review posts, account names, URLs and repeated history before publishing. The provider settings backup does not contain these runs. Export before removing the extension.

### Copying a run into GitHub

After reviewing your decisions, choose **Copy Markdown** on the current run or under **Run history & evidence**. Paste into a new Markdown file under `benchmarks/assignment3/`. It includes each model response, tool arguments, results, errors and approved changes, plus an expandable copy of the exact JSON. **Copy JSON** gives the machine-readable record alone. The download remains available if clipboard access fails.

Check the whole file, including repeated prompts and the expandable JSON, before publishing. Use fictional posts for public examples. Never commit provider backups.
