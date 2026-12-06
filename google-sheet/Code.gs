/**
 * গ্রাহক নম্বর খাতা — Google Sheet ভিত্তিক ওয়েবসাইট
 * সব নম্বর এই Google Sheet-এর "Customers" শিটে জমা হয়।
 *
 * ⚠️ নিচের PIN বদলে নিজের একটি গোপন নম্বর দিন।
 *    লিংক যে-ই পাক, এই PIN ছাড়া কেউ নম্বর দেখতে বা যোগ করতে পারবে না।
 */
const PIN = '1234'; // কমপক্ষে ৬ অঙ্কের PIN দিন

const SHEET_NAME = 'Customers';
const BD_ERROR = 'শুধু বাংলাদেশী মোবাইল নম্বর দিন (যেমন 01712345678)';

function doGet(e) {
  if (e && e.parameter && e.parameter.action === 'ping') return json_({ ok: true, data: 'khata' });
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('গ্রাহক নম্বর খাতা')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// GitHub Pages (বা অন্য যেকোনো ওয়েবসাইট) থেকে আসা অনুরোধ
// body: {"action":"list","args":["PIN", ...]}
const API_ = { login: login, list: list, addMany: addMany, updateOne: updateOne, removeOne: removeOne };
function doPost(e) {
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const fn = API_[req.action];
    if (!fn) throw new Error('অজানা অনুরোধ');
    return json_({ ok: true, data: fn.apply(null, req.args || []) });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// ---------- সহায়ক ----------
function sheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.appendRow(['Name', 'Phone', 'Added']);
    sh.setFrozenRows(1);
    sh.getRange('B:B').setNumberFormat('@'); // নম্বরের শুরুর 0 যেন না হারায়
  }
  return sh;
}
// ১০ বার ভুল PIN দিলে ১৫ মিনিট খাতা বন্ধ থাকবে (অনুমান করে PIN ভাঙা ঠেকাতে)
function checkPin_(pin) {
  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('pin_fails') || 0);
  if (fails >= 10) throw new Error('অনেকবার ভুল PIN — ১৫ মিনিট পর আবার চেষ্টা করুন');
  if (String(pin) !== String(PIN)) {
    cache.put('pin_fails', String(fails + 1), 900);
    throw new Error('PIN ভুল');
  }
}
// বাংলাদেশী মোবাইল নম্বর → 01XXXXXXXXX, না হলে ''
function cleanPhone_(p) {
  let s = String(p || '').replace(/[০-৯]/g, d => '০১২৩৪৫৬৭৮৯'.indexOf(d)).replace(/\D/g, '');
  if (s.indexOf('00880') === 0) s = s.slice(2);
  if (s.indexOf('880') === 0) s = s.slice(2);
  if (/^1\d{9}$/.test(s)) s = '0' + s;
  return /^01[3-9]\d{8}$/.test(s) ? s : '';
}
function rows_() {
  const sh = sheet_();
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, 3).getDisplayValues().map((r, i) => ({
    row: i + 2, name: r[0], phone: cleanPhone_(r[1]) || r[1], added: r[2]
  }));
}
function stamp_() {
  return Utilities.formatDate(new Date(), 'Asia/Dhaka', 'dd/MM/yyyy HH:mm');
}
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

// ---------- পেজ থেকে ডাকা ফাংশন ----------
function login(pin) { checkPin_(pin); return list(pin); }

function list(pin) {
  checkPin_(pin);
  return rows_().map(r => ({ name: r.name, phone: r.phone, added: r.added }));
}

function addMany(pin, items) {
  checkPin_(pin);
  return withLock_(() => {
    const sh = sheet_();
    const have = new Set(rows_().map(r => r.phone));
    const out = [], skipped = [];
    (items || []).slice(0, 5000).forEach(it => {
      const name = String(it.name || '').trim().slice(0, 100);
      const phone = cleanPhone_(it.phone);
      const label = (name + ' ' + (it.phone || '')).trim();
      if (!phone) return skipped.push(label + ' (' + BD_ERROR + ')');
      if (have.has(phone)) return skipped.push(label + ' (এই নম্বর আগেই আছে)');
      have.add(phone);
      out.push([name, phone, stamp_()]);
    });
    if (out.length) {
      const start = sh.getLastRow() + 1;
      sh.getRange(start, 2, out.length, 1).setNumberFormat('@');
      sh.getRange(start, 1, out.length, 3).setValues(out);
    }
    return { added: out.length, skipped: skipped, list: list(pin) };
  });
}

function updateOne(pin, oldPhone, name, phone) {
  checkPin_(pin);
  return withLock_(() => {
    const p = cleanPhone_(phone);
    if (!p) throw new Error(BD_ERROR);
    const all = rows_();
    const r = all.find(x => x.phone === oldPhone);
    if (!r) throw new Error('নম্বরটি পাওয়া যায়নি');
    if (p !== oldPhone && all.some(x => x.phone === p)) throw new Error('এই নম্বর আগেই আছে');
    sheet_().getRange(r.row, 1, 1, 2).setValues([[String(name || '').trim().slice(0, 100), p]]);
    return list(pin);
  });
}

function removeOne(pin, phone) {
  checkPin_(pin);
  return withLock_(() => {
    const r = rows_().find(x => x.phone === phone);
    if (r) sheet_().deleteRow(r.row);
    return list(pin);
  });
}
