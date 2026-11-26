// agent/mcp-http-bridge.js — jembatan stdio -> HTTP untuk MCP client bot.
//
// Masalah: agent/mcp.js hanya bicara stdio (NDJSON), sementara
// mcp-server.py hanya bicara HTTP POST /mcp. Bridge ini yang
// menyambungkan keduanya: baca satu baris JSON-RPC dari stdin,
// POST ke MCP_HTTP_URL, tulis jawaban JSON satu baris ke stdout.
// Notifikasi (tanpa id) tetap di-POST tapi tidak dibalas ke stdout,
// karena client tidak menunggu jawaban notifikasi.
// Tidak ada dependensi baru, hanya modul http bawaan Node.
'use strict';

const http = require('http');

const MCP_URL = process.env.MCP_HTTP_URL || 'http://127.0.0.1:18084/mcp';

function postJson(payload) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const u = new URL(MCP_URL);
    const req = http.request({
      hostname: u.hostname,
      port: u.port || 80,
      path: u.pathname + (u.search || ''),
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
      timeout: 9000,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (!text) return resolve(null);
        try {
          resolve(JSON.parse(text));
        } catch (e) {
          reject(new Error('Jawaban MCP bukan JSON: ' + e.message));
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('MCP HTTP timeout')));
    req.on('error', reject);
    req.end(body);
  });
}

let buf = '';
let pending = 0;
let stdinEnded = false;
function maybeExit() {
  if (stdinEnded && pending === 0) process.exit(0);
}
setTimeout(() => { if (stdinEnded) process.exit(0); }, 15000).unref();
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let idx;
  while ((idx = buf.indexOf('\n')) !== -1) {
    const line = buf.slice(0, idx);
    buf = buf.slice(idx + 1);
    if (!line.trim()) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    const isNotification = msg.id === undefined || msg.id === null;
    pending++;
    postJson(msg).then((result) => {
      if (isNotification) return;
      if (result === null) {
        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }) + '\n');
      } else {
        process.stdout.write(JSON.stringify(result) + '\n');
      }
    }).catch((e) => {
      if (isNotification) return;
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32603, message: 'Bridge MCP gagal: ' + e.message },
      }) + '\n');
    }).finally(() => {
      pending--;
      maybeExit();
    });
  }
});
process.stdin.on('end', () => { stdinEnded = true; maybeExit(); });
