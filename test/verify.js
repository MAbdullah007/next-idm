const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const { startServer } = require('../src/server');

(async () => {
  const payload = crypto.randomBytes(2 * 1024 * 1024); // 2 MB
  const expectedHash = crypto.createHash('sha256').update(payload).digest('hex');

  const rangeServer = http.createServer((req, res) => {
    const range = req.headers.range;
    if (req.method === 'HEAD') {
      res.writeHead(200, {
        'Content-Length': payload.length,
        'Accept-Ranges': 'bytes',
        'Content-Disposition': 'attachment; filename="test-2mb.bin"'
      });
      return res.end();
    }
    if (range) {
      const m = /bytes=(\d+)-(\d*)/.exec(range);
      const start = parseInt(m[1], 10);
      const end = m[2] ? parseInt(m[2], 10) : payload.length - 1;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${payload.length}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1
      });
      return res.end(payload.subarray(start, end + 1));
    }
    res.writeHead(200, { 'Content-Length': payload.length, 'Accept-Ranges': 'bytes' });
    res.end(payload);
  });

  await new Promise((r) => rangeServer.listen(0, '127.0.0.1', r));
  const testPort = rangeServer.address().port;

  const { server, port, manager } = await startServer(45699);

  const inspectRes = await fetch(`http://127.0.0.1:${port}/api/inspect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: `http://127.0.0.1:${testPort}/test-2mb.bin` })
  });
  const inspectData = await inspectRes.json();
  console.log('INSPECT:', JSON.stringify(inspectData));

  const dlRes = await fetch(`http://127.0.0.1:${port}/api/downloads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: `http://127.0.0.1:${testPort}/test-2mb.bin`,
      type: 'direct',
      filename: 'verify-2mb.bin',
      connections: 8
    })
  });
  const { task } = await dlRes.json();

  await new Promise((resolve, reject) => {
    const t = setInterval(() => {
      const cur = manager.getTask(task.id);
      if (cur.status === 'completed') {
        clearInterval(t);
        resolve();
      } else if (cur.status === 'error') {
        clearInterval(t);
        reject(new Error(cur.error));
      }
    }, 100);
    setTimeout(() => {
      clearInterval(t);
      reject(new Error('Timeout'));
    }, 15000);
  });

  const finished = manager.getTask(task.id);
  const actualHash = crypto
    .createHash('sha256')
    .update(fs.readFileSync(finished.filePath))
    .digest('hex');

  console.log('HASH_MATCH:', expectedHash === actualHash, 'SIZE:', finished.totalSize);

  manager.deleteTask(task.id, true);
  server.close();
  rangeServer.close();
  process.exit(expectedHash === actualHash ? 0 : 1);
})();
