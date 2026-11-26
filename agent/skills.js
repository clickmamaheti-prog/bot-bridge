// Dynamic Skill System: discovery otomatis dari direktori skills/.
// Setiap skill = folder berisi SKILL.md dengan frontmatter:
//   name, version, description (wajib)
//   tools, dependencies, triggers, enabled (opsional)
// Hanya description yang masuk ke konteks percakapan; isi penuh SKILL.md
// dimuat hanya saat skill terpilih (lazy loading).
// Skill baru = taruh folder baru, tanpa ubah Agent Core.
const fs = require('fs');
const path = require('path');

function parseFrontmatter(text) {
  const m = String(text || '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: String(text || '') };
  const meta = {};
  const lines = m[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    if (!key || /\s/.test(key)) continue;
    let val = line.slice(idx + 1).trim();
    // Nilai dikutip multi-baris (gaya Anthropic: description: "baris 1
    //   baris 2"): gabung baris lanjutan sampai kutip penutup, supaya
    // baris lanjutan tidak dibaca sebagai key palsu.
    if ((val.startsWith('"') && !val.endsWith('"')) || (val.startsWith("'") && !val.endsWith("'"))) {
      const q = val[0];
      const parts = [val.slice(1)];
      while (i + 1 < lines.length) {
        i++;
        const cont = lines[i].trim();
        if (cont.endsWith(q)) { parts.push(cont.slice(0, -1)); break; }
        parts.push(cont);
      }
      meta[key] = parts.join(' ').replace(/\s+/g, ' ').trim();
      continue;
    }
    // Block scalar YAML | atau >: gabung baris berindentasi berikut.
    if (/^[|>][+-]?$/.test(val)) {
      const folded = val.startsWith('>');
      const parts = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) {
        i++;
        parts.push(lines[i].trim());
      }
      meta[key] = folded ? parts.join(' ') : parts.join('\n');
      continue;
    }
    if (val.startsWith('[') && val.endsWith(']')) {
      meta[key] = val.slice(1, -1).split(',')
        .map(s => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
    } else if (val === 'true') meta[key] = true;
    else if (val === 'false') meta[key] = false;
    else if (/^\d+$/.test(val)) meta[key] = parseInt(val, 10);
    else meta[key] = val.replace(/^["']|["']$/g, '');
  }
  return { meta, body: m[2] };
}

function validateSkill(meta) {
  const errors = [];
  if (!meta.name || typeof meta.name !== 'string') errors.push('field "name" wajib diisi');
  else if (!/^[a-z0-9-]+$/.test(meta.name)) errors.push(`name "${meta.name}" harus huruf kecil/angka/dash`);
  if (!meta.version || typeof meta.version !== 'string') errors.push('field "version" wajib diisi');
  if (!meta.description || typeof meta.description !== 'string' || !meta.description.trim()) errors.push('field "description" wajib diisi');
  if (meta.tools !== undefined && !Array.isArray(meta.tools)) errors.push('field "tools" harus list');
  if (meta.dependencies !== undefined && !Array.isArray(meta.dependencies)) errors.push('field "dependencies" harus list');
  if (meta.triggers !== undefined && !Array.isArray(meta.triggers)) errors.push('field "triggers" harus list');
  if (meta.enabled !== undefined && typeof meta.enabled !== 'boolean') errors.push('field "enabled" harus true/false');
  return errors;
}

class SkillLoader {
  constructor(skillsDir) {
    this.dir = skillsDir;
    this.skills = new Map();
    this.errors = [];
  }

  load() {
    this.skills.clear();
    this.errors = [];
    if (!fs.existsSync(this.dir)) {
      this.errors.push(`direktori skills tidak ada: ${this.dir}`);
      return this;
    }
    const entries = fs.readdirSync(this.dir, { withFileTypes: true })
      // Abaikan folder berawalan titik (.fixtures, .backups, .trash, .staging):
      // itu bukan skill, hanya data pendukung ekosistem.
      .filter(e => e.isDirectory() && !e.name.startsWith('.'));
    for (const entry of entries) {
      const skillPath = path.join(this.dir, entry.name, 'SKILL.md');
      if (!fs.existsSync(skillPath)) {
        this.errors.push(`skill "${entry.name}": SKILL.md tidak ditemukan — dilewati`);
        continue;
      }
      try {
        const text = fs.readFileSync(skillPath, 'utf8');
        const { meta, body } = parseFrontmatter(text);
        const errs = validateSkill(meta);
        if (errs.length) {
          this.errors.push(`skill "${entry.name}": ${errs.join('; ')} — dilewati`);
          continue;
        }
        if (this.skills.has(meta.name)) {
          this.errors.push(`skill "${meta.name}": nama duplikat (folder ${entry.name}) — dilewati`);
          continue;
        }
        const deps = Array.isArray(meta.dependencies) ? meta.dependencies : [];
        const missingDeps = deps.filter(d => !process.env[d]);
        this.skills.set(meta.name, {
          name: meta.name,
          version: String(meta.version),
          description: meta.description,
          tools: Array.isArray(meta.tools) ? meta.tools : [],
          dependencies: deps,
          enabled: meta.enabled !== false,
          triggers: Array.isArray(meta.triggers) ? meta.triggers : [],
          available: missingDeps.length === 0,
          missingDeps,
          dir: path.join(this.dir, entry.name),
          body
        });
      } catch (e) {
        this.errors.push(`skill "${entry.name}": gagal dibaca (${e.message}) — dilewati`);
      }
    }
    return this;
  }

  list() {
    return [...this.skills.values()].map(s => ({
      name: s.name, version: s.version, description: s.description,
      tools: s.tools, enabled: s.enabled, available: s.available,
      missingDeps: s.missingDeps
    }));
  }

  listEnabled() { return this.list().filter(s => s.enabled); }

  get(name) { return this.skills.get(name) || null; }

  // Hanya deskripsi untuk konteks percakapan (hemat konteks).
  descriptionsForContext() {
    return this.listEnabled()
      .filter(s => s.available)
      .map(s => `- ${s.name} (v${s.version}): ${s.description} [tools: ${s.tools.join(', ') || '-'}]`)
      .join('\n');
  }

  // Skill terpasang tapi belum bisa dipakai, beserta alasannya — untuk
  // konteks percakapan (Fase 0: transparansi). Skill yang available=false
  // tetap terlihat di sini, bukan disembunyikan dari agent.
  unavailableForContext() {
    return this.listEnabled()
      .filter(s => !s.available)
      .map(s => `- ${s.name} (v${s.version}): belum tersedia — butuh ${s.missingDeps.join(', ')}`)
      .join('\n');
  }

  // Isi penuh SKILL.md, dimuat hanya saat tool skill itu dipanggil.
  // Bila dua skill mengklaim tool yang sama, yang enabled + available menang.
  bodyForTool(toolName) {
    for (const s of this.skills.values()) {
      if (s.enabled && s.available && s.tools.includes(toolName)) return s.body;
    }
    for (const s of this.skills.values()) {
      if (s.enabled && s.tools.includes(toolName)) return s.body;
    }
    return null;
  }

  // Aktif/nonaktifkan skill saat runtime; perubahan ditulis kembali ke
  // frontmatter SKILL.md supaya bertahan melewati restart bot.
  setEnabled(name, enabled) {
    const s = this.skills.get(name);
    if (!s) return null;
    s.enabled = !!enabled;
    try {
      const skillPath = path.join(s.dir, 'SKILL.md');
      const text = fs.readFileSync(skillPath, 'utf8');
      const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
      if (m) {
        let fm = m[1];
        if (/^enabled:\s*(true|false)\s*$/m.test(fm)) {
          fm = fm.replace(/^enabled:\s*(true|false)\s*$/m, `enabled: ${s.enabled}`);
        } else {
          fm = fm.trimEnd() + `\nenabled: ${s.enabled}`;
        }
        fs.writeFileSync(skillPath, `---\n${fm}\n---\n${m[2]}`);
      }
    } catch {}
    return s;
  }

  // BUGFIX (v4.1): sebelumnya memakai listEnabled() yang menghilangkan field
  // `triggers`, sehingga .some() selalu crash. Pakai objek skill lengkap.
  findFor(text) {
    const low = String(text || '').toLowerCase();
    return [...this.skills.values()].filter(s =>
      s.enabled && s.available && s.triggers.some(t => low.includes(String(t).toLowerCase())));
  }

  reload() { return this.load(); }
}

module.exports = { SkillLoader, parseFrontmatter, validateSkill };
