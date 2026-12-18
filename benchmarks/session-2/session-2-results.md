# Session 2 — Tweetverse model benchmark

Run date: 19 December 2026 (IST). Tweetverse v1.21.0. Two OpenAI models were evaluated on the same six tweet-analysis fixtures and identical starting topic catalogue. Responses streamed, were schema-validated, and could retry once with feedback. Additional topic-resolution requests are included in measurements.

| Model | Task success | First-pass valid JSON | Final valid JSON | Median first output | Median latency | Estimated total cost (USD) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| gpt-6-luna | 4/6 (66.7%) | 7/7 (100%) | 7/7 (100%) | 1,067 ms | 1,867 ms | $0.0006871 |
| gpt-6.3-astra | 5/6 (83.3%) | 8/8 (100%) | 8/8 (100%) | 1,654 ms | 3,988 ms | $0.062760 |

Success was assessed after the run by reviewing the returned analysis and comparing the final topic decision with each fixture's expected topic. The exported manual grades were unset. Both models correctly summarized the six tweets. A review decision is normalized to “review” because the response's topic ID is intentionally empty. JSON validity is measured per request stage, including topic resolution. Costs are the recorded usage-based estimates, including all calls; neither model needed a validation retry in this run.

| Fixture | Expected outcome | Luna | Astra |
| --- | --- | --- | --- |
| Existing | Go → concurrency | Pass | Pass |
| Alias | Go → concurrency | Pass | Pass |
| Branch | JavaScript → concurrency | Pass | Pass |
| Child | System design → caching → cache stampede prevention | Fail | Fail |
| Sibling | Go → interfaces | Fail | Pass |
| Ambiguous | Review | Pass | Pass |

Luna used 3,051 input and 764 output tokens; Astra used 3,395 input and 890 output tokens. Luna was approximately 91 times cheaper and 2.1 times faster by median total latency. Astra achieved one additional successful classification. This small test set supports a preliminary comparison; both models satisfy the two-model evaluation, while the instructor's specified Gemini Flash or Claude Haiku provider requirement remains subject to approval.

Demo: https://youtu.be/5M88pOBtVx8

Evidence: `session-2-evidence.json` (original exported run).
