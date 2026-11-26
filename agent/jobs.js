// Background Job Queue: tugas lama (video, dsb.) jalan di background
// tanpa memblokir handler WhatsApp. State job disimpan sebagai file
// (jobs/<id>.json) supaya tahan restart. Saat job selesai/gagal,
// callback onComplete dipanggil (router mengirim hasilnya ke owner).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class JobQueue {
  constructor({ jobsDir, onComplete }) {
    this.dir = jobsDir;
    this.onComplete = typeof onComplete === 'function' ? onComplete : null;
    fs.mkdirSync(this.dir, { recursive: true });
  }

  create({ type, payload, ownerJid, label }) {
    const id = `job-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
    const job = {
      id, type, label: label || type, payload: payload || {},
      ownerJid: ownerJid || '', status: 'queued', progress: 0,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      result: null, error: null
    };
    fs.writeFileSync(path.join(this.dir, `${id}.json`), JSON.stringify(job, null, 2));
    return job;
  }

  get(id) {
    try { return JSON.parse(fs.readFileSync(path.join(this.dir, `${id}.json`), 'utf8')); }
    catch { return null; }
  }

  update(id, patch) {
    const job = this.get(id);
    if (!job) return null;
    Object.assign(job, patch, { updatedAt: new Date().toISOString() });
    fs.writeFileSync(path.join(this.dir, `${id}.json`), JSON.stringify(job, null, 2));
    return job;
  }

  list(status) {
    const out = [];
    for (const f of fs.readdirSync(this.dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const j = JSON.parse(fs.readFileSync(path.join(this.dir, f), 'utf8'));
        if (!status || j.status === status) out.push(j);
      } catch {}
    }
    return out.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }

  // runner(job, update) -> result. Dijalankan async; pemanggil TIDAK menunggu.
  // Bila job dibatalkan di tengah jalan (status 'cancelled'), jangan timpa
  // statusnya menjadi done/failed.
  async run(id, runner) {
    this.update(id, { status: 'running', progress: 5 });
    try {
      const job = this.get(id);
      const result = await runner(job, (patch) => this.update(id, patch));
      const current = this.get(id);
      if (current && current.status === 'cancelled') return current;
      const done = this.update(id, { status: 'done', progress: 100, result: result || null });
      if (this.onComplete) { try { await this.onComplete(done); } catch {} }
      return done;
    } catch (e) {
      const current = this.get(id);
      if (current && current.status === 'cancelled') return current;
      const failed = this.update(id, { status: 'failed', error: e.message || String(e) });
      if (this.onComplete) { try { await this.onComplete(failed); } catch {} }
      return failed;
    }
  }
}

module.exports = { JobQueue };
