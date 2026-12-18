# Session 2 benchmark

Run `node benchmarks/session-2.mjs` with Node.js 22 or newer, a privately configured `GEMINI_API_KEY`, and Ollama running locally with the selected model installed. Override model IDs with `GEMINI_MODEL` and `OLLAMA_MODEL`. The runner uses the same six fixed tweets and topic tree for each model and writes measurements as JSON lines.

Use `GEMINI_USD_PER_MILLION_INPUT` and `GEMINI_USD_PER_MILLION_OUTPUT` for the rates applicable to your account and model. Enter zero for a confirmed free tier. The runner estimates Gemini cost from reported token usage when available. Ollama has zero API charges and uses local compute.

Score task success from each recorded analysis. Count a pass when its summary and key points accurately reflect the tweet and its topic decision matches the rubric. Accept equivalent topic wording where appropriate. The runner reports exact topic matches as a grading aid. First-attempt and final validity use the number of requested stages as their denominator. First output is measured at receipt of the first text delta. Total latency includes comparisons and retries.

| Model | Task success | First-attempt schema validity | Final schema validity | Median first output | Median total | API cost |
|---|---|---|---|---|---|---|
| Gemini Flash | Pending live run | — | — | — | — | — |
| Ollama Qwen 2.5 3B | Pending live run | — | — | — | — | — |

## Demo

Show **AI Providers** with two saved targets and the Form and JSON views. Open a tweet, run the default, and show the live output, formatted analysis, and topic application or confirmation. Switch to the second target and run it. Show the measured results table. Run `node --test tests/ai.test.mjs` to demonstrate the controlled invalid-response retry and the fallback when both comparison replies fail validation.


To use your OpenAI key, set `BENCHMARK_PROVIDERS=openai,ollama` and supply `OPENAI_API_KEY` privately. The OpenAI default is `gpt-6-luna`; optionally set `OPENAI_MODEL` to another compatible model. The original Gemini/Ollama comparison remains available. API access and charges depend on your account. The actual results table remains pending a live run.
