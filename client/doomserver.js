// Serves the Doom folder to the Doom window, on this computer only (127.0.0.1).
const http = require('http');
const fs = require('fs');
const path = require('path');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.wad': 'application/octet-stream', '.txt': 'text/plain; charset=utf-8' };

function startDoomServer(root, preferredPort) {
  root = path.resolve(root);
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const end = (code) => { res.writeHead(code, { 'Content-Type': 'text/plain' }); res.end(); };
      const port = srv.address().port, host = String(req.headers.host || '');
      if (host !== '127.0.0.1:' + port && host !== 'localhost:' + port) return end(403); // blocks web pages tricking the app into serving files
      if (req.method !== 'GET' && req.method !== 'HEAD') return end(405);
      let p;
      try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return end(400); }
      if (p === '/') p = '/index.html';
      const full = path.resolve(path.join(root, p));
      if (!full.startsWith(root + path.sep)) return end(403);
      fs.readFile(full, (err, buf) => {
        if (err) return end(404);
        res.writeHead(200, { 'Content-Type': TYPES[path.extname(full).toLowerCase()] || 'application/octet-stream', 'Content-Length': buf.length, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' });
        res.end(req.method === 'HEAD' ? undefined : buf);
      });
    });
    let retried = false;
    srv.on('error', (e) => { if (!retried && preferredPort) { retried = true; srv.listen(0, '127.0.0.1'); } else reject(e); }); // port taken: use any free one
    srv.on('listening', () => resolve({ server: srv, port: srv.address().port }));
    srv.listen(preferredPort || 0, '127.0.0.1');
  });
}
module.exports = { startDoomServer };
