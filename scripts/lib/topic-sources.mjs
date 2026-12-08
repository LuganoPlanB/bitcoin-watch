import { mergeSourceEvents, readSource } from './source-readers.mjs';

/** Separate records keyed by Markdown IDs. The input topics and editorial fields remain untouched. */
export async function readTopicSources(topics, { config = {}, previous = [], ...options } = {}) {
  const records = [];
  for (const topic of topics) {
    for (const entry of topic.entries.filter((source) => source.status === 'published')) {
      const current = await readSource(entry, { ...options, config: config.topics?.[topic.id]?.[entry.id] ?? {} });
      const prior = previous.find((record) => record.topicId === topic.id && record.entryId === entry.id);
      records.push({ topicId: topic.id, ...mergeSourceEvents(prior, current) });
    }
  }
  return records;
}
