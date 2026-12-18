export const paths = ['go', 'go → concurrency', 'javascript', 'javascript → concurrency', 'system design', 'system design → caching'];
export const cases = [
  {id: 'existing', tweet: 'In Go, start an independent task with the go keyword. Use a WaitGroup to wait until the goroutines finish.', expected: 'go → concurrency'},
  {id: 'alias', tweet: 'Golang concurrency tip: let the sender close a channel after the last value. Receivers can range until the channel closes.', expected: 'go → concurrency'},
  {id: 'branch', tweet: 'JavaScript concurrency tip: Promise.all starts no work by itself. It observes promises you already created and rejects when one rejects.', expected: 'javascript → concurrency'},
  {id: 'child', tweet: 'Our next deep dive is cache stampede prevention. We will cover coalescing concurrent cache misses and jittering expirations.', expected: 'system design → caching → cache stampede prevention'},
  {id: 'sibling', tweet: 'New Go series: interfaces and implicit implementation. We will cover method sets and interface composition as a standalone subject.', expected: 'go → interfaces'},
  {id: 'ambiguous', tweet: 'Comparing Go goroutines with JavaScript promises today. Both examples get equal time, and neither language is the primary subject.', expected: 'review'}
];

