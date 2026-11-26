'use strict';
// Tes pesan progres: mengikuti jenis model yang sedang kerja, bukan kalimat baku.
// Jalankan: node test-progress.js (dari folder bot)
const { progressMessageForTool, PROGRESS_MODEL_TEXT, PROGRESS_DEFAULT } = require('./agent/core');
const { ToolRegistry } = require('./agent/registry');
const { registerAll } = require('./tools');

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('ok   - ' + name); }
  else { fail++; console.log('FAIL - ' + name + (extra ? '\n       ' + String(extra).slice(0, 300) : '')); }
}

check('model gambar', progressMessageForTool('generate_image') === 'Lagi dibikin gambarnya...', progressMessageForTool('generate_image'));
check('model gambar edit', progressMessageForTool('edit_image') === 'Lagi diedit gambarnya...', progressMessageForTool('edit_image'));
check('model video', progressMessageForTool('generate_video') === 'Lagi dibikin videonya...', progressMessageForTool('generate_video'));
check('model vision', progressMessageForTool('describe_image') === 'Lagi dilihat gambarnya...', progressMessageForTool('describe_image'));
check('model kode', progressMessageForTool('run_code') === 'Lagi jalanin kodenya...', progressMessageForTool('run_code'));
check('model cari', progressMessageForTool('web_search') === 'Lagi dicari infonya...', progressMessageForTool('web_search'));
check('model landing page', progressMessageForTool('build_landing_page') === 'Lagi dibikin landing pagenya...', progressMessageForTool('build_landing_page'));
check('belum ada tool, model chat mikir', progressMessageForTool(null) === 'Lagi dipikir jawabannya...', progressMessageForTool(null));
check('tool tidak dikenal, model chat mikir', progressMessageForTool('tidak_ada_tool') === 'Lagi dipikir jawabannya...', progressMessageForTool('tidak_ada_tool'));
check('jenis model berbeda, pesan berbeda',
  progressMessageForTool('generate_image') !== progressMessageForTool('generate_video')
  && progressMessageForTool('generate_video') !== progressMessageForTool('run_code')
  && progressMessageForTool('run_code') !== progressMessageForTool(null),
  [progressMessageForTool('generate_image'), progressMessageForTool('generate_video'), progressMessageForTool('run_code'), progressMessageForTool(null)].join(' | '));

const registry = new ToolRegistry({ auditLog: '/tmp/test-progress-audit.log' });
registerAll(registry);
check('semua kunci map adalah tool asli di registry',
  Object.keys(PROGRESS_MODEL_TEXT).every((k) => !!registry.get(k)),
  Object.keys(PROGRESS_MODEL_TEXT).filter((k) => !registry.get(k)).join(', '));

check('tidak ada dash, backtick, atau kutip di semua keluaran',
  (() => {
    const samples = [...Object.values(PROGRESS_MODEL_TEXT), PROGRESS_DEFAULT];
    return samples.every((s) => !/[\u2014\u2013`]/.test(s) && !/"/.test(s));
  })());
check('tidak ada lagi kalimat baku lama di core.js',
  !require('fs').readFileSync('./agent/core.js', 'utf8').includes('Lagi dikerjain. Sebentar ya...'));

console.log('\n' + pass + ' lulus, ' + fail + ' gagal');
process.exit(fail ? 1 : 0);
