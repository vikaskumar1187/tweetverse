# Session 3 · Two-minute historical walkthrough

This is a recording plan, not a video. The local viewer displays two archived v1.31.0 runs from fictional posts in the current plugin's history UI. It does not execute an agent or prove current provider behavior.

## Open locally

From the repository root on this Mac, with the existing Playwright and Chromium installation:

```sh
env -i PATH="$PATH" HOME="$HOME" NODE_PATH=/opt/homebrew/lib/node_modules node benchmarks/curator-history/replay.cjs
```

The [launcher](replay.cjs) opens a disposable Chromium profile offline and loads only [organization](chrome-organize.json) and [retrieval](chrome-retrieve.json) as history. It adds a historical label to the preview window. The provider setup notice is expected. Leave providers unconfigured. Record only this window and keep the label visible. Close the window to finish. Add `--check` to validate headlessly and exit.

## Suggested shots

| Time | Show | Explain |
| --- | --- | --- |
| 0:00–0:15 | The historical label and two runs | “These are archived examples with fictional bookmarks. No model is running during this recording.” Explain that a model needs local tools to know which posts and topics exist. |
| 0:15–0:45 | Expand the older four-turn run with the goal beginning “Suggest an existing topic”. Open the first three steps. | Search found post 701. The saved check and hierarchy lookup supplied facts for the proposed topic. Show the final answer and the recorded approval under Your decisions. |
| 0:45–1:15 | Open the newer eight-turn run. Expand topic lookup, thread and link extraction. | The agent found the same post through its parent topic, then inspected a stored continuation. Point out each action's purpose, inputs and returned evidence. |
| 1:15–1:45 | Expand turns 5 and 6. In turn 6, expand Full prompt with prior turns. | The saved check rejected reply 702. The next request carried the error forward and used root ID 701. Show the schema and corrected result. |
| 1:45–2:00 | Show the final draft, tool scores and transcript status | Six of seven tool calls succeeded. The list was proposed, not saved. Point out the evidence controls without copying or downloading anything. |

A replay can demonstrate inspection and recovery. If the evaluator expects a new run from clicking Run agent to the final response, this walkthrough alone cannot establish it. The owner still needs to record, review and provide the required YouTube and repository links.
