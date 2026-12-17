import http from 'node:http';
import https from 'node:https';
import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import path from 'node:path';

const {values: options} = parseArgs({options: {
  host: {type: 'string', default: '127.0.0.1'},
  'remote-data': {type: 'boolean'},
}});
const root = fileURLToPath(new URL('../public/', import.meta.url));
const settings = JSON.parse(await readFile(new URL('../config/connection.json', import.meta.url), 'utf8'));
const marketOrigin = options['remote-data'] ? settings.dashboard : 'http://127.0.0.1:4174';

if (!options['remote-data']) {
  const backend = fileURLToPath(new URL('../backend/server.py', import.meta.url));
  const python = process.env.MI3_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const market = spawn(python, ['-B', backend, '--market-preview'], {
    stdio: 'inherit', windowsHide: true,
    env: {...process.env, MI3_UPLOAD_DIR: process.env.MI3_UPLOAD_DIR ||
      fileURLToPath(new URL('../.preview-uploads/', import.meta.url))},
  });
  market.on('error', error => {
    console.error('Market backend could not start. Set MI3_PYTHON to a Python 3.9+ executable.', error.message);
    process.exit(1);
  });
  market.on('exit', code => process.exit(code ?? 1));
  process.on('exit', () => market.kill());
}

const types = {'.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8', '.jpg':'image/jpeg'};

function proxyFiles(req, res, target) {
  const transport = target.protocol === 'https:' ? https : http;
  const headers = {...req.headers};
  delete headers.host;
  const upstream = transport.request(target, {method: req.method, headers}, response => {
    res.writeHead(response.statusCode, response.headers);
    response.on('error', error => res.destroy(error));
    response.pipe(res);
  });
  upstream.setTimeout(target.pathname === '/api/files/download' ? 180000 : 60000, () => upstream.destroy());
  upstream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(503, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: 'File server unavailable.'}));
    } else {
      res.destroy();
    }
  });
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;
  if (pathname === '/api/files' || pathname.startsWith('/api/files/') || pathname.startsWith('/files/')) {
    proxyFiles(req, res, new URL(pathname + url.search, marketOrigin));
    return;
  }
  const isMarket = pathname === '/api/crypto' || pathname === '/api/crypto/history';
  const useBackend = isMarket || pathname === '/api/news';
  if (useBackend || pathname === '/api/metrics') {
    try {
      const upstream = await fetch(new URL(pathname + url.search, useBackend ? marketOrigin : settings.dashboard),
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
}).listen(4173, options.host, () => console.log(`Mimi dashboard listening on http://${options.host}:4173/`));
