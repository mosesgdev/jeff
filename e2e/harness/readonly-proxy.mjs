// Read-only door to the Jeff server for web-engine runs (explore, bug bash): GET and HEAD pass through to UPSTREAM,
// every other method is answered 403 and WebSocket upgrades (Hermes chat, terminal) are refused. So an explorer in
// the web UI cannot send, answer, archive or delete anything on Alex's live data.
//   PORT=<port> UPSTREAM=http://127.0.0.1:4410 node harness/readonly-proxy.mjs
import http from 'node:http';

const upstream = new URL(process.env.UPSTREAM ?? 'http://127.0.0.1:4410');
const port = Number(process.env.PORT ?? 0);

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    console.log('blocked', req.method, req.url);
    res.writeHead(403, { 'content-type': 'application/json' });
    return res.end('{"error":"read-only test proxy"}');
  }
  const headers = { ...req.headers, host: upstream.host };
  delete headers.origin;
  const up = http.request({ host: upstream.hostname, port: upstream.port, path: req.url, method: req.method, headers }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    r.pipe(res);
  });
  up.on('error', () => (res.headersSent ? res.end() : (res.writeHead(502), res.end())));
  req.on('close', () => up.destroy());
  up.end();
});
server.on('upgrade', (req, socket) => {
  console.log('blocked websocket', req.url);
  socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
});
server.listen(port, '127.0.0.1', () => console.log('read-only proxy on', server.address().port, '->', upstream.origin));
