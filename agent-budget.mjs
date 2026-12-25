// This limits output tokens per OpenAI agent request, never total billed spend.
export const maxAgentOutput = 2000;

// No current adapter can attest an all-in per-run ceiling. A future adapter must
// cover the entire run (including retries), even when usage reports are absent.
// Never substitute estimated token counts or the short-context rate table here.
export function checkRunLimit(value) {
  const amount = String(value ?? '').trim();
  if (!amount) return;
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(amount)) {
    throw Error('Enter a USD amount such as 0.10. No model request sent.');
  }
  throw Error(
    'Run blocked. This provider cannot guarantee a $' + Number(amount).toFixed(2) +
    ' total limit across all turns and retries. No model request sent.',
  );
}
