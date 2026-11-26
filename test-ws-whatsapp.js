'use strict';
// Tes handshake WebSocket ke WhatsApp Web (endpoint yang dipakai Baileys).
// Timeout 15 detik. Laporkan open / error / close / timeout.
const WebSocket = require('folder bot/node_modules/ws');

const URL = 'wss://web.whatsapp.com/ws/chat';
console.log('menghubungi', URL);
const t0 = Date.now();
let done = false;
function finish(msg) {
  if (done) return;
  done = true;
  console.log(msg, 'setelah', Date.now() - t0, 'ms');
  process.exit(0);
}
const ws = new WebSocket(URL, {
  headers: { Origin: 'https://web.whatsapp.com' },
  handshakeTimeout: 12000,
});
ws.on('open', () => { finish('WS-OPEN'); ws.close(); });
ws.on('error', (e) => { finish('WS-ERROR: ' + String((e && e.message) || e)); });
ws.on('close', (code, reason) => { finish('WS-CLOSE: code=' + code + ' reason=' + String(reason).slice(0, 200)); });
setTimeout(() => { finish('WS-TIMEOUT (tidak ada open/error/close dalam 15 detik)'); }, 15000);
