// Provider Pollinations: image generation gratis, tanpa key.
// Dipakai sebagai fallback saat Gemini kuota 0.
// (Playground panel juga memakai Pollinations sebagai fallback-nya sendiri.)
// Catatan: Pollinations kadang mengembalikan 402 sesaat (rate limit per IP),
// jadi provider ini mencoba ulang sampai 3x dengan backoff.
// JANGAN pakai parameter seed: request dengan seed terukur 402 setelah
// pemakaian pertama, sementara tanpa seed selalu 200.
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function fetchImage(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'BotBridge-WA-Bot/1.0' } });
  if (!res.ok) {
    const e = new Error(`Pollinations gagal: HTTP ${res.status}`); e.status = res.status; throw e;
  }
  const ct = (res.headers.get('content-type') || 'image/jpeg').split(';')[0];
  const ab = await res.arrayBuffer();
  const buf = Buffer.from(ab);
  if (buf.length < 1000) throw new Error('Pollinations mengembalikan data terlalu kecil.');
  const ext = ct.includes('png') ? 'png' : 'jpg';
  return { buffer: buf, ext, mime: ct };
}

async function image({ prompt, width = 1024, height = 1024 }) {
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}`
      + `?width=${width}&height=${height}&nologo=true`;
    try {
      return await fetchImage(url);
    } catch (e) {
      lastErr = e;
      if (attempt < 3) await sleep(attempt * 2000);
    }
  }
  throw lastErr;
}

// editImage: edit gambar dari URL publik (image-to-image).
// imageUrl harus URL publik yang bisa diakses server Pollinations
// (bot memakai publishFile delivery.js: link acak di domain Sevalla).
// Terverifikasi 2026-11-24: prompt edit + URL gambar publik -> JPEG 512x512 valid.
async function editImage({ imageUrl, prompt, width = 1024, height = 1024 }) {
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}`
      + `?image=${encodeURIComponent(imageUrl)}&width=${width}&height=${height}&nologo=true`;
    try {
      return await fetchImage(url);
    } catch (e) {
      lastErr = e;
      if (attempt < 3) await sleep(attempt * 2000);
    }
  }
  throw lastErr;
}

module.exports = {
  id: 'pollinations', name: 'Pollinations', capabilities: ['image'],
  available: () => true, image, editImage
};
