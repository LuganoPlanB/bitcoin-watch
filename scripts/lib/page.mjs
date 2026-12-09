export const escapeHtml = (value) => value.replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

export const publicEntries = (topic) => topic.entries.filter((entry) => entry.status === 'published');

export function page({ title, description, body, base = './', siteTitle = 'Bitcoin Watch' }) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <link rel="preload" href="${base}assets/fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="${base}assets/research.css">
</head>
<body>
  <a class="skip-link" href="#_main">Skip to content</a>
  <header class="site-header shell">
    <a class="site-name" href="${base}">${escapeHtml(siteTitle)}</a>
    <nav aria-label="Main navigation"><a href="${base}#dossiers">Research topics</a><a href="${base}bips/">BIP index</a><a href="${base}projects/">Core projects</a><a href="${base}forum/">Forum</a></nav>
  </header>
  <main id="_main" class="shell" tabindex="-1">
${body}
  </main>
  <footer class="site-footer shell">
    <p>Reading order is editorial. Links lead directly to the original sources.</p>
    <p><a href="https://github.com/LuganoPlanB/bitcoin-watch">Contribute on GitHub</a></p>
    <p><a href="https://github.com/bitcoin/bips">BIP source repository</a> <span aria-hidden="true">·</span> <a href="https://github.com/bitcoin/bitcoin/projects">Bitcoin Core projects on GitHub</a></p>
  </footer>
</body>
</html>
`;
}
