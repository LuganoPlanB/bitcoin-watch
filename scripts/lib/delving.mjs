export const DELVING_URL = 'https://delvingbitcoin.org';

export function delvingTopicId(url) {
  if (url.origin !== DELVING_URL || url.username || url.password || url.search || url.hash) return null;
  const match = /^\/t\/(?:[^/]+\/)?([1-9]\d*)\/?$/.exec(url.pathname);
  const number = Number(match?.[1]);
  return Number.isSafeInteger(number) ? number : null;
}
