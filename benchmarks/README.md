# Session 2 benchmark

## Published assignment results

Measured on 19 December 2026 (IST), using six identical tweet-analysis fixtures and the same starting topic catalogue.

| Model | Task success | First-pass valid JSON | Final valid JSON | Median first output | Median latency | Estimated total cost (USD) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| gpt-6-luna | 4/6 (66.7%) | 7/7 (100%) | 7/7 (100%) | 1,067 ms | 1,867 ms | $0.0006871 |
| gpt-6.3-astra | 5/6 (83.3%) | 8/8 (100%) | 8/8 (100%) | 1,654 ms | 3,988 ms | $0.062760 |

The live run required no validation retries. Task success includes the accuracy of the analysis and expected topic decision. Full task-level evaluation and original evidence are available below.

[Published results](session-2-results.md) · [Original measured evidence](session-2-evidence.json)

The browser extension and CLI use the same six fixed synthetic tweets and topic catalogue in `benchmark-fixtures.mjs`, the same analysis pipeline, schemas, streaming and single validation retry. No X account is needed. The runner requires Node.js 22 or newer, provider access and compatible model IDs.

## Reproduce the published comparison

Configure `OPENAI_API_KEY` privately in your shell, then run from the repository root:

```sh
node benchmarks/session-2.mjs
```

The default pair is GPT-6 Luna and GPT-6.3 Astra, matching the original measured run. Live requests may incur charges.

## Select your own providers or models

Choose two model IDs from the same or different providers. Set `BENCHMARK_MODEL_1` and `BENCHMARK_MODEL_2` to override each selected slot independently.

```sh
BENCHMARK_MODEL_1=gpt-6-luna BENCHMARK_MODEL_2=gpt-5.4-nano node benchmarks/session-2.mjs

BENCHMARK_PROVIDERS=openai,gemini BENCHMARK_MODEL_1=gpt-6-luna BENCHMARK_MODEL_2=gemini-2.5-flash node benchmarks/session-2.mjs

BENCHMARK_PROVIDERS=gemini,ollama BENCHMARK_MODEL_1=gemini-2.5-flash BENCHMARK_MODEL_2=qwen2.5:3b node benchmarks/session-2.mjs
```

Supported providers are `openai`, `gemini`, `openrouter` and `ollama`. Configure the corresponding `OPENAI_API_KEY`, `GEMINI_API_KEY` or `OPENROUTER_API_KEY` privately. Ollama needs its models installed and server running; optionally set `OLLAMA_BASE_URL`. Provider-specific model overrides such as `OPENAI_MODEL` and `OPENAI_MODEL_2` remain supported. The slot variables take precedence. Set `GEMINI_USD_PER_MILLION_INPUT` and `GEMINI_USD_PER_MILLION_OUTPUT` to account-specific billing rates when appropriate; use zero for a confirmed free tier.

## Results

Each run emits JSON lines and saves a Markdown summary and detailed JSON evidence under a unique `benchmark-runs/` subdirectory. Set `BENCHMARK_OUTPUT_DIR` to choose another new directory. The original published assignment artifacts remain intact.

Expected topic matches are automatically scored from each final decision, including review decisions. Review factual accuracy of summaries, key points and practical relevance before recording full task success. First-attempt and final JSON validity use requested stages as the denominator. First output is measured at receipt of the first text delta. Total latency includes topic resolution and retries. Missing usage or pricing is marked unavailable.

## Demo

[YouTube demonstration](https://youtu.be/5M88pOBtVx8)

Run `node --test tests/ai.test.mjs` for deterministic validation retry and topic-resolution tests.
