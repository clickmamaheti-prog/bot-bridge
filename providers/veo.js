// Provider Veo 3.1: video generation via Gemini API (REST, long-running operation).
// Endpoint terverifikasi dari dokumentasi publik:
//   POST /v1beta/models/{model}:predictLongRunning  -> { name: "operations/..." }
//   GET  /v1beta/{operationName}                    -> { done, response.generateVideoResponse.generatedSamples[0].video.uri }
//   GET  {videoUri} (header x-goog-api-key)         -> MP4
// Model: veo-3.1-generate (default), veo-3.1-fast-generate,
//        veo-3.1-lite-generate.
// PENTING: Veo TIDAK ada free tier — butuh key Gemini berbayar. Key gratis
// saat ini hampir pasti ditolak (kuota 0, seperti gambar).
const BASE = 'https://generativelanguage.googleapis.com/v1beta';
// Model default 'veo-3.1-generate' (tanpa -preview): ID 'veo-3.1-generate-preview'
// ditolak API ("not found for API version v1beta"); contoh curl resmi yang
// jalan memakai 'veo-3.1-generate'. Bisa ditimpa via env VEO_MODEL.
const MODEL = process.env.VEO_MODEL || 'veo-3.1-generate';

function apiKey() { return process.env.API_KEY || ''; }

async function startVideo({ prompt, model, aspectRatio = '16:9', durationSeconds = 8 }) {
  const key = apiKey();
  if (!key) throw new Error('Gemini API key tidak ada (API_KEY).');
  const m = model || MODEL;
  const res = await fetch(`${BASE}/models/${m}:predictLongRunning`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      instances: [{ prompt }],
      parameters: { aspectRatio, durationSeconds }
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(data.error?.message || JSON.stringify(data)); e.status = res.status; throw e;
  }
  if (!data.name) throw new Error('Veo tidak mengembalikan operation.');
  return { operationName: data.name };
}

async function getOperation({ operationName }) {
  const key = apiKey();
  if (!key) throw new Error('Gemini API key tidak ada (API_KEY).');
  const res = await fetch(`${BASE}/${operationName}`, {
    headers: { 'x-goog-api-key': key }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(data.error?.message || JSON.stringify(data)); e.status = res.status; throw e;
  }
  const uri = (data && data.response && data.response.generateVideoResponse
    && data.response.generateVideoResponse.generatedSamples
    && data.response.generateVideoResponse.generatedSamples[0]
    && data.response.generateVideoResponse.generatedSamples[0].video
    && data.response.generateVideoResponse.generatedSamples[0].video.uri) || null;
  return { done: !!data.done, videoUri: uri, raw: data };
}

async function downloadVideo({ videoUri }) {
  const key = apiKey();
  if (!key) throw new Error('Gemini API key tidak ada (API_KEY).');
  const res = await fetch(videoUri, { headers: { 'x-goog-api-key': key } });
  if (!res.ok) {
    const e = new Error(`Download video gagal: HTTP ${res.status}`); e.status = res.status; throw e;
  }
  const ab = await res.arrayBuffer();
  return { buffer: Buffer.from(ab), ext: 'mp4', mime: 'video/mp4' };
}

module.exports = {
  id: 'veo', name: 'Veo', capabilities: ['video'],
  available: () => !!apiKey(), startVideo, getOperation, downloadVideo
};
