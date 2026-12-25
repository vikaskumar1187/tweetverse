# Assignment 3 · Tweetverse Account Catch-up

Account Catch-up is a browser extension feature that turns posts from selected accounts into a short reading list. Each model call chooses one tool. Tweetverse runs it and includes the result in the next request until the brief is ready.

[Full LLM log](account-catchup.json) · [Agent code](../../catchup-agent.mjs) · [Extension UI](../../catchup-ui.mjs)

## Latest recorded run

**Example 1 · A 10-day reading list from three accounts**

> Use only the last 10 days’ posts. Introduce each topic simply, then build up to the advanced ideas discussed.

The export identifies OpenAI’s `gpt-6-luna` as the model. The agent used the local cache for 15–25 December 2026, with both boundaries at 22:04:01 UTC. It completed five model calls without a retry or a live X request.

| Turn | Tool | What it did in this run |
| --- | --- | --- |
| 1 | `resolve_accounts` | Confirmed the three selected accounts and the 10-day window. |
| 2 | `read_cached_posts` | Returned 15 previews across two accounts. The third had no matching cached posts. The per-account limit excluded nine more matches. |
| 3 | `check_saved_posts` | Checked all 15 post IDs against My Feed. None were already saved. |
| 4 | `inspect_posts` | Read five selected posts in more detail. None were clipped during inspection. |
| 5 | `explain_topic` | Produced four reading-list entries supported by five citations. The brief passed the citation checks. |

The brief covered building and checking AI agents, how tool calls affect speed, working across team-owned code, and what dependency version pins guarantee.

## Reading the evidence

Open the [JSON conversation](account-catchup.json) and follow `log` in order. Each turn records the model request (`prompt`), reply (`response`), tool and arguments (`call`), and output (`result`). The final turn contains the brief and its supporting quotes. The run ended with `validated_brief`.

The cache may be incomplete. Matching a quote to a post verifies the excerpt, not the model’s interpretation.
