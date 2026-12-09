export function forumPost(id, overrides = {}) {
  return { id, topic_id: 24, category_id: 7, topic_slug: 'protocol-research', topic_title: 'Protocol research',
    post_number: id, post_type: 1, username: 'satoshi', name: 'Satoshi', user_id: 51,
    created_at: new Date(Date.UTC(2026, 11, 8, 0, id)).toISOString(), reactions: [],
    actions_summary: [{ id: 2, count: 100 }], cooked: '<p>never persist</p>', ...overrides };
}

export function forumTransport({ posts = [forumPost(1)], status = 200, metadataStatus = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (href, request) => {
    const url = new URL(href);
    if (url.origin !== 'https://delvingbitcoin.org' || request.credentials !== 'omit' || request.redirect !== 'error') {
      throw new Error('Unapproved forum transport.');
    }
    calls.push(url.pathname + url.search);
    if (status !== 200) return new Response(null, { status });
    if (url.pathname === '/posts.json') {
      const before = Number(url.searchParams.get('before')) || Infinity;
      return Response.json({ latest_posts: posts.filter(post => post.id < before).sort((a, b) => b.id - a.id).slice(0, 50) });
    }
    if (metadataStatus !== 200) return new Response(null, { status: metadataStatus });
    if (url.pathname === '/latest.json') {
      return Response.json({ topic_list: { topics: [{ id: 24, tags: [{ id: 3, name: 'softfork', slug: 'softfork' }] }] } });
    }
    if (url.pathname === '/categories.json') {
      return Response.json({ category_list: { categories: [{ id: 7, name: 'Protocol Design', slug: 'protocol-design' }] } });
    }
    throw new Error('Unexpected discussion request.');
  };
  return { calls, fetchImpl };
}
