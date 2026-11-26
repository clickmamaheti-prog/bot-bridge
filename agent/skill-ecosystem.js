// agent/skill-ecosystem.js — Dynamic Skill Ecosystem.
//
// Discovery, adapter format, approval gate, install/activate/deactivate/
// remove/update/rollback skill. Dipakai tools/skills-ecosystem.js dan
// agent loop (readiness). Modul ini TIDAK memanggil network sendiri
// kecuali dua metode eksplisit (listSourceSkills, fetchSkillText) —
// instalasi dari teks lokal (fixture) tidak butuh network.
//
// Aturan yang ditegakkan di sini:
//   - Sumber harus ada di whitelist skills/sources.json (K2) dan allowed.
//   - Setiap teks skill dipindai scanSkillText SEBELUM dipasang; verdict
//     'deny' -> permintaan langsung ditolak (status 'rejected').
//   - Instalasi SELALU default enabled:false; aktivasi butuh langkah
//     terpisah (approveInstall -> activateSkill) supaya tidak ada skill
//     luar yang langsung jalan tanpa keputusan sadar.
//   - 8 skill bawaan TIDAK BOLEH dihapus (BUILTIN_SKILLS).
//   - Penghapusan memindahkan folder ke skills/.trash (bisa dipulihkan),
//     bukan hapus permanen. Update menyimpan backup di skills/.backups.
//   - Skrip pendamping (scripts/, references/) TIDAK ikut disalin oleh
//     modul ini — hanya SKILL.md yang dinilai dan dipasang. Bila skill
//     butuh skrip, review manual terpisah wajib dilakukan.
const fs = require('fs');
const path = require('path');
const { parseFrontmatter, validateSkill } = require('./skills');
const { scanSkillText } = require('./skill-scan');

const BUILTIN_SKILLS = [
  'web-research', 'browser-automation', 'documents', 'image-generation',
  'video-generation', 'memory', 'coding', 'account-connector'
];

const REGISTRY_DEFAULT = { version: 1, installed: {}, pending: {}, backups: {} };

function nowIso() { return new Date().toISOString(); }
function reqId() { return `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`; }
function stamp() { return new Date().toISOString().replace(/[:.]/g, '-'); }

function frontmatterText(meta) {
  const lines = [];
  for (const [k, v] of Object.entries(meta)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) lines.push(`${k}: [${v.join(', ')}]`);
    else if (typeof v === 'boolean') lines.push(`${k}: ${v}`);
    else lines.push(`${k}: ${String(v)}`);
  }
  return `---\n${lines.join('\n')}\n---\n`;
}

class SkillEcosystem {
  constructor({ skillsDir, sourcesPath, registryPath, fetchImpl } = {}) {
    if (!skillsDir) throw new Error('SkillEcosystem butuh skillsDir');
    this.dir = skillsDir;
    this.sourcesPath = sourcesPath || path.join(skillsDir, 'sources.json');
    this.registryPath = registryPath || path.join(skillsDir, 'registry.json');
    this.fetchImpl = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  }

  // ---- sumber (whitelist K2) ----

