// Scripted teaching example. No live account, model or payment system.
const topic = 'Retries and idempotency in a payment API';
const category = 'System design';
const accounts = [
  {handle:'sim_client', topics:['System design → Clients'], posts:[
    {id:'1', text:'The payment timed out after the bank charged us. A timeout means the reply is missing, not necessarily the charge.'},
    {id:'2', text:'We wait longer between retries and add a random delay so clients do not all retry at once.'},
    {id:'3', text:'A new bicycle made the weekend ride much easier.'}
  ]},
  {handle:'sim_api', topics:['System design → APIs'], posts:[
    {id:'4', text:'Reuse one idempotency key for the same payment. Our API returns the saved result instead of charging again.'},
    {id:'5', text:'Even a delayed retry can double-charge. Our server checks the payment key before it issues a charge.'}
  ]},
  {handle:'sim_ops', topics:[category], posts:[], issue:'Protected account.'}
];

const ideas = [
  {
    kind:'connection',
    idea:'A payment can succeed even when the reply gets lost. Reusing a payment ID tells the API that the retry is the same purchase.',
    impact:'The customer can get the original result without paying twice. That is idempotency.',
    sources:[
      {id:'1',quote:'The payment timed out after the bank charged us.'},
      {id:'4',quote:'Reuse one idempotency key for the same payment. Our API returns the saved result instead of charging again.'}
    ],
    context:'The posts do not say how long the API remembers a key.'
  },
  {
    kind:'difference',
    idea:'Backoff changes when clients retry. Checking the key changes whether the server charges again.',
    impact:'Random delays spread out traffic. Waiting alone cannot prevent duplicate payments.',
    sources:[
      {id:'2',quote:'We wait longer between retries and add a random delay so clients do not all retry at once.'},
      {id:'5',quote:'Even a delayed retry can double-charge. Our server checks the payment key before it issues a charge.'}
    ],
    context:'The server’s handling of simultaneous requests is unknown.'
  }
];

const turns = [
  {purpose:'Confirm the three system design accounts and time window.',action:{name:'resolve_accounts'}},
  {purpose:'Check public timelines for payment examples and coverage gaps.',action:{name:'fetch_timelines'}},
  {purpose:'Inspect the four payment posts and skip the bicycle update.',action:{name:'inspect_posts',ids:['1','2','4','5']}},
  {purpose:'Connect the lost reply to key reuse and compare timing with duplicate prevention.',action:{name:'explain_topic',ideas}}
].map(turn => ({...turn,purpose:'SIMULATION · ' + turn.purpose}));

module.exports = {topic, category, accounts, turns};
