import { refreshForumSnapshot } from './lib/forum.mjs';

try {
  if (process.argv.length !== 2) throw new Error('Usage: node scripts/refresh-forum.mjs');
  const snapshot = await refreshForumSnapshot();
  console.log(`Delving Bitcoin: ${snapshot.posts.length} retained public posts${snapshot.error ? ` (${snapshot.error})` : ''}.`);
  if (snapshot.error) process.exitCode = 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
