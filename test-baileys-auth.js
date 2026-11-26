'use strict';
// Tes koneksi Baileys dengan SALINAN auth (tidak menyentuh auth asli).
// Logger info supaya jejak koneksi kelihatan. Keluar setelah open/close.
const path = require('path');
const pino = require('pino');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');

const AUTH_COPY = '/tmp/auth-test';

(async () => {
  console.log('membaca auth salinan:', AUTH_COPY);
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_COPY);
  console.log('creds.registered =', !!(state.creds && state.creds.registered));
  console.log('creds.me =', state.creds && state.creds.me ? state.creds.me.id : '(tidak ada)');
  const { version } = await fetchLatestBaileysVersion();
  console.log('versi WA:', version.join('.'));
  const sock = makeWASocket({
    version,
    logger: pino({ level: 'info' }),
    auth: state,
    printQRInTerminal: false,
    browser: ['Ubuntu', 'Chrome', '20.0.04'],
  });
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', (u) => {
    console.log('CONNECTION.UPDATE:', JSON.stringify({
      connection: u.connection,
      statusCode: u.lastDisconnect && u.lastDisconnect.error && u.lastDisconnect.error.output && u.lastDisconnect.error.output.statusCode,
      reason: u.lastDisconnect && u.lastDisconnect.error && String(u.lastDisconnect.error.message || u.lastDisconnect.error).slice(0, 200),
      isLoggedOut: u.lastDisconnect && u.lastDisconnect.error && u.lastDisconnect.error.output && u.lastDisconnect.error.output.statusCode === DisconnectReason.loggedOut,
    }));
    if (u.connection === 'open') {
      console.log('HASIL: OPEN - kredensial valid, koneksi bisa nyambung');
      process.exit(0);
    }
    if (u.connection === 'close') {
      console.log('HASIL: CLOSE - lihat statusCode di atas');
      setTimeout(() => process.exit(2), 1000);
    }
  });
  setTimeout(() => {
    console.log('HASIL: TIMEOUT 30 detik - tidak ada open/close (socket gantung)');
    process.exit(3);
  }, 30000);
})().catch((e) => { console.log('FATAL:', String((e && e.message) || e).slice(0, 300)); process.exit(1); });
