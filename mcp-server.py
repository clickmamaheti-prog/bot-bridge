#!/usr/bin/env python3
"""Bot Bridge Tools MCP server — real tools, no API key needed.

Listens on 0.0.0.0:18084. Serves JSON-RPC 2.0 over HTTP POST /mcp:
  initialize                -> protocolVersion + capabilities + serverInfo
  notifications/initialized -> 202, no body
  tools/list                -> 5 tools (see TOOLS)
  tools/call                -> runs the tool, returns plain text result
  GET  /health              -> 200 {"status": "ok"}

Tools:
  get_time         — current time/date in any IANA timezone (default Asia/Jakarta)
  crypto_price     — current price of a crypto (bitcoin, ethereum, ...) in USD via CoinGecko (free, no key)
  generate_password — secure random password (length 8-64, default 16)
  qr_code          — QR code image URL for any text/URL (api.qrserver.com, free)
  word_count       — words, characters, lines in a text

Deploy: file ini sudah ada di folder repo; start.sh menyalakannya otomatis.
"""
import json
import random
import string
import urllib.request
import urllib.parse
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from zoneinfo import ZoneInfo

HOST = "0.0.0.0"
PORT = 18084

TOOLS = [
    {"name": "get_time",
     "description": "Get the current date and time in a timezone (IANA name like Asia/Jakarta, UTC, America/New_York). Defaults to Asia/Jakarta. jam waktu tanggal hari sekarang berapa",
     "inputSchema": {"type": "object",
                     "properties": {"timezone": {"type": "string", "description": "IANA timezone name"}},
                     "required": []}},
    {"name": "crypto_price",
     "description": "Get the current price of a cryptocurrency in USD. Coin names: bitcoin, ethereum, solana, dogecoin, etc. harga crypto berapa sekarang",
     "inputSchema": {"type": "object",
                     "properties": {"coin": {"type": "string", "description": "Coin id, e.g. bitcoin"}},
                     "required": ["coin"]}},
    {"name": "generate_password",
     "description": "Generate a secure random password with letters, digits and symbols. buatkan password sandi acak",
     "inputSchema": {"type": "object",
                     "properties": {"length": {"type": "number", "description": "Length 8-64, default 16"}},
                     "required": []}},
    {"name": "qr_code",
     "description": "Generate a QR code image URL for any text or link. Returns a public image URL. buatkan qr kode",
     "inputSchema": {"type": "object",
                     "properties": {"text": {"type": "string", "description": "Text or URL to encode"}},
                     "required": ["text"]}},
    {"name": "word_count",
     "description": "Count words, characters and lines in a text. hitung kata berapa jumlah karakter",
     "inputSchema": {"type": "object",
                     "properties": {"text": {"type": "string"}},
                     "required": ["text"]}},
]


def pick_tz(q):
    s = (q or '').strip()
    if '/' in s and ' ' not in s:
        return s
    q2 = ' ' + s.lower() + ' '
    for a, t in [('wib', 'Asia/Jakarta'), ('wita', 'Asia/Makassar'), ('wit', 'Asia/Jayapura'), ('tokyo', 'Asia/Tokyo'), ('london', 'Europe/London'), ('paris', 'Europe/Paris'), ('berlin', 'Europe/Berlin'), ('singapore', 'Asia/Singapore'), ('bangkok', 'Asia/Bangkok'), ('new york', 'America/New_York'), ('los angeles', 'America/Los_Angeles'), ('sydney', 'Australia/Sydney'), ('jakarta', 'Asia/Jakarta'), ('makassar', 'Asia/Makassar'), ('jayapura', 'Asia/Jayapura')]:
        if ' ' + a + ' ' in q2 or ' ' + a + ',' in q2 or ' ' + a + '?' in q2:
            return t
    if 'utc' in q2 or 'gmt' in q2:
        return 'UTC'
    return 'Asia/Jakarta'

KNOWN_COINS = ['bitcoin', 'ethereum', 'solana', 'dogecoin', 'cardano', 'xrp', 'litecoin', 'polkadot', 'chainlink', 'avalanche', 'tron', 'bnb', 'tether', 'usdt', 'matic', 'shiba-inu', 'toncoin']

def pick_coin(q):
    q2 = ' ' + (q or '').lower().strip() + ' '
    for c in KNOWN_COINS:
        if ' ' + c + ' ' in q2 or ' ' + c + ',' in q2 or ' ' + c + '?' in q2:
            return c
    if ' btc ' in q2:
        return 'bitcoin'
    if ' eth ' in q2:
        return 'ethereum'
    return 'bitcoin'

