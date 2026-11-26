// Tes Account Connector (Facebook) — Bot V4, revisi platform-managed.
// Menjalankan di VM lokal (bukan container). Tidak menyentuh state bot asli:
// WA_BOT_DIR diarahkan ke direktori temp. Tidak ada token/key asli yang dipakai.
// Alur yang diuji: user TIDAK diminta membuat Meta app / mencari App ID-Secret /
// mengisi konfigurasi; linking lewat authorization URL + callback otomatis.
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-connectors-'));
process.env.WA_BOT_DIR = TMP;

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.log(`FAIL ${name}${extra ? ' — ' + extra : ''}`); }
}

function httpGet(port, p) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p, timeout: 5000 }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
  });
}

(async () => {
  const { createFacebookConnector } = require('./connectors/facebook');
  const store = require('./connectors/store');
  const { startCallbackServer, handleFacebookCallback, htmlPage } = require('./connectors/callback');
  const { SkillLoader } = require('./agent/skills');
  const { ToolRegistry } = require('./agent/registry');
  const { registerAll } = require('./tools');

  // --- 1. Facebook belum dikonfigurasi -> pesan user (admin, bukan user setup) ---
  delete process.env.FACEBOOK_APP_ID;
  delete process.env.FACEBOOK_APP_SECRET;
  const fb0 = createFacebookConnector({ baseDir: TMP });
  ok('not-configured: configured() false', fb0.configured() === false);
  const setup = fb0.setupInstructions();
  ok('not-configured: setupInstructions TIDAK menyuruh user membuat app',
    !/Buat Meta developer app/i.test(setup) && !/dapatkan App ID/i.test(setup));
  ok('not-configured: setupInstructions menyebut administrator',
    /administrator/i.test(setup));
  const adminSetup = fb0.adminSetupInstructions();
  ok('not-configured: adminSetupInstructions memuat langkah admin',
    /App ID/i.test(adminSetup) && /developers\.facebook\.com/i.test(adminSetup)
    && /redirect/i.test(adminSetup) && /FACEBOOK_APP_ID/i.test(adminSetup));
  const conn0 = fb0.connectUrl('6281000000002@s.whatsapp.net');
  ok('not-configured: connectUrl mengembalikan pesan admin (bukan langkah user)',
    conn0.ok === false && conn0.configured === false && /administrator/i.test(conn0.text));
  const st0 = await fb0.status();
  ok('not-configured: status() connected false', st0.connected === false && /belum/i.test(st0.text));

  // --- 2. Connect URL dengan dummy app id/secret + ownerJid ---
  process.env.FACEBOOK_APP_ID = '123456789012345';
  process.env.FACEBOOK_APP_SECRET = 'dummysecret';
  const fb1 = createFacebookConnector({ baseDir: TMP });
  ok('configured: configured() true', fb1.configured() === true);
  const conn1 = fb1.connectUrl('6281000000002@s.whatsapp.net');
  ok('connectUrl: ok + URL valid', conn1.ok === true && typeof conn1.url === 'string'
    && conn1.url.includes('facebook.com') && conn1.url.includes('client_id=123456789012345')
    && conn1.url.includes('redirect_uri=') && conn1.url.includes('scope=')
    && conn1.url.includes('state=') && conn1.url.includes('public_profile'));
  ok('connectUrl: tidak membocorkan app secret di URL', !conn1.url.includes('dummysecret'));
  ok('connectUrl: pesan TIDAK meminta tempel code (callback otomatis)',
    !/tempelkan/i.test(conn1.text) && !/salin/i.test(conn1.text) && /otomatis/i.test(conn1.text));
  const pending = store.load(TMP, 'facebook-pending');
  ok('connectUrl: sesi pending tersimpan + ownerJid', !!pending && typeof pending.state === 'string'
    && pending.state.length >= 16 && pending.ownerJid === '6281000000002@s.whatsapp.net');
  const pendingPath = path.join(TMP, 'connectors', 'state', 'facebook-pending.json');
  ok('connectUrl: file pending mode 600', (fs.statSync(pendingPath).mode & 0o777) === 0o600);

  // --- 3. completeOAuth: state salah ditolak; state benar + dummy code gagal ramah ---
  const badState = await fb1.completeOAuth('AQDummyCodeForTesting1234567890', 'state-salah-1234');
  ok('completeOAuth state salah: ditolak', badState.ok === false && /State tidak cocok/i.test(badState.error || ''));
  ok('completeOAuth state salah: token tidak tersimpan', store.load(TMP, 'facebook') === null);
  const goodState = await fb1.completeOAuth('AQDummyCodeForTesting1234567890', pending.state);
  ok('completeOAuth dummy code: gagal dengan ramah', goodState.ok === false && typeof goodState.error === 'string' && goodState.error.length > 0);
  ok('completeOAuth dummy code: token tidak tersimpan', store.load(TMP, 'facebook') === null);

  // --- 4. exchangeCode (fallback manual) tetap jalan ---
  const ex = await fb1.exchangeCode('AQDummyCodeForTesting1234567890');
  ok('exchangeCode dummy: gagal dengan ramah', ex.ok === false && typeof ex.error === 'string' && ex.error.length > 0);
  ok('exchangeCode dummy: token tidak tersimpan', store.load(TMP, 'facebook') === null);

  // --- 5. Status saat belum terhubung ---
  const st1 = await fb1.status();
  ok('status belum terhubung: connected false', st1.connected === false);

  // --- 6. Disconnect saat belum terhubung -> pesan ramah ---
  const dc = await fb1.disconnect();
  ok('disconnect belum terhubung: ok + pesan ramah', dc.ok === true && /belum terhubung/i.test(dc.text));

  // --- 7. Token store round-trip (mode 600) ---
  store.save(TMP, 'facebook', { access_token: 'DUMMY_TOKEN_X', user_id: '1', user_name: 'Tes' });
  const loaded = store.load(TMP, 'facebook');
  ok('store: round-trip', loaded && loaded.access_token === 'DUMMY_TOKEN_X' && loaded.user_name === 'Tes');
  const tokPath = path.join(TMP, 'connectors', 'state', 'facebook.json');
  ok('store: file token mode 600', (fs.statSync(tokPath).mode & 0o777) === 0o600);
  ok('store: remove', store.remove(TMP, 'facebook') === true && store.load(TMP, 'facebook') === null);

  // --- 8. Callback handler (tanpa socket) ---
  const cbInfo = await handleFacebookCallback({ code: '', state: '', error: '', errorDescription: '' });
  ok('callback tanpa code: info', cbInfo.ok === false && cbInfo.kind === 'info');
  const cbErr = await handleFacebookCallback({ code: '', state: '', error: 'access_denied', errorDescription: 'User denied' });
  ok('callback error=access_denied: error ramah', cbErr.ok === false && cbErr.kind === 'error' && /menolak/i.test(cbErr.error));
  const cbBadState = await handleFacebookCallback({ code: 'AQDummyCodeForTesting1234567890', state: 'state-salah-1234', error: '', errorDescription: '' });
  ok('callback state salah: ditolak', cbBadState.ok === false && cbBadState.kind === 'error');
  const cbDummy = await handleFacebookCallback({ code: 'AQDummyCodeForTesting1234567890', state: pending.state, error: '', errorDescription: '' });
  ok('callback dummy code: gagal dengan ramah, token tidak tersimpan',
    cbDummy.ok === false && cbDummy.kind === 'error' && store.load(TMP, 'facebook') === null);
  const successHtml = htmlPage({ title: 'Akun terhubung', heading: 'Akun Facebook berhasil terhubung', body: '<p>ok</p>' });
  ok('halaman sukses: memuat "berhasil terhubung"', /berhasil terhubung/i.test(successHtml));

  // --- 9. Callback server HTTP (port tes 18099) ---
  const TEST_PORT = 18099;
  const server = await startCallbackServer({ port: TEST_PORT, onConnected: async () => {} });
  ok('callback server: jalan di 127.0.0.1:18099', !!server);
  if (server) {
    const h = await httpGet(TEST_PORT, '/oauth/health');
    ok('callback GET /oauth/health: OK', h.status === 200 && h.body.trim() === 'OK');
    const info = await httpGet(TEST_PORT, '/oauth/facebook/callback');
    ok('callback GET tanpa code: halaman info', info.status === 200 && /OAuth/i.test(info.body));
    const errPage = await httpGet(TEST_PORT, '/oauth/facebook/callback?error=access_denied');
    ok('callback GET error: halaman gagal', errPage.status === 200 && /Gagal menghubungkan/i.test(errPage.body));
    const badStatePage = await httpGet(TEST_PORT, '/oauth/facebook/callback?code=AQDummyCodeForTesting1234567890&state=state-salah-1234');
    ok('callback GET state salah: halaman gagal', badStatePage.status === 200 && /Gagal menghubungkan/i.test(badStatePage.body));
    await new Promise((r) => server.close(r));
  }

  // --- 10. Skill discovery (account-connector v1.1.0) ---
  const skills = new SkillLoader(path.join(__dirname, 'skills')).load();
  const ac = skills.get('account-connector');
  ok('skill: account-connector termuat', !!ac);
  ok('skill: account-connector available', !!ac && ac.available === true);
  ok('skill: versi 1.1.0', !!ac && ac.version === '1.1.0');
  ok('skill: tools mencakup 7 connector tool', !!ac && ac.tools.length === 7
    && ac.tools.includes('facebook_connect') && ac.tools.includes('facebook_disconnect')
    && ac.tools.includes('list_connectors'));
  ok('skill: tidak ada error loader untuk account-connector',
    !skills.errors.some(e => e.includes('account-connector')));

  // --- 11. Tool registry (7 tool baru) ---
  const registry = new ToolRegistry({});
  registerAll(registry);
  const names = registry.list().map(t => t.name);
  const expected = ['facebook_connect', 'facebook_complete', 'facebook_status', 'facebook_me', 'facebook_feed', 'facebook_disconnect', 'list_connectors'];
  ok('registry: 7 connector tool terdaftar', expected.every(n => names.includes(n)));
  ok('registry: total tool bertambah (41)', names.length === 41, `dapat ${names.length}`);
  ok('registry: listForModel memuat facebook_connect',
    registry.listForModel().some(t => t.function && t.function.name === 'facebook_connect'));

  // --- 12. Eksekusi tool via registry (tanpa koneksi) ---
  const ctx = { jid: '6281000000002@s.whatsapp.net', jobs: null, registry, skills, memory: null, history: null };
  const rStatus = await registry.execute('facebook_status', {}, ctx);
  ok('tool facebook_status: jalan, connected false', rStatus.ok === true && rStatus.data && rStatus.data.connected === false);
  const rList = await registry.execute('list_connectors', {}, ctx);
  ok('tool list_connectors: menyebut Facebook', rList.ok === true && /Facebook/i.test(rList.text));
  const rConnect = await registry.execute('facebook_connect', {}, ctx);
  ok('tool facebook_connect (dummy app): mengembalikan URL + pesan otomatis', rConnect.ok === true && rConnect.data && typeof rConnect.data.url === 'string' && rConnect.data.url.includes('facebook.com') && /otomatis/i.test(rConnect.text));
  const rComplete = await registry.execute('facebook_complete', { code: 'AQDummyCodeForTesting1234567890' }, ctx);
  ok('tool facebook_complete dummy: gagal dengan ramah', rComplete.ok === false && typeof rComplete.error === 'string');
  const rFeed = await registry.execute('facebook_feed', { limit: 3 }, ctx);
  ok('tool facebook_feed belum terhubung: gagal dengan ramah', rFeed.ok === false && /belum terhubung/i.test(rFeed.error || ''));

  // --- 13. Agent dapat menemukan skill via trigger ---
  const found = skills.findFor('hubungkan akun Facebook gua');
  ok('skill findFor: "hubungkan akun Facebook" menemukan account-connector',
    found.some(s => s.name === 'account-connector'));

  console.log(`\n${pass} PASS, ${fail} FAIL`);
  // Bersihkan temp + env dummy.
  delete process.env.FACEBOOK_APP_ID;
  delete process.env.FACEBOOK_APP_SECRET;
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('TEST CRASH:', e); process.exit(1); });
