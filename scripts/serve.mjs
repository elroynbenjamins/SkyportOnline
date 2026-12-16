/* Static server for local preview: node scripts/serve.mjs [port] [--local]
   --local serves the single-player build by hiding AEROVIA_CONFIG from the
   page, so previews never create airlines on the real server. */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const root = process.cwd();
const args = process.argv.slice(2), local = args.includes('--local');
const port = Number(args.find(a => /^\d+$/.test(a)) || 5173);
const TYPES = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css',
  '.json':'application/json', '.svg':'image/svg+xml', '.jpg':'image/jpeg', '.png':'image/png' };

createServer(async (req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  const rel = normalize(url === '/' ? 'index.html' : url.replace(/^\/+/, ''));
  if (rel.startsWith('..')) { res.writeHead(403).end('no'); return; }
  try {
    let body = await readFile(join(root, rel));
    if (local && rel === 'index.html')
      body = body.toString().replace('window.AEROVIA_CONFIG =', 'window.AEROVIA_CONFIG_OFF =');
    res.writeHead(200, { 'content-type': TYPES[extname(rel)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404).end('not found'); }
}).listen(port, '127.0.0.1', () => console.log(`serving ${root} on http://localhost:${port}`));
