# Tweetverse: local verification

The checkout is in `/Users/anjaliarora/projects/tsai/eagv4`. Load this directory through Chrome's `chrome://extensions` > Developer mode > Load unpacked. The test profile used here is separate from the user's normal browser profile.

## Results

- `node --check shelf.mjs`, `node --check hierarchy-picker.mjs`, `node --test tests/*.test.mjs`, and `git diff --check` passed. The offline suite reported 99 tests passed, 0 failed.
- In the isolated Chrome profile, a saved test link was tagged and retrieved with Find by topic; selecting a nested topic returned the matching post. Account categories were created at three levels, assigned to an account, and saved. The branch menu was checked after a layout fix.
- Automated fixtures cover selected-author exclusion, newest-first ordering, cached author mismatch, hierarchy search, and mocked AI provider responses. These are not a substitute for live X or provider acceptance testing.

## Remaining live checks

- In a signed-in test X account, add two accounts, refresh My accounts, and compare the displayed root authors and newest posts with the visible X profiles. X rendering, access, pagination and rate limits can affect completeness. Check that unrelated authors do not appear. A signed-in sample was checked in the separate older installation, not this checkout (see below).
- Analyze and Chat have offline mocked coverage; a live AI check of this checkout remains. `OPENAI_API_KEY` was present in this terminal and `GEMINI_API_KEY` was not. Values were not printed.
- For a user-run provider smoke check, run `node benchmarks/session-2/smoke.mjs openai gpt-4.1-nano` from the checkout with `OPENAI_API_KEY` already exported. For Gemini, export `GEMINI_API_KEY` and use `node benchmarks/session-2/smoke.mjs gemini MODEL_ID`. Use a model available to the account. Each invocation sends one synthetic analysis request, with no network retry and a 1000-output-token cap; provider charges may apply. It does not send saved tweets or print the key. Check provider billing and model availability first.

## Hierarchy

Organize switches between account categories and post topics. Expand branches or search the tree; use the branch menu to add a child, rename/move, or delete. Category and topic selectors use expandable, searchable trees and show the selected ancestry as a stacked path. Manual category entry remains available. Branches support up to 64 levels.


## Bounded OpenAI discovery smoke

Run `node benchmarks/session-2/discover-smoke.mjs` from the checkout with `OPENAI_API_KEY` exported. It lists models, uses the snapshot cost order, and sends at most one synthetic analysis on `gpt-6-luna` with a 1000-output-token cap and no retry. It aborts before analysis if that model is not the cheapest priced known model available. Snapshot rates can be stale; this is not a provider billing cap. It sends no saved tweets and does not print the key.

This tests the provider adapter, not the extension's saved AI profile. The isolated test profile has no saved model. A signed-in refresh of this checkout and an in-extension provider check are still needed.

On December 23, 2026 the user ran this check successfully: 41 compatible models were returned and the synthetic `gpt-6-luna` analysis validated. No key value or saved tweet was printed.

## Signed-in sample in the separate installation

On December 23, 2026, the existing main Chrome installation (an older, separate extension ID) refreshed five selected accounts while signed in, with a limit of 15 per account. Each reported 15 found; 39 posts were new. Two visible @karpathy posts (Civilization-style map and TristanTube) were found in the extension. This small sample does not establish completeness. Browser collection depends on X rendering and the configured limit; reaching the limit is not a complete-history guarantee. The refined checkout has not yet been validated signed in.

## Live OpenAI in the separate installation

The user initiated Analyze and one Chat question on a public @karpathy post using the existing saved GPT-6 Luna profile in the older main Chrome installation. Both returned coherent results. Analyze reported 2 calls, 1,041 tokens and $0.000186 estimated; Chat reported 2 calls, 1,077 tokens and $0.000157 estimated. Estimates are not invoices. The analysis and chat survived a shelf reload. Auto-tag was off for the tests and restored afterward. These checks do not validate the refined checkout's in-extension integration.