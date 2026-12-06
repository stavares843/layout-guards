'use strict';

// A static server for the fixture pages, on node:http only.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PAGES = path.join(__dirname, 'pages');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript' };

function createServer() {
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';
    else if (!path.extname(rel)) rel += '.html';
    const file = path.normalize(path.join(PAGES, rel));
    if (!file.startsWith(PAGES + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
        return;
      }
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(data);
    });
  });
}

function start(port) {
  return new Promise((resolve) => {
    const server = createServer();
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT || 4317);
  start(port).then(() => console.log('fixtures on http://127.0.0.1:' + port));
}

module.exports = { createServer, start, PAGES };
