const string = (description) => ({ type: 'string', description });
const object = (properties) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const ids = {
  type: 'array',
  items: string('Exact returned string ID'),
  description: 'Unique search result IDs, 1–20',
};
const query = string('Literal phrase or empty string for all');
const tools = {
  search_tweets: [
    'Search selected library, newest first.',
    {
      query,
      author: string('Handle or empty'),
      since: string('Inclusive YYYY-MM-DD or empty'),
      through: string('Inclusive YYYY-MM-DD or empty'),
    },
  ],
  find_by_topic: [
    'Look up posts by existing topic and account category, not by text. Empty path means any. Use get_topic_hierarchy first if needed.',
    {
      topic: string('Full topic path or empty'),
      category: string('Full account category or empty'),
      match: {
        description: 'Include descendants or require exact paths',
        type: 'string',
        enum: ['branch', 'exact'],
      },
      source: {
        description: 'Restrict results within the selected collection',
        type: 'string',
        enum: ['all', 'saved', 'bookmarks'],
      },
    },
  ],
  get_tweet_thread: ['Inspect stored context only.', { id: string('Search result ID') }],
  check_saved_tweets: ['Check My Feed and possible repeats.', { ids }],
  extract_resources: ['Read actual links from stored posts and continuations.', { ids }],
  get_topic_hierarchy: ['Find existing post topic paths.', { query }],
  create_reading_list: [
    'Propose a draft for user approval. No storage writes.',
    {
      title: string('Short title'),
      ids: { ...ids, description: '1–5 checked IDs in reading order' },
    },
  ],
  finish: [
    'Answer with up to five supported results. Empty is valid.',
    {
      summary: string('Answer, limitations and suggested follow-up'),
      picks: {
        type: 'array',
        items: object({
          id: string('Checked ID'),
          reason: string('Brief evidence'),
          topic: string('Exact returned path or empty'),
        }),
      },
    },
  ],
};
export const schema = object({
  purpose: string('Short user-facing action label'),
  action: {
    anyOf: Object.entries(tools).map(([name, [description, args]]) => ({
      ...object({ name: { type: 'string', enum: [name] }, ...args }),
      description,
    })),
  },
});
export function schemaFor(library) {
  if (!library.organize) return schema;
  const anyOf = schema.properties.action.anyOf.filter(
    (s) => !['find_by_topic', 'create_reading_list'].includes(s.properties.name.enum[0]),
  );
  return object({ purpose: schema.properties.purpose, action: { anyOf } });
}
export function availableSchema(library, log) {
  const base = schemaFor(library);
  const good = log.filter((entry) => entry.result && !entry.result.error);
  const has = (name) => good.some((entry) => entry.call.name === name);
  const searched = has('search_tweets') || has('find_by_topic');
  const found = good.some((entry) => entry.result.results?.length);
  const checked = has('check_saved_tweets'),
    topics = has('get_topic_hierarchy');
  const anyOf = base.properties.action.anyOf.filter((option) => {
    const name = option.properties.name.enum[0];
    if (!searched)
      return library.organize
        ? name === 'search_tweets'
        : ['get_topic_hierarchy', 'search_tweets', 'find_by_topic'].includes(name);
    if (!found)
      return ['finish', 'search_tweets', 'find_by_topic', 'get_topic_hierarchy'].includes(name);
    if (library.organize) {
      if (name === 'search_tweets') return false;
      if (name === 'get_topic_hierarchy') return !topics;
      if (name === 'check_saved_tweets') return !checked;
      if (name === 'finish') return checked && topics;
    }
    if (name === 'create_reading_list') return checked;
    return true;
  });
  const finish = anyOf.find((o) => o.properties.name.enum[0] === 'finish');
  if (finish) {
    const paths = good
      .filter((e) => e.call.name === 'get_topic_hierarchy')
      .flatMap((e) => e.result.topics ?? e.result);
    const constrained = structuredClone(finish);
    constrained.properties.picks.items.properties.topic.enum = [...new Set(['', ...paths])];
    anyOf[anyOf.indexOf(finish)] = constrained;
  }
  return object({ purpose: base.properties.purpose, action: { anyOf } });
}
export const demand = (ok, message) => {
  if (!ok) throw Error(message);
};
export function validate(value, spec) {
  if (spec.enum)
    demand(
      spec.enum.includes(value),
      'Choose an allowed value: ' + spec.enum.map((x) => JSON.stringify(x)).join(', '),
    );
  if (spec.anyOf) {
    const choice = spec.anyOf.find((s) => s.properties.name.enum.includes(value?.name));
    demand(choice, 'Choose a listed tool for this turn. Check its prerequisites.');
    return validate(value, choice);
  }
  if (spec.type === 'object') {
    demand(
      value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        Object.keys(value).length === spec.required.length &&
        spec.required.every((k) => Object.hasOwn(value, k)),
      'Use exactly these fields: ' + spec.required.join(', '),
    );
    for (const key of spec.required) validate(value[key], spec.properties[key]);
  } else if (spec.type === 'array') {
    demand(Array.isArray(value) && value.length <= 20, 'Use an array of at most 20 items.');
    value.forEach((item) => validate(item, spec.items));
  } else
    demand(
      typeof value === 'string' && value.length <= 1000,
      'Use short string values, including IDs.',
    );
}
