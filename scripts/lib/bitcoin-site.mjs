const escapeHtml = (value) => value.replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

/** Local editorial fixture only; collection and publishing are separate operations. */
export function buildBitcoinSite(data) {
  const values = [data?.title, data?.description, data?.featuredTopic?.title, data?.featuredTopic?.introduction];
  if (!values.every((value) => typeof value === 'string' && value.trim())) {
    throw new Error('Bitcoin Watch data requires title, description and featuredTopic title/introduction.');
  }
  const [title, description, topic, introduction] = values.map(escapeHtml);
  return {
    'index.html': `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="description" content="${description}">
</head>
<body>
  <header><a href="./">${title}</a></header>
  <main>
    <h1>${title}</h1>
    <p>${description}</p>
    <section aria-labelledby="featured-topic">
      <h2 id="featured-topic">${topic}</h2>
      <p>${introduction}</p>
      <p>The curated reading list is being prepared.</p>
    </section>
  </main>
  <footer><p>Build foundation · local editorial fixture · no live collection</p></footer>
</body>
</html>
`,
  };
}
