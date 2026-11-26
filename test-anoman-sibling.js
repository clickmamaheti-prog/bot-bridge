'use strict';
// Tes API Anoman asli dengan model + key adik (dari env, TIDAK dicetak).
// Timeout 20 detik supaya ketahuan kalau API-nya gantung.
(async () => {
  const key = process.env.SIBLING_ANOMAN_API_KEY || '';
  const model = 'dolphin-mistral-24b-venice-edition';
  if (!key) { console.log('KEY TIDAK ADA DI ENV'); process.exit(1); }
  console.log('key ada, panjang:', key.length, 'model:', model);
  const t0 = Date.now();
  try {
    const res = await fetch('https://api.anoman.io/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'Jawab satu kata: tes' }],
      }),
      signal: AbortSignal.timeout(20000),
    });
    const data = await res.json().catch(() => ({}));
    console.log('status:', res.status, 'waktu:', Date.now() - t0, 'ms');
    if (!res.ok) {
      console.log('error:', JSON.stringify(data).slice(0, 300));
      process.exit(2);
    }
    const msg = data.choices && data.choices[0] && data.choices[0].message;
    console.log('jawaban:', JSON.stringify((msg && msg.content) || '').slice(0, 200));
    process.exit(0);
  } catch (e) {
    console.log('GAGAL setelah', Date.now() - t0, 'ms:', String((e && e.message) || e).slice(0, 300));
    process.exit(3);
  }
})();
