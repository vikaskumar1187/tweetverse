import {summarizeUsage} from './ai-usage.mjs';

export function createRunTrace(target, now = () => performance.now()) {
  const start = now();
  const calls = new Map();
  let firstMs = null;
  function event(event) {
    const id = event.stage + ':' + event.attempt;
    if (event.type === 'start') {
      calls.set(id, {stage:event.stage, attempt:event.attempt, input:structuredClone(event.input),
        prompt:event.prompt, schema:structuredClone(event.schema), retryReason:event.error, raw:'',
        startedMs:now()-start, firstMs:null, totalMs:null, valid:false});
      return;
    }
    const call = calls.get(id);
    if (!call) return;
    if (event.type === 'text') {
      firstMs ??= now()-start;
      call.firstMs ??= now()-start-call.startedMs;
      call.raw += event.delta;
    } else if (event.type === 'usage') {
      call.usage = structuredClone(event.usage);
    } else if (['valid','invalid','failed'].includes(event.type)) {
      call.totalMs = now()-start-call.startedMs;
      call.valid = event.type === 'valid';
      call.status = event.type;
      call.error = event.error;
      if (event.raw !== undefined) call.raw = event.raw;
    }
  }
  function finish() {
    const attempts = [...calls.values()].map(call => ({
      ...call, totalMs:call.totalMs ?? now()-start-call.startedMs,
      status:call.status ?? 'interrupted', usageSummary:summarizeUsage(target,[call.usage])
    }));
    const usage = summarizeUsage(target, attempts.map(call=>call.usage));
    return {firstMs, totalMs:now()-start, attempts, usage};
  }
  return {event,finish};
}

export function validationCounts(cases) {
  const stages = cases.flatMap(item => {
    const groups = new Map();
    for (const call of item.calls ?? []) {
      const stage = call.stage ?? 'analysis';
      if (!groups.has(stage)) groups.set(stage,[]);
      groups.get(stage).push(call);
    }
    return [...groups.values()];
  });
  return {
    stages:stages.length,
    firstValid:stages.filter(group=>group.find(call=>call.attempt===1)?.valid).length,
    finalValid:stages.filter(group=>group.at(-1)?.valid).length,
    attempts:stages.flat().length,
    validAttempts:stages.flat().filter(call=>call.valid).length
  };
}

export function downloadEvidence(filename, data, type = 'application/json') {
  const blob = new Blob([typeof data === 'string' ? data : JSON.stringify(data,null,2)],{type});
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
