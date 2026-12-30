// FACEIT match links for the web version on Render (render.yaml): a small
// HTTP server around api/faceit.js, the same handler Vercel runs as a
// function. The static site lives on another onrender.com host and calls it
// directly, so it answers with CORS headers. The FACEIT key stays here.
//
//   PORT                   set by Render
//   FACEIT_API_KEY         server-side key from developers.faceit.com
//   FACEIT_DOWNLOADS_TOKEN if the Downloads API access came as a separate token
//   ALLOWED_ORIGINS        optional, comma-separated: only these sites may use it
//                          (e.g. https://cs2demo.onrender.com); default: any
import http from 'node:http';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const handler = createRequire(import.meta.url)('../api/faceit.js');
const allowed = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);

export function createServer() {
  return http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (origin && (!allowed.length || allowed.includes(origin))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Accept');
      res.setHeader('Access-Control-Max-Age', '86400');
      res.statusCode = 204;
      res.end();
      return;
    }
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/' || path === '/healthz') {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('ok');
      return;
    }
    if (path !== '/api/faceit') {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'Not found' }));
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      res.setHeader('Allow', 'GET, OPTIONS');
      res.end();
      return;
    }
    try {
      await handler(req, res);
    } catch (err) {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: `Ошибка: ${err.message}` }));
      } else {
        res.destroy(err);
      }
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || 10000;
  createServer().listen(port, '0.0.0.0', () => {
    console.log(`FACEIT service on :${port}${process.env.FACEIT_API_KEY ? '' : ' (no FACEIT_API_KEY yet)'}`);
  });
}