  loadSources() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.sourcesPath, 'utf8'));
      const sources = Array.isArray(raw.sources) ? raw.sources : [];
      return { version: raw.version || 1, sources };
    } catch (e) {
      return { version: 1, sources: [], error: `sources.json tidak bisa dibaca: ${e.message}` };
    }
  }

  getSource(id) {
    const { sources } = this.loadSources();
    return sources.find(s => s.id === id) || null;
  }

  // ---- adapter format skill luar -> format Bot Bridge ----

  // Normalisasi dialek frontmatter (khususnya MuseAI: name underscore,
  // tanpa version, field title/metadata) ke format yang diterima
  // validateSkill — TANPA melonggarkan validator.
  normalizeSkillMeta(meta, sourceId) {
    const warnings = [];
    const m = { ...(meta || {}) };
    if (typeof m.name === 'string') {
      const norm = m.name.toLowerCase().replace(/_/g, '-').replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
      if (norm !== m.name) warnings.push(`name dinormalisasi "${m.name}" -> "${norm}"`);
      m.name = norm;
    }
    if (!m.version) { m.version = '0.0.0-unversioned'; warnings.push('version tidak ada di sumber — diisi 0.0.0-unversioned'); }
    else m.version = String(m.version);
    if (!m.description && m.title) { m.description = String(m.title); warnings.push('description diambil dari field title'); }
    for (const k of ['tools', 'dependencies', 'triggers']) {
      if (m[k] === undefined) m[k] = [];
      else if (!Array.isArray(m[k])) m[k] = [String(m[k])];
    }
    // Skill luar: hanya tool generik Bot Bridge yang dikenali; klaim tool
    // vendor (mis. mcp__*, CLI vendor) dicatat sebagai peringatan dan
    // dipertahankan apa adanya supaya audit_skill bisa menampilkannya.
    const knownTools = new Set([
      'web_search', 'scrape_page', 'open_page', 'create_document', 'read_document',
      'list_files', 'read_pdf', 'create_docx', 'create_xlsx', 'read_xlsx',
      'generate_image', 'generate_video', 'run_code', 'remember', 'reset_history',
      'list_skills', 'job_status', 'cancel_job', 'reload_skills', 'enable_skill',
      'disable_skill', 'facebook_connect', 'facebook_complete', 'facebook_status',
      'facebook_me', 'facebook_feed', 'facebook_disconnect', 'list_connectors'
    ]);
    const unknown = (m.tools || []).filter(t => !knownTools.has(t) && !String(t).startsWith('mcp_'));
    if (unknown.length) warnings.push(`tool tidak dikenal di Bot Bridge (butuh tool baru / MCP): ${unknown.join(', ')}`);
    if (sourceId) m.source = sourceId;
    // Instalasi luar SELALU mulai nonaktif.
    m.enabled = false;
    return { meta: m, warnings };
  }

  adaptSkillText(text, sourceId) {
    const { meta, body } = parseFrontmatter(text);
    const { meta: norm, warnings } = this.normalizeSkillMeta(meta, sourceId);
    const errors = validateSkill(norm);
    const adapted = frontmatterText(norm) + '\n' + (body || '').trim() + '\n';
    return { text: adapted, meta: norm, warnings, errors };
  }

  // ---- registry (skills/registry.json) ----

  _loadRegistry() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.registryPath, 'utf8'));
      return {
        version: raw.version || 1,
        installed: raw.installed || {},
        pending: raw.pending || {},
        backups: raw.backups || {}
      };
    } catch {
      return JSON.parse(JSON.stringify(REGISTRY_DEFAULT));
    }
  }

  _saveRegistry(reg) {
    fs.mkdirSync(path.dirname(this.registryPath), { recursive: true });
    fs.writeFileSync(this.registryPath, JSON.stringify(reg, null, 2));
    return reg;
  }

  listRegistry() { return this._loadRegistry(); }
  listInstalled() { return Object.values(this._loadRegistry().installed); }
  listPending() {
    return Object.values(this._loadRegistry().pending)
      .filter(p => p.status === 'pending');
  }

  // ---- discovery ----

  discoverSources() {
    const { sources, error } = this.loadSources();
    return {
      sources: sources.map(s => ({
        id: s.id, name: s.name, repo: s.repo, priority: s.priority,
        allowed: !!s.allowed, skillBaseUrl: s.skillBaseUrl, notes: s.notes || ''
      })),
      error: error || null
    };
  }

  // Daftar skill di satu sumber lewat GitHub API (butuh network; gagal
  // dengan jujur bila network/API tidak bisa dijangkau).
  async listSourceSkills(sourceId) {
    const src = this.getSource(sourceId);
    if (!src) return { ok: false, error: `Sumber tidak ada di whitelist: ${sourceId}` };
    if (!src.allowed) return { ok: false, error: `Sumber tidak diizinkan: ${sourceId}` };
    if (!this.fetchImpl) return { ok: false, error: 'fetch tidak tersedia di runtime ini' };
    const m = String(src.skillBaseUrl || '').match(/^https:\/\/raw\.githubusercontent\.com\/([^/]+\/[^/]+)\/[^/]+\/(.+)$/);
    if (!m) return { ok: false, error: `skillBaseUrl tidak bisa dipetakan ke GitHub API: ${src.skillBaseUrl}` };
    const apiUrl = `https://api.github.com/repos/${m[1]}/contents/${m[2].replace(/\/$/, '')}`;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      const res = await this.fetchImpl(apiUrl, {
        headers: { 'User-Agent': 'BotBridge-WA-Bot/1.0', Accept: 'application/vnd.github+json' },
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (!res.ok) return { ok: false, error: `GitHub API gagal: HTTP ${res.status}` };
      const items = await res.json();
      const skills = (Array.isArray(items) ? items : [])
        .filter(i => i.type === 'dir')
        .map(i => i.name);
      return { ok: true, source: src.id, skills };
    } catch (e) {
      return { ok: false, error: `Tidak bisa mengambil daftar skill dari ${src.id}: ${e.message}` };
    }
  }

  async fetchSkillText(sourceId, skillPath) {
    const src = this.getSource(sourceId);
    if (!src) return { ok: false, error: `Sumber tidak ada di whitelist: ${sourceId}` };
    if (!src.allowed) return { ok: false, error: `Sumber tidak diizinkan: ${sourceId}` };
    if (!this.fetchImpl) return { ok: false, error: 'fetch tidak tersedia di runtime ini' };
    const clean = String(skillPath || '').replace(/^\/+/, '').replace(/\/+$/, '');
    if (!clean || clean.includes('..')) return { ok: false, error: 'Jalur skill tidak valid' };
    const url = `${String(src.skillBaseUrl).replace(/\/$/, '')}/${clean}/SKILL.md`;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10000);
      const res = await this.fetchImpl(url, {
        headers: { 'User-Agent': 'BotBridge-WA-Bot/1.0' },
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (!res.ok) return { ok: false, error: `Gagal mengunduh SKILL.md: HTTP ${res.status}` };
      return { ok: true, text: await res.text(), url };
    } catch (e) {
      return { ok: false, error: `Tidak bisa mengunduh SKILL.md dari ${src.id}: ${e.message}` };
    }
  }

  // ---- approval gate + install ----

  requestInstall({ source, skill, skillText }) {
    const src = this.getSource(source);
    if (!src) return { ok: false, error: `Sumber tidak ada di whitelist: ${source}` };
    if (!src.allowed) return { ok: false, error: `Sumber tidak diizinkan: ${source}` };
    if (!skillText || typeof skillText !== 'string') {
      return { ok: false, error: 'skillText (isi SKILL.md) wajib disertakan — unduh dulu lewat fetchSkillText atau discovery' };
    }
    const scan = scanSkillText(skillText);
    const reg = this._loadRegistry();
    const id = reqId();
    const rec = {
      id, source, skill: String(skill || scan.meta.name || '?'),
      requestedAt: nowIso(),
      verdict: scan.verdict,
      findings: scan.findings,
      summary: scan.summary,
      validationErrors: scan.errors || [],
      skillText
    };
    if ((scan.errors || []).length) {
      rec.status = 'rejected';
      rec.reason = `Validasi gagal: ${scan.errors.join('; ')}`;
      reg.pending[id] = rec;
      this._saveRegistry(reg);
      return { ok: false, id, status: 'rejected', verdict: scan.verdict, errors: scan.errors, reason: rec.reason };
    }
    if (scan.verdict === 'deny') {
      rec.status = 'rejected';
      rec.reason = scan.summary;
      reg.pending[id] = rec;
      this._saveRegistry(reg);
      return { ok: false, id, status: 'rejected', verdict: 'deny', findings: scan.findings, reason: scan.summary };
    }
    rec.status = 'pending';
    reg.pending[id] = rec;
    this._saveRegistry(reg);
    return {
      ok: true, id, status: 'pending', verdict: scan.verdict,
      findings: scan.findings, summary: scan.summary,
      note: 'Menunggu persetujuan admin. Setelah disetujui, skill terpasang dalam keadaan NONAKTIF.'
    };
  }

  approveInstall(id) {
    const reg = this._loadRegistry();
    const rec = reg.pending[id];
    if (!rec) return { ok: false, error: `Permintaan instalasi tidak ditemukan: ${id}` };
    if (rec.status !== 'pending') return { ok: false, error: `Permintaan ${id} berstatus ${rec.status}, bukan pending` };
    const { text, meta, warnings, errors } = this.adaptSkillText(rec.skillText, rec.source);
    if (errors.length) return { ok: false, error: `Adaptasi gagal: ${errors.join('; ')}` };
    const name = meta.name;
    const targetDir = path.join(this.dir, name);
    if (fs.existsSync(targetDir)) {
      return { ok: false, error: `Skill "${name}" sudah terpasang — pakai updateSkill untuk memperbarui` };
    }
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(path.join(targetDir, 'SKILL.md'), text);
    delete reg.pending[id];
    reg.installed[name] = {
      name, version: meta.version, source: rec.source, requestId: id,
      installedAt: nowIso(), status: 'disabled', scanVerdict: rec.verdict,
      warnings, originalText: text
    };
    this._saveRegistry(reg);
    return { ok: true, skill: name, version: meta.version, installedPath: targetDir, enabled: false, warnings };
  }

  rejectInstall(id, reason) {
    const reg = this._loadRegistry();
    const rec = reg.pending[id];
    if (!rec) return { ok: false, error: `Permintaan instalasi tidak ditemukan: ${id}` };
    if (rec.status !== 'pending') return { ok: false, error: `Permintaan ${id} berstatus ${rec.status}, bukan pending` };
    rec.status = 'rejected';
    rec.reason = reason || 'Ditolak admin';
    this._saveRegistry(reg);
    return { ok: true, id, status: 'rejected' };
  }

  // ---- aktivasi / penonaktifan ----

  _skillFile(name) { return path.join(this.dir, name, 'SKILL.md'); }

  _setEnabledInFile(name, enabled) {
    const file = this._skillFile(name);
    if (!fs.existsSync(file)) return false;
    try {
      const text = fs.readFileSync(file, 'utf8');
      const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
      if (!m) return false;
      let fm = m[1];
      if (/^enabled:\s*(true|false)\s*$/m.test(fm)) {
        fm = fm.replace(/^enabled:\s*(true|false)\s*$/m, `enabled: ${enabled}`);
      } else {
        fm = fm.trimEnd() + `\nenabled: ${enabled}`;
      }
      fs.writeFileSync(file, `---\n${fm}\n---\n${m[2]}`);
      return true;
    } catch { return false; }
  }

  activateSkill(name) {
    if (!fs.existsSync(this._skillFile(name))) return { ok: false, error: `Skill tidak ditemukan: ${name}` };
    if (!this._setEnabledInFile(name, true)) return { ok: false, error: `Gagal mengaktifkan ${name}` };
    const reg = this._loadRegistry();
    if (reg.installed[name]) { reg.installed[name].status = 'active'; this._saveRegistry(reg); }
    return { ok: true, skill: name, enabled: true };
  }

  deactivateSkill(name) {
    if (!fs.existsSync(this._skillFile(name))) return { ok: false, error: `Skill tidak ditemukan: ${name}` };
    if (!this._setEnabledInFile(name, false)) return { ok: false, error: `Gagal menonaktifkan ${name}` };
    const reg = this._loadRegistry();
    if (reg.installed[name]) { reg.installed[name].status = 'disabled'; this._saveRegistry(reg); }
    return { ok: true, skill: name, enabled: false };
  }

  // ---- hapus / perbarui / rollback ----

  removeSkill(name) {
    if (BUILTIN_SKILLS.includes(name)) {
      return { ok: false, error: `Skill bawaan "${name}" tidak boleh dihapus` };
    }
    const dir = path.join(this.dir, name);
    if (!fs.existsSync(dir)) return { ok: false, error: `Skill tidak ditemukan: ${name}` };
    const trashDir = path.join(this.dir, '.trash');
    fs.mkdirSync(trashDir, { recursive: true });
    const trashedPath = path.join(trashDir, `${name}-${stamp()}`);
    fs.renameSync(dir, trashedPath);
    const reg = this._loadRegistry();
    if (reg.installed[name]) {
      reg.backups[name] = reg.backups[name] || [];
      reg.backups[name].push({ path: trashedPath, at: nowIso(), kind: 'removed-folder' });
      delete reg.installed[name];
      this._saveRegistry(reg);
    }
    return { ok: true, skill: name, trashedPath };
  }

  updateSkill(name, newText) {
    if (BUILTIN_SKILLS.includes(name)) {
      return { ok: false, error: `Skill bawaan "${name}" tidak diperbarui lewat jalur ini — ubah SKILL.md-nya langsung di repo` };
    }
    const file = this._skillFile(name);
    if (!fs.existsSync(file)) return { ok: false, error: `Skill tidak ditemukan: ${name}` };
    if (!newText || typeof newText !== 'string') return { ok: false, error: 'newText (isi SKILL.md baru) wajib disertakan' };
    const scan = scanSkillText(newText);
    if ((scan.errors || []).length) return { ok: false, error: `Validasi gagal: ${scan.errors.join('; ')}` };
    if (scan.verdict === 'deny') return { ok: false, error: `Update ditolak scanner: ${scan.summary}`, findings: scan.findings };
    const backupDir = path.join(this.dir, '.backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const backupPath = path.join(backupDir, `${name}-${stamp()}.md`);
    fs.copyFileSync(file, backupPath);
    const { text, meta, warnings, errors } = this.adaptSkillText(newText, (this._loadRegistry().installed[name] || {}).source || null);
    if (errors.length) return { ok: false, error: `Adaptasi gagal: ${errors.join('; ')}` };
    // Pertahankan status enabled yang lama (update tidak mengubah aktivasi).
    const oldEnabled = /enabled:\s*true/.test(fs.readFileSync(file, 'utf8'));
    const finalText = text.replace(/^enabled:\s*(true|false)\s*$/m, `enabled: ${oldEnabled}`);
    fs.writeFileSync(file, finalText);
    const reg = this._loadRegistry();
    reg.backups[name] = reg.backups[name] || [];
    reg.backups[name].push({ path: backupPath, at: nowIso(), kind: 'skilL-md' });
    if (reg.installed[name]) reg.installed[name].version = meta.version;
    this._saveRegistry(reg);
    return { ok: true, skill: name, version: meta.version, backupPath, warnings, scanVerdict: scan.verdict };
  }

  rollbackInstall(name) {
    const reg = this._loadRegistry();
    const entries = (reg.backups[name] || []).slice().reverse();
    for (const b of entries) {
      if (b.kind === 'skilL-md' && fs.existsSync(b.path)) {
        const targetDir = path.join(this.dir, name);
        fs.mkdirSync(targetDir, { recursive: true });
        fs.copyFileSync(b.path, path.join(targetDir, 'SKILL.md'));
        return { ok: true, skill: name, restoredFrom: b.path };
      }
      if (b.kind === 'removed-folder' && fs.existsSync(b.path)) {
        fs.renameSync(b.path, path.join(this.dir, name));
        return { ok: true, skill: name, restoredFrom: b.path };
      }
    }
    const inst = reg.installed[name];
    if (inst && inst.originalText) {
      const targetDir = path.join(this.dir, name);
      fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(path.join(targetDir, 'SKILL.md'), inst.originalText);
      return { ok: true, skill: name, restoredFrom: 'registry:originalText' };
    }
    return { ok: false, error: `Tidak ada backup untuk skill "${name}" — tidak ada yang bisa dipulihkan` };
  }

  // ---- kesiapan (readiness) ----

  readiness(name, skillsLoader, toolNames) {
    let skill = null;
    try {
      if (skillsLoader && typeof skillsLoader.get === 'function') skill = skillsLoader.get(name);
    } catch {}
    if (!skill) {
      // Fallback: baca langsung dari folder skills/.
      const file = this._skillFile(name);
      if (fs.existsSync(file)) {
        try {
          const { meta } = parseFrontmatter(fs.readFileSync(file, 'utf8'));
          skill = {
            name: meta.name, version: String(meta.version || '?'),
            description: meta.description || '', tools: meta.tools || [],
            dependencies: meta.dependencies || [], enabled: meta.enabled !== false,
            available: true, missingDeps: []
          };
          const missing = (skill.dependencies || []).filter(d => !process.env[d]);
          skill.available = missing.length === 0;
          skill.missingDeps = missing;
        } catch {}
      }
    }
    if (!skill) {
      return { name, exists: false, ready: false, status: 'not-found', missingTools: [], missingDeps: [] };
    }
    const tools = Array.isArray(toolNames) ? toolNames : [];
    const missingTools = tools.length
      ? (skill.tools || []).filter(t => !tools.includes(t))
      : [];
    const ready = skill.enabled && skill.available && missingTools.length === 0;
    const status = !skill.enabled ? 'disabled'
      : !skill.available ? 'needs-key'
      : missingTools.length ? 'missing-tools' : 'active';
    return {
      name: skill.name, version: skill.version, exists: true,
      enabled: !!skill.enabled, available: !!skill.available,
      missingDeps: skill.missingDeps || [], missingTools,
      toolsChecked: tools.length > 0, ready, status
    };
  }
}

module.exports = { SkillEcosystem, BUILTIN_SKILLS };
