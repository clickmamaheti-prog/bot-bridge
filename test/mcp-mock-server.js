// test/mcp-mock-server.js — Server MCP mock minimal via stdio (JSON-RPC 2.0).
//
// Dipakai test-skill-runtime.js (dan test-mcp.js GLM) untuk menguji
// agent/mcp.js (McpClient) TANPA server MCP sungguhan dan TANPA network.
// Hanya memakai modul bawaan Node (tidak ada dependensi baru).
//
// Protokol: NDJSON di stdin/stdout — satu objek JSON-RPC per baris.
// Jalankan langsung:  node test/mcp-mock-server.js
//   lalu kirim baris JSON, mis. {"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}
//
// Metode yang didukung:
//   initialize     -> info server + capabilities.tools
//   tools/list     -> 2 tool: echo, add
//   tools/call     -> echo: mengembalikan teks input; add: menjumlah 2 angka
//   ping           -> {}
//   notifications/* -> tanpa balasan (sesuai JSON-RPC)
// Metode lain -> error -32601. Baris bukan JSON -> error -32700 (id null).
//
// Tool:
//   echo {text: string}          -> teks yang sama kembali
//   add  {a: number, b: number}  -> teks hasil penjumlahan (mis. "7")
// Argumen add yang bukan angka -> hasil isError:true (bukan error JSON-RPC),
// supaya perilaku "gagal jujur" bisa dites di sisi klien.

const TOOLS = [
  {
    name: 'echo',
    description: 'Mengembalikan teks input apa adanya (mock, untuk tes).',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string', description: 'Teks yang dikembalikan' } },
      required: ['text']
    }
  },
  {
    name: 'add',
    description: 'Menjumlahkan dua angka a dan b (mock, untuk tes).',
    inputSchema: {
      type: 'object',
      properties: {
        a: { type: 'number', description: 'Angka pertama' },
        b: { type: 'number', description: 'Angka kedua' }
      },
      required: ['a', 'b']
    }
  }
];

function ok(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function err(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function textContent(text) {
  return { content: [{ type: 'text', text: String(text) }] };
}

// Penangan satu request JSON-RPC. Murni (tanpa I/O) supaya bisa di-unit-test
// langsung dari test-skill-runtime.js tanpa spawn proses.
// Mengembalikan objek respons, atau null bila tidak ada balasan
// (notifikasi, atau request tanpa id).
function handleRequest(req) {
  if (!req || typeof req !== 'object' || Array.isArray(req)) return null;
  const method = req.method;
  const hasId = req.id !== undefined && req.id !== null;
  if (typeof method !== 'string') return hasId ? err(req.id ?? null, -32600, 'Request tidak valid: method hilang') : null;
  if (method.startsWith('notifications/')) return null;
  if (!hasId) return null; // notifikasi tanpa id: tanpa balasan

  const id = req.id;
  const params = (req.params && typeof req.params === 'object') ? req.params : {};

  if (method === 'initialize') {
    return ok(id, {
      protocolVersion: '2024-11-05',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'wa-test-mock-mcp', version: '1.0.0' }
    });
  }

  if (method === 'ping') return ok(id, {});

  if (method === 'tools/list') {
    return ok(id, { tools: TOOLS });
  }

  if (method === 'tools/call') {
    const name = params.name;
    const args = (params.arguments && typeof params.arguments === 'object') ? params.arguments : {};
    if (name === 'echo') {
      const text = args.text !== undefined ? args.text : JSON.stringify(args);
      return ok(id, textContent(text));
    }
    if (name === 'add') {
      const a = args.a;
      const b = args.b;
      if (typeof a !== 'number' || typeof b !== 'number' || Number.isNaN(a) || Number.isNaN(b)) {
        return ok(id, { content: [{ type: 'text', text: 'add butuh a dan b berupa angka.' }], isError: true });
      }
      return ok(id, textContent(String(a + b)));
    }
    return err(id, -32602, `Tool tidak dikenal: ${String(name)}`);
  }

  return err(id, -32601, `Method tidak dikenal: ${method}`);
}

function startServer(input, output) {
  let buf = '';
  input.setEncoding('utf8');
  input.on('data', (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      let req;
      try {
        req = JSON.parse(line);
      } catch {
        output.write(JSON.stringify(err(null, -32700, 'Parse error: baris bukan JSON')) + '\n');
        continue;
      }
      let res = null;
      try {
        res = handleRequest(req);
      } catch (e) {
        res = err(req && req.id !== undefined ? req.id : null, -32603, `Internal error: ${e.message}`);
      }
      if (res) output.write(JSON.stringify(res) + '\n');
    }
  });
}

if (require.main === module) {
  startServer(process.stdin, process.stdout);
}

module.exports = { handleRequest, startServer, TOOLS };
