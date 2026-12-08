import { escapeHtml, page, publicEntries } from './page.mjs';

/** Local editorial fixture only; collection and publishing are separate operations. */
export function buildBitcoinSite(data, topics = []) {
  if (![data?.title, data?.description, data?.featuredTopicId].every((value) => typeof value === 'string' && value.trim())) {
    throw new Error('Bitcoin Watch data requires title, description and featuredTopicId.');
  }
  const featured = topics.find((topic) => topic.id === data.featuredTopicId);
  if (!featured) throw new Error('data/bitcoin-watch.json: featuredTopicId must identify a Markdown dossier in content/topics/.');
  const moreTopics = topics.filter((topic) => topic.id !== featured.id);
  return {
    'index.html': page({
      title: data.title, description: data.description, siteTitle: data.title,
      body: `    <section id="dossiers" class="featured" aria-labelledby="featured-topic">
      <h1 id="featured-topic"><a href="./topics/${featured.id}/">${escapeHtml(featured.title)}</a></h1>
      <a class="primary-link" href="./topics/${featured.id}/#_reading-list">Read the dossier</a>
      <p class="research-question">${escapeHtml(featured.introduction[0])}</p>
      <p class="meta">${publicEntries(featured).length} curated sources · Curated by ${escapeHtml(featured.curator)}</p>
      <p class="lede">${escapeHtml(data.description)}</p>
    </section>
${moreTopics.length ? `    <section class="topic-directory" aria-labelledby="more-topics">
      <h2 id="more-topics">More research topics</h2>
      <ul>${moreTopics.map((topic) => `<li><a href="./topics/${topic.id}/">${escapeHtml(topic.title)}</a></li>`).join('')}</ul>
    </section>` : ''}`,
    }),
  };
}
