// Native messaging host. The browser starts this (through the .bat the app writes) once per message,
// run by the app's own executable in Node mode. It relays the one message to the running Clipboard Panel
// over a local named pipe and relays the answer back. It holds nothing and decides nothing itself.
const net = require('net');

const pipeArg = process.argv.find(a => a.startsWith('--pipe='));
const PIPE = pipeArg && pipeArg.slice(7);

let replied = false;
function reply(obj) {
  if (replied) return;
  replied = true;
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([head, body]), () => process.exit(0));
}

let buf = Buffer.alloc(0), received = false;
process.stdin.on('data', chunk => {
  if (received) return;
  buf = Buffer.concat([buf, chunk]);
  if (buf.length < 4) return;
  const len = buf.readUInt32LE(0);
  if (len > 64 * 1024) return reply({ error: 'too-large' });
  if (buf.length < 4 + len) return;
  received = true;
  process.stdin.pause();
  let msg;
  try { msg = JSON.parse(buf.subarray(4, 4 + len).toString('utf8')); } catch { return reply({ error: 'bad-message' }); }
  relay(msg);
});
process.stdin.on('end', () => { if (!received) reply({ error: 'no-message' }); });

function relay(msg) {
  if (!PIPE) return reply({ error: 'not-installed', message: 'Browser integration is not set up.' });
  const sock = net.connect(PIPE);
  let out = '';
  sock.setEncoding('utf8');
  sock.on('connect', () => sock.write(JSON.stringify(msg) + '\n'));
  sock.on('data', d => {
    out += d;
    const i = out.indexOf('\n');
    if (i < 0) return;
    try { reply(JSON.parse(out.slice(0, i))); } catch { reply({ error: 'bad-reply' }); }
    sock.destroy();
  });
  sock.on('error', () => reply({ error: 'not-installed', message: 'Clipboard Panel isn’t running, or browser integration is off.' }));
  setTimeout(() => reply({ error: 'timeout', message: 'Clipboard Panel didn’t answer.' }), 120000).unref();
}
