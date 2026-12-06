// গ্রাহক নম্বর সংরক্ষণ সার্ভার — কোনো বাড়তি প্যাকেজ লাগে না
// চালাতে: node server.js   তারপর ব্রাউজারে http://localhost:3000
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, 'contacts.csv'); // সব নম্বর এক জায়গায়
const PAGE = path.join(__dirname, 'index.html');
const HEADER = ['ID', 'Name', 'Phone', 'Added'];

// ---------- CSV সহায়ক ----------
function csvCell(v) {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function parseCSV(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim() !== ''));
}

// ---------- ডেটা ----------
function load() {
  if (!fs.existsSync(DATA_FILE)) return [];
  const rows = parseCSV(fs.readFileSync(DATA_FILE, 'utf8'));
  return rows.slice(1).map(r => ({ id: r[0], name: r[1] || '', phone: r[2] || '', added: r[3] || '' }));
}
function toCSV(list) {
  return '﻿' + [HEADER, ...list.map(c => [c.id, c.name, c.phone, c.added])]
    .map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
function save(list) {
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, toCSV(list), 'utf8');
  fs.renameSync(tmp, DATA_FILE);
}

// শুধু বাংলাদেশী মোবাইল নম্বর: সব রূপ (+880 / 880 / 00880 / 01… / বাংলা অঙ্ক)
// একই ফরম্যাটে আনা হয় → 01XXXXXXXXX (১১ অঙ্ক, অপারেটর কোড 013–019)
// সঠিক না হলে খালি স্ট্রিং ফেরত দেয়
function cleanPhone(p) {
  let s = String(p || '').replace(/[০-৯]/g, d => '০১২৩৪৫৬৭৮৯'.indexOf(d)).replace(/\D/g, '');
  if (s.startsWith('00880')) s = s.slice(2);
  if (s.startsWith('880')) s = s.slice(2);
  if (/^1\d{9}$/.test(s)) s = '0' + s;
  return /^01[3-9]\d{8}$/.test(s) ? s : '';
}
const BD_ERROR = 'শুধু বাংলাদেশী মোবাইল নম্বর দিন (যেমন 01712345678)';
const key = p => p;
const now = () => new Date().toLocaleString('en-GB', { hour12: false });
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

let contacts = load();

function addOne(name, phone) {
  const raw = phone;
  phone = cleanPhone(phone);
  name = String(name || '').trim();
  if (!phone) return { ok: false, error: BD_ERROR, phone: raw };
  const dup = contacts.find(c => key(c.phone) === key(phone));
  if (dup) return { ok: false, error: 'এই নম্বর আগেই আছে' + (dup.name ? ` (${dup.name})` : ''), phone, duplicate: true };
  const c = { id: newId(), name, phone, added: now() };
  contacts.push(c);
  return { ok: true, contact: c };
}

// প্রতি লাইনে: "নাম, নম্বর" / "নাম নম্বর" / শুধু "নম্বর"
function parseLine(line) {
  const parts = line.split(/[,\t;]/).map(s => s.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const pi = parts.findIndex(x => /^[+\d০-৯][\d০-৯\s\-()]{5,}$/.test(x));
    if (pi >= 0) return { phone: parts[pi], name: parts.filter((_, i) => i !== pi).join(' ') };
  }
  const m = line.match(/(\+?[\d০-৯][\d০-৯\s\-()]{5,}[\d০-৯])/);
  if (!m) return { name: line, phone: '' };
  return { phone: m[1], name: line.replace(m[1], '').replace(/[,\-:;|]+/g, ' ').trim() };
}

// ---------- HTTP ----------
function send(res, code, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function readBody(req) {
  return new Promise((ok, fail) => {
    let d = '';
    req.on('data', c => { d += c; if (d.length > 5e6) req.destroy(); });
    req.on('end', () => { try { ok(d ? JSON.parse(d) : {}); } catch (e) { fail(e); } });
    req.on('error', fail);
  });
}
const stamp = () => new Date().toISOString().slice(0, 10);

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (req.method === 'GET' && (p === '/' || p === '/index.html'))
      return send(res, 200, fs.readFileSync(PAGE), 'text/html; charset=utf-8');

    if (req.method === 'GET' && p === '/api/contacts') return send(res, 200, contacts);

    if (req.method === 'POST' && p === '/api/contacts') {
      const b = await readBody(req);
      const r = addOne(b.name, b.phone);
      if (r.ok) save(contacts);
      return send(res, r.ok ? 201 : 400, r);
    }

    if (req.method === 'POST' && p === '/api/bulk') {
      const b = await readBody(req);
      let text = String(b.text || '');
      const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
      // CSV ফাইল হলে (হেডার সহ) কলাম ধরে পড়া
      const rows = parseCSV(text);
      const head = (rows[0] || []).map(h => h.toLowerCase().trim());
      const pc = head.findIndex(h => /phone|number|mobile|নম্বর|নাম্বার|ফোন|মোবাইল/.test(h));
      const nc = head.findIndex(h => /name|নাম/.test(h) && !/number|নাম্বার/.test(h));
      const items = pc >= 0
        ? rows.slice(1).map(r => ({ phone: r[pc], name: nc >= 0 ? r[nc] : '' }))
        : lines.map(parseLine);
      let added = 0; const skipped = [];
      for (const it of items) {
        const r = addOne(it.name, it.phone);
        if (r.ok) added++; else skipped.push({ line: `${it.name || ''} ${it.phone || ''}`.trim(), error: r.error });
      }
      if (added) save(contacts);
      return send(res, 200, { added, skipped });
    }

    let m;
    if ((m = p.match(/^\/api\/contacts\/([\w]+)$/))) {
      const i = contacts.findIndex(c => c.id === m[1]);
      if (i < 0) return send(res, 404, { ok: false, error: 'পাওয়া যায়নি' });
      if (req.method === 'DELETE') { contacts.splice(i, 1); save(contacts); return send(res, 200, { ok: true }); }
      if (req.method === 'PUT') {
        const b = await readBody(req);
        const phone = cleanPhone(b.phone);
        if (!phone) return send(res, 400, { ok: false, error: BD_ERROR });
        const dup = contacts.find((c, j) => j !== i && key(c.phone) === key(phone));
        if (dup) return send(res, 400, { ok: false, error: 'এই নম্বর আগেই আছে' });
        contacts[i] = { ...contacts[i], name: String(b.name || '').trim(), phone };
        save(contacts); return send(res, 200, { ok: true, contact: contacts[i] });
      }
    }

    if (req.method === 'GET' && p === '/export.csv')
      return send(res, 200, toCSV(contacts), 'text/csv; charset=utf-8',
        { 'Content-Disposition': `attachment; filename="customers-${stamp()}.csv"` });

    if (req.method === 'GET' && p === '/numbers.txt')
      return send(res, 200, contacts.map(c => c.phone).join('\r\n'), 'text/plain; charset=utf-8',
        { 'Content-Disposition': `attachment; filename="numbers-${stamp()}.txt"` });

    send(res, 404, { error: 'Not found' });
  } catch (e) {
    send(res, 400, { ok: false, error: 'ভুল অনুরোধ: ' + e.message });
  }
}).listen(PORT, '0.0.0.0', () => {
  console.log(`\n✅ সার্ভার চালু: http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces()))
    for (const n of list || [])
      if (n.family === 'IPv4' && !n.internal) console.log(`📱 একই Wi-Fi-এর মোবাইল থেকে: http://${n.address}:${PORT}`);
  console.log(`📄 সব নম্বর জমা হচ্ছে: ${DATA_FILE}\n`);
});
