import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Serve only the explicit publish directory, bound to loopback by the CLI. */
export function createPreviewServer(root = resolve('_site')) {
  return createServer(async (request, response) => {
    try {
      const path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      const target = resolve(root, `.${path.endsWith('/') ? `${path}index.html` : path}`);
      if (!target.startsWith(`${root}${sep}`)) {
        response.writeHead(403).end('Forbidden');
        return;
      }
      const body = await readFile(target);
      const contentType = target.endsWith('.html') ? 'text/html; charset=utf-8'
        : target.endsWith('.css') ? 'text/css; charset=utf-8'
          : target.endsWith('.js') ? 'text/javascript; charset=utf-8'
          : target.endsWith('.woff2') ? 'font/woff2'
            : target.endsWith('.txt') ? 'text/plain; charset=utf-8' : 'application/octet-stream';
      response.writeHead(200, { 'Content-Type': contentType });
      response.end(body);
    } catch (error) {
      response.writeHead(error instanceof URIError ? 400 : 404).end('Not found');
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT ?? 8080);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT must be an integer from 0 to 65535.');
  const server = createPreviewServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Bitcoin Watch preview: http://127.0.0.1:${server.address().port}/ (_site/)`);
  });
}
