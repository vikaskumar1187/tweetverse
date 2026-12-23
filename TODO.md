# TODO

## Selected-accounts feed
- [ ] Finalize and implement an X-like feed: scrolling loads older tweets from selected accounts only.
- [ ] Keep fetched tweets locally; merge by tweet ID without losing tags, notes or review state.
- [ ] Track per-account progress and show partial coverage, failures and retries. Browser-rendered X may miss posts.
- [ ] Test paging, deduplication, persistence across reloads, account filtering and interruptions.

### Current state
Fetched posts are merged into extension-local storage and cached results are shown in batches. Browser refresh starts from the profile top, is bounded and may miss posts; it does not keep a durable continuation cursor.

### Proposed approach
Show cached selected-account posts first, newest first. Persist each accepted batch by tweet ID, preserving user metadata. Track per-account progress and distinguish newer refresh from older backfill.
For older backfill, use a resumable source cursor when available; otherwise use a bounded browser read and report partial coverage. Expose progress, retry and stop states. Do not claim complete history unless the source proves it.

### Next: continuity and manual recovery
- [ ] Keep the feed local-first: show cached posts from selected accounts, newest first, and page the cache as the user scrolls.
- [ ] Store fetched posts by stable tweet ID, preserving tags, notes and review state. Persist each batch before advancing sync state; replay safely after interruption.
- [ ] Keep per-account source, last successful sync, newest anchor, older cursor when supported, and coverage/error state. Serialize work per account.
- [ ] Refresh from newest toward the previous anchor with overlap. Save pages as they arrive; advance the verified checkpoint only after the anchor is reached and writes succeed. If it is not reached, retain a gap/partial state for retry.
- [ ] Backfill older posts separately. Resume a source-provided cursor when valid; if the browser reader cannot resume, do a bounded re-scan and report partial coverage rather than inventing a cursor.
- [ ] Catch up on startup/refresh and, when available, on a bounded schedule while the browser is running. Respect rate limits, back off on failure, and expose retry, stop and per-account progress.
- [ ] Add a paste-URL fallback for a known missed X post: validate the post URL, fetch only if accessible, merge by ID without overwriting user metadata, and report invalid, unavailable and duplicate cases.
- [ ] Label first sync and browser reads as partial/unknown; reaching an anchor is not proof that X exposed every post. Only show complete coverage when the source can establish it. Deletions, access changes and outages remain possible gaps.
- [ ] Keep the source adapter replaceable: browser collection is best effort; evaluate optional official X API pagination and its access/cost limits before promising stronger coverage.
- [ ] Test multi-account filtering, ordering and cache paging; duplicates and metadata preservation; interruption between writes; missing anchors, expired cursors, rate limits and retry; URL import; and truthful partial/exhausted states.
### Validation follow-up
- [ ] In the current checkout, compare a bounded signed-in X refresh with visible selected-account posts; record counts and gaps without treating a sample as proof of completeness.
- [ ] Visually check the current checkout's right-side Analyze, Suggest topic and Chat workflow, including topic creation/reuse, review, undo and persistence. Live provider checks need user initiation for credentials and must stay within the testing budget.
- [ ] Run the offline suite and a visual reload/persistence check after implementing the feed changes.
