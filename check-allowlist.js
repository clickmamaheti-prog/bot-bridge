// Cek whitelist live: baca .env lalu hitung OWNER_JIDS seperti index.js.
require('fs');
const path = require('path');
const envText = require('fs').readFileSync(path.join(__dirname, '.env'), 'utf8');
for (const line of envText.split('\n')) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m) process.env[m[1]] = m[2].trim();
}
const OWNER_NUMBER = process.env.OWNER_NUMBER || '628XXXXXXXXXX';
const OWNER_LID = process.env.OWNER_LID || '100000000000002@lid';
const ALLOWED_NUMBERS = (process.env.ALLOWED_NUMBERS || '').split(',')
  .map((s) => s.trim()).filter(Boolean);
const OWNER_JIDS = new Set([
  `${OWNER_NUMBER.replace(/\D/g, '')}@s.whatsapp.net`,
  OWNER_LID,
  ...ALLOWED_NUMBERS.map((n) => `${n.replace(/\D/g, '')}@s.whatsapp.net`),
]);
console.log('ALLOWED_NUMBERS:', JSON.stringify(ALLOWED_NUMBERS));
console.log('OWNER_JIDS:', JSON.stringify([...OWNER_JIDS], null, 2));
console.log('ADIK LULUS:', OWNER_JIDS.has('6281000000001@s.whatsapp.net'));
