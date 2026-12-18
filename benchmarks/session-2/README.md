# Session 2 benchmark

## Published assignment results

Measured on 19 December 2026 (IST), using six identical tweet-analysis fixtures and the same starting topic catalogue.

| Model | Task success | First-pass valid JSON | Final valid JSON | Median first output | Median latency | Estimated total cost (USD) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| gpt-6-luna | 4/6 (66.7%) | 7/7 (100%) | 7/7 (100%) | 1,067 ms | 1,867 ms | $0.0006871 |
| gpt-6.3-astra | 5/6 (83.3%) | 8/8 (100%) | 8/8 (100%) | 1,654 ms | 3,988 ms | $0.062760 |

The live run required no validation retries. Task success includes the accuracy of the analysis and expected topic decision. Full task-level evaluation and original evidence are available below.

[Published results](session-2-results.md) · [Original measured evidence](session-2-evidence.json)

The browser extension and CLI use the same six fixed synthetic tweets and topic catalogue in `fixtures.mjs`, the same analysis pipeline, schemas, streaming and single validation retry. No X account is needed. The runner requires Node.js 22 or newer, provider access and compatible model IDs.

## Setup

Clone the repository and use Node.js 22 or newer. Run the following commands from the repository root. No npm installation or companion service is required for direct cloud API calls.

```sh
git clone https://github.com/vikaskumar1187/tweetverse.git
cd tweetverse
node --version
node benchmarks/session-2/run.mjs --help
```

### 1. Configure credentials

Set only the keys for the providers you intend to use. In macOS/Linux Bash or Zsh, enter each key invisibly when prompted by the corresponding command:

```sh
read -rs OPENAI_API_KEY; export OPENAI_API_KEY
read -rs GEMINI_API_KEY; export GEMINI_API_KEY
read -rs OPENROUTER_API_KEY; export OPENROUTER_API_KEY
```

Execute individual lines as needed; each command waits for invisible input. Enter your key and press Return. If the variables are already configured in your shell, skip the corresponding line. These commands do not print the key.

On Windows PowerShell 7.2 or later, use the equivalent session environment variables, for example `$env:OPENAI_API_KEY = Read-Host "OpenAI key" -MaskInput`.

Ollama requires no API key. Install and start Ollama, download the models you intend to use, and configure the local endpoint if necessary:

```sh
ollama pull qwen2.5:3b
ollama pull llama3.2:3b
export OLLAMA_BASE_URL=http://localhost:11434
```

Start `ollama serve` in a separate terminal if the Ollama service is not already running.

### 2. Discover available models

Use your own provider credentials to retrieve compatible model IDs before selecting the pair.

```sh
node benchmarks/session-2/run.mjs --list-models openai
node benchmarks/session-2/run.mjs --list-models gemini
node benchmarks/session-2/run.mjs --list-models openrouter
node benchmarks/session-2/run.mjs --list-models ollama
```

Choose IDs returned by your configured provider. Availability depends on account access or locally installed models.

### 3. Select and run two models

**A. Same provider, shared API key**

The default reproduces the published OpenAI comparison (GPT-6 Luna versus GPT-6.3 Astra):

```sh
node benchmarks/session-2/run.mjs
```

Choose another pair, using the same `OPENAI_API_KEY` for both:

```sh
BENCHMARK_PROVIDERS=openai,openai \
BENCHMARK_MODEL_1=gpt-6-luna \
BENCHMARK_MODEL_2=gpt-5.4-nano \
node benchmarks/session-2/run.mjs
```

**B. Different providers, separate API keys**

Configure `OPENAI_API_KEY` and `GEMINI_API_KEY`, then run:

```sh
BENCHMARK_PROVIDERS=openai,gemini \
BENCHMARK_MODEL_1=gpt-6-luna \
BENCHMARK_MODEL_2=gemini-2.5-flash \
node benchmarks/session-2/run.mjs
```

To compare a cloud model with a local model, configure the cloud key and install the Ollama model:

```sh
BENCHMARK_PROVIDERS=gemini,ollama \
BENCHMARK_MODEL_1=gemini-2.5-flash \
BENCHMARK_MODEL_2=qwen2.5:3b \
node benchmarks/session-2/run.mjs
```

Any two distinct model IDs from the supported providers are allowed. Live requests may incur charges.

**C. Same provider, separate API accounts**

Set two independently named environment variables:

```sh
read -rs OPENAI_API_KEY_ACCOUNT_A; export OPENAI_API_KEY_ACCOUNT_A
read -rs OPENAI_API_KEY_ACCOUNT_B; export OPENAI_API_KEY_ACCOUNT_B
```

Copy the example configuration to a local file:

```sh
cp benchmarks/session-2/config.example.json ./benchmark-config.json
```

Edit `benchmark-config.json` using these fields (omit the optional schema reference in the copied file, or adjust its relative path):

