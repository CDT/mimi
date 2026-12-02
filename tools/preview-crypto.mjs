import http from 'node:http';
import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../public/', import.meta.url));
const backend = fileURLToPath(new URL('../backend/server.py', import.meta.url));
const settings = JSON.parse(await readFile(new URL('../config/connection.json', import.meta.url), 'utf8'));
const python = process.env.MI3_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const market = spawn(python, ['-B', backend, '--market-preview'], {stdio: 'inherit', windowsHide: true});
market.on('error', error => {
  console.error('Market backend could not start. Set MI3_PYTHON to a Python 3.9+ executable.', error.message);
  process.exit(1);
});
market.on('exit', code => process.exit(code ?? 1));
process.on('exit', () => market.kill());

const types = {'.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8', '.jpg':'image/jpeg'};
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;
  const isMarket = pathname === '/api/crypto' || pathname === '/api/crypto/history';
  if (isMarket || pathname === '/api/metrics' || pathname === '/api/news') {
    try {
      const upstream = await fetch(new URL(pathname + url.search, isMarket ? 'http://127.0.0.1:4174' : settings.dashboard),
        {signal: AbortSignal.timeout(14000)});
      res.writeHead(upstream.status, {'Content-Type':'application/json', 'Cache-Control':'no-store'});
      res.end(Buffer.from(await upstream.arrayBuffer()));
    } catch {
      res.writeHead(503, {'Content-Type':'application/json'}).end(JSON.stringify({error:'Data source unavailable'}));
    }
    return;
  }
  try {
    const decoded = decodeURIComponent(pathname);
    const filename = path.resolve(root, '.' + (decoded.endsWith('/') ? decoded + 'index.html' : decoded));
    if (!filename.startsWith(root)) {
      res.writeHead(403).end();
      return;
    }
    const content = await readFile(filename);
    res.writeHead(200, {'Content-Type':types[path.extname(filename)] || 'application/octet-stream', 'Cache-Control':'no-store'});
    res.end(content);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(4173, '127.0.0.1', () => console.log('Mimi markets preview http://127.0.0.1:4173/#markets'));
