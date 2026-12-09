// The machine's own door: the two ways in (the screen and the browser's controls) answer only
// to whoever brings this start's key in the `x-box-key` header. The parts themselves listen
// inside the machine only.
//
// Why: both ports are published on the owner's 127.0.0.1. Without a key, any other program on
// that computer, and any website open in the owner's own browser (a web page may open a
// WebSocket to 127.0.0.1), could watch or drive the bot's browser. Only Offivelle Bots has the
// key: it made it for this start.
import { timingSafeEqual } from 'node:crypto';
import { createServer, request } from 'node:http';
import { connect } from 'node:net';

const KEY = process.env.BOX_KEY ?? '';
if (KEY.length < 24) {
  console.error('door: no key was given, so nothing is let in');
  process.exit(1);
}
const HEADER = 'x-box-key';

function allowed(req) {
  const given = Buffer.from(String(req.headers[HEADER] ?? ''));
  const want = Buffer.from(KEY);
  return given.length === want.length && timingSafeEqual(given, want);
}

/** Listen on `outer` (every address of the machine) and pass what brings the key on to `inner`. */
function door(outer, inner) {
  const server = createServer((req, res) => {
    if (!allowed(req)) {
      res.writeHead(401, { 'content-type': 'text/plain' }).end('This door needs its key.');
      return;
    }
    const headers = { ...req.headers, host: `127.0.0.1:${inner}` };
    delete headers[HEADER];
    const up = request(
      { host: '127.0.0.1', port: inner, method: req.method, path: req.url, headers },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.statusMessage, answer.rawHeaders);
        answer.pipe(res);
      },
    );
    up.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
      res.end('Not ready yet.');
    });
    req.pipe(up);
  });
  // The live screen is a WebSocket: the same check, then the two sides are joined.
  server.on('upgrade', (req, socket, head) => {
    if (!allowed(req)) {
      socket.end('HTTP/1.1 401 Unauthorized\r\ncontent-type: text/plain\r\n\r\nThis door needs its key.');
      return;
    }
    const up = connect(inner, '127.0.0.1', () => {
      const lines = [`${req.method} ${req.url} HTTP/1.1`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const name = req.rawHeaders[i];
        if (name.toLowerCase() === HEADER) continue;
        lines.push(
          `${name}: ${name.toLowerCase() === 'host' ? `127.0.0.1:${inner}` : req.rawHeaders[i + 1]}`,
        );
      }
      up.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (head.length) up.write(head);
      socket.pipe(up).pipe(socket);
    });
    const end = () => {
      socket.destroy();
      up.destroy();
    };
    for (const side of [socket, up]) for (const e of ['end', 'close', 'error']) side.on(e, end);
  });
  server.listen(outer, '0.0.0.0');
}

door(6080, 6081); // the screen (noVNC over websockify)
door(8931, 8932); // the browser's controls (Playwright MCP)
