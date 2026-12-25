import { summarizeUsage } from './ai-usage.mjs';
import { storageSnapshot } from './catalog.mjs';
export const agentPrefix = 'ai:agent-run:';
export const now = () => new Date().toISOString();
export function metrics(run) {
  // A failed or interrupted request may still incur charges. Do not omit it.
  const usage = summarizeUsage(
    run,
    run.log.map((entry) => entry.usage),
  );
  const tools = run.log.filter((e) => e.toolStarted && e.call.name !== 'finish');
  const successful = tools.filter((e) => e.result && !e.result.error).length;
  const perTool = {};
  for (const t of tools) {
    const row = (perTool[t.call.name] ??= { attempts: 0, successful: 0 });
    row.attempts++;
    if (t.result && !t.result.error) row.successful++;
  }
  return {
    modelCalls: run.log.length,
    toolCalls: tools.length,
    successful,
    perTool,
    elapsedMs: run.log.at(-1)?.elapsedMs ?? 0,
    ...usage,
  };
}
export function summary(run) {
  const m = metrics(run);
  return [
    m.modelCalls + ' model calls',
    m.successful + '/' + m.toolCalls + ' tools succeeded',
    (m.elapsedMs / 1000).toFixed(1) + ' s',
    m.complete ? (m.input + m.output).toLocaleString('en-US') + ' tokens' : 'Tokens unavailable',
    m.cost == null ? 'Cost unavailable' : '~$' + m.cost.toFixed(4),
  ].join(' · ');
}
export async function saveEvidence(storage, run) {
  run.metrics = metrics(run);
  await storage.set({ [agentPrefix + run.id]: structuredClone(run) });
}
export async function agentHistory(storage) {
  const entries = await storageSnapshot(storage, (key) => key.startsWith(agentPrefix));
  return Object.values(entries).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}
// Check transcript continuity independently of tool success or recommendation quality.
export function transcriptComplete(run) {
  const { log, answer, goal } = run;
  if (run.status !== 'Completed' || !goal || !answer || !Array.isArray(log) || log.length < 2)
    return false;
  // Chrome storage may return object properties in a different order.
  const same = (a, b) =>
    a === b ||
    Boolean(
      a &&
        b &&
        typeof a === 'object' &&
        typeof b === 'object' &&
        Array.isArray(a) === Array.isArray(b) &&
        Object.keys(a).length === Object.keys(b).length &&
        Object.keys(a).every((key) => Object.hasOwn(b, key) && same(a[key], b[key])),
    );
  try {
    return (
      log.at(-1).call.name === 'finish' &&
      same(answer, log.at(-1).result) &&
      log.some((e) => e.toolStarted && e.call.name !== 'finish' && !e.result.error) &&
      log.every((entry, i) => {
        const { history, step, goal: requestGoal } = JSON.parse(entry.prompt);
        return (
          entry.step === i + 1 &&
          step === entry.step &&
          requestGoal === goal &&
          entry.response !== undefined &&
          entry.result &&
          entry.callId &&
          entry.responseSchema &&
          (entry.result.error || same(JSON.parse(entry.response).action, entry.call)) &&
          Array.isArray(history) &&
          history.length === i &&
          history.every(
            (previous, j) =>
              previous.callId === log[j].callId &&
              previous.response === log[j].response &&
              same(previous.call, log[j].call) &&
              same(previous.result, log[j].result),
          )
        );
      })
    );
  } catch {
    return false;
  }
}