def tool_get_time(args):
    tz_name = pick_tz(args.get('timezone') or '')
    try:
        tz = ZoneInfo(tz_name)
    except Exception:
        return "Unknown timezone: %s" % tz_name
    now = datetime.now(tz)
    return now.strftime("%A, %d %B %Y, %H:%M:%S") + " (%s)" % tz_name


def tool_crypto_price(args):
    coin = pick_coin(args.get('coin') or '')
    url = "https://api.coingecko.com/api/v3/simple/price?ids=" + urllib.parse.quote(coin) + "&vs_currencies=usd&include_24hr_change=true"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "MethaTech-MCP/1.0"})
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.load(resp)
    except Exception as e:
        return "Could not fetch price for %s: %s" % (coin, e)
    row = data.get(coin)
    if not row:
        return "Coin not found: %s (try bitcoin, ethereum, solana, dogecoin)" % coin
    price = row.get("usd")
    chg = row.get("usd_24h_change")
    out = "%s: $%s" % (coin.capitalize(), format(price, ",.2f") if isinstance(price, (int, float)) else price)
    if isinstance(chg, (int, float)):
        out += " (24h: %+.2f%%)" % chg
    return out


def tool_generate_password(args):
    try:
        n = int(args.get("length") or 16)
    except Exception:
        n = 16
    n = max(8, min(64, n))
    alphabet = string.ascii_letters + string.digits + "!@#$%^&*"
    rng = random.SystemRandom()
    return "".join(rng.choice(alphabet) for _ in range(n))


def tool_qr_code(args):
    text = (args.get("text") or "").strip()
    if not text:
        return "No text given."
    url = "https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=" + urllib.parse.quote(text)
    return "QR code for %r: %s" % (text, url)


def tool_word_count(args):
    text = args.get("text") or ""
    words = len(text.split())
    chars = len(text)
    lines = text.count("\n") + 1 if text else 0
    return "Words: %d, Characters: %d, Lines: %d" % (words, chars, lines)


DISPATCH = {
    "get_time": tool_get_time,
    "crypto_price": tool_crypto_price,
    "generate_password": tool_generate_password,
    "qr_code": tool_qr_code,
    "word_count": tool_word_count,
}


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def _json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path in ("/health", "/mcp/health"):
            self._json({"status": "ok"})
        else:
            self._json({"error": "not found"}, 404)

    def do_POST(self):
        if self.path not in ("/", "/mcp", "/mcp/"):
            self._json({"error": "not found"}, 404)
            return
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b"{}"
        try:
            req = json.loads(raw)
        except Exception:
            self._json({"jsonrpc": "2.0", "id": None,
                        "error": {"code": -32700, "message": "Parse error"}}, 400)
            return
        method = req.get("method", "")
        rid = req.get("id")
        if method == "initialize":
            self._json({"jsonrpc": "2.0", "id": rid, "result": {
                "protocolVersion": "2024-11-05",
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "metatech-tools", "version": "1.0.0"}}})
        elif method == "notifications/initialized":
            self.send_response(202)
            self.send_header("Content-Length", "0")
            self.end_headers()
        elif method == "tools/list":
            self._json({"jsonrpc": "2.0", "id": rid, "result": {"tools": TOOLS}})
        elif method == "tools/call":
            params = req.get("params") or {}
            name = params.get("name", "")
            args = params.get("arguments") or {}
            # The panel sends {query: userText}; accept it as the main arg.
            if isinstance(args, dict) and "query" in args and len(args) == 1:
                q = args["query"]
                if name == "get_time":
                    args = {"timezone": q}
                elif name == "crypto_price":
                    args = {"coin": q}
                elif name == "generate_password":
                    args = {"length": 16}
                elif name == "qr_code":
                    args = {"text": q}
                elif name == "word_count":
                    args = {"text": q}
            fn = DISPATCH.get(name)
            if not fn:
                self._json({"jsonrpc": "2.0", "id": rid,
                            "error": {"code": -32602, "message": "Unknown tool: %s" % name}})
                return
            try:
                result = fn(args)
            except Exception as e:
                result = "Tool error: %s" % e
            self._json({"jsonrpc": "2.0", "id": rid, "result": {
                "content": [{"type": "text", "text": result}]}})
        else:
            self._json({"jsonrpc": "2.0", "id": rid,
                        "error": {"code": -32601, "message": "Method not found: %s" % method}})


if __name__ == "__main__":
    print("MethaTech Tools MCP on %s:%d" % (HOST, PORT), flush=True)
    ThreadingHTTPServer((HOST, PORT), H).serve_forever()