```json
{
  "mode": "analysis",
  "targets": [
    {
      "provider": "openai",
      "model": "gpt-6-luna",
      "apiKeyEnv": "OPENAI_API_KEY_ACCOUNT_A"
    },
    {
      "provider": "openai",
      "model": "gpt-6.3-astra",
      "apiKeyEnv": "OPENAI_API_KEY_ACCOUNT_B"
    }
  ]
}
```

```sh
node benchmarks/session-2/run.mjs --config ./benchmark-config.json
```

The same configuration format supports mixed providers. For example, change the second target's provider to `gemini`, model to `gemini-2.5-flash` and `apiKeyEnv` to `GEMINI_API_KEY`. For a local Ollama target omit `apiKeyEnv` and optionally set `baseUrl` to a loopback URL. The [configuration schema](config.schema.json) defines all accepted fields.

### 4. Run from the browser extension

1. Install the latest [Chrome or Firefox build](../../README.md).
2. Open the Tweetverse shelf and choose **AI Providers**.
3. Select a provider, enter its masked API key, and choose **Connect & load models** followed by **Test & save**.
4. For one provider and shared key, use its cached catalogue to select both model IDs. For an additional provider or separate account, add another configured target with its own credential. For Ollama, select its loopback server and installed model.
5. Open **Compare models**, select the first and second model, and choose **Analyze** (the assignment baseline), **Chat** or **Suggest topic**.
6. Run the six tasks on both models, review their answers, and export the Markdown table and JSON evidence.

### 5. Select another task or output directory

```sh
node benchmarks/session-2/run.mjs --mode chat --output ./my-chat-run
node benchmarks/session-2/run.mjs --mode topic --output ./my-topic-run
```

Provider-specific overrides such as `OPENAI_MODEL` and `OPENAI_MODEL_2` are also supported; explicit slot variables take precedence. For Gemini cost estimation, set `GEMINI_USD_PER_MILLION_INPUT` and `GEMINI_USD_PER_MILLION_OUTPUT` to your account's applicable billing rates; use zero for a confirmed free tier.

## Results

Each run emits JSON lines and saves a Markdown summary and detailed JSON evidence under a unique `benchmark-runs/session-2/` subdirectory. Set `BENCHMARK_OUTPUT_DIR` or `--output` to choose another new directory. The CLI checks that the destination is new before making requests, and exits with a nonzero status if configuration or provider requests fail. Failed attempts are retained in the evidence. The original published assignment artifacts remain intact.

Expected topic matches are automatically scored from each final decision, including review decisions. Review factual accuracy of summaries, key points and practical relevance before recording full task success. First-attempt and final JSON validity use requested stages as the denominator. First output is measured at receipt of the first text delta. Total latency includes topic resolution and retries. Missing usage or pricing is marked unavailable.

## Demo

[YouTube demonstration](https://youtu.be/5M88pOBtVx8)

Run `node --test tests/ai.test.mjs` for deterministic validation retry and topic-resolution tests.


## Configuration contract

| Provider | Credential environment variable | Model ID example | API endpoint used |
| --- | --- | --- | --- |
| OpenAI | `OPENAI_API_KEY` | `gpt-6-luna` | `https://api.openai.com/v1/chat/completions` |
| Gemini | `GEMINI_API_KEY` | `gemini-2.5-flash` | `https://generativelanguage.googleapis.com/v1beta/models/{model}:streamGenerateContent` |
| OpenRouter | `OPENROUTER_API_KEY` | `google/gemini-2.5-flash-lite` | `https://openrouter.ai/api/v1/chat/completions` |
| Ollama | None | `qwen2.5:3b` | `http://localhost:11434/api/chat` |

Discover models for any provider using:

```sh
node benchmarks/session-2/run.mjs --list-models openai
node benchmarks/session-2/run.mjs --help
```

For a reusable configuration copy [config.example.json](config.example.json), edit the two target entries, then run:

```sh
node benchmarks/session-2/run.mjs --config benchmarks/session-2/config.example.json
node benchmarks/session-2/run.mjs --mode chat --output ./my-chat-run
```

The [configuration schema](config.schema.json) defines allowed fields. Each target uses a provider and exact model ID; optional `apiKeyEnv` identifies an environment variable (use distinct names for separate API accounts). Ollama may set a loopback `baseUrl`. Credentials themselves never belong in JSON or Git. A supplied config file defines both targets; CLI mode/output override environment values, which override file defaults. Without a config file, provider and model environment variables select the pair.

The same fixtures, mode-specific prompts and response schemas are shared with the UI through [the analysis module](../../ai-analysis.mjs), which defines the JSON response schemas. In the extension, choose Compare Models, select two models and choose Analyze, Chat or Suggest topic. Both runners export evidence with the fixed fixtures, topic paths, each model's case results, individual attempts, raw output, schema, timings, validation and usage. The historic live evidence remains the original export.
