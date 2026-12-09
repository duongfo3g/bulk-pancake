// ==UserScript==
// @name         Pancake Bulk Quick Reply
// @namespace    duong108.pancake
// @version      2.9.17
// @description  Lặp: chọn hội thoại -> gõ mẫu nhanh -> chọn mẫu -> gửi. Chạy trong DOM, không dùng chuột/bàn phím thật.
// @match        https://pancake.vn/*
// @match        https://pages.fm/*
// @grant        none
// @updateURL    https://raw.githubusercontent.com/duongfo3g/bulk-pancake/main/pancake-bulk-quickreply.user.js
// @downloadURL  https://raw.githubusercontent.com/duongfo3g/bulk-pancake/main/pancake-bulk-quickreply.user.js
// ==/UserScript==

(function () {
  'use strict';

  /* ================== CONFIG ================== */
  const CFG = {
    shortcut: '/ck4',          // mã đang dùng (tự đổi theo ô nhập trên panel)
    tagFilter: '',             // '' = gửi tất cả khách đang hiện; điền tên tag nếu muốn lọc
    maxPerRun: 30,
    delayMin: 0,               // giãn cách giữa 2 khách (ms) – mặc định 0-0, chỉnh trên panel
    delayMax: 0,
    autoSend: true,            // true = gửi thật; false = chỉ đổ mẫu, không gửi
    // Google Sheet chung chứa DS mã (tab "Bulk Pancake" công bố dạng CSV). Cột: Ngày done | Mã | Tóm tắt nội dung
    // Cột thêm (không bắt buộc): "Trạng thái" (ghi Ngừng để ẩn mã) · "Page" (page_id, cách nhau dấu phẩy)
    codeSheetUrl: 'https://docs.google.com/spreadsheets/d/e/2PACX-1vSgkOqp0gqALBSLHucKK0txss46m7mY3SmRy9WtRK2bKIDSpX0bD-_d67QxUP7WzZdQzonI6yLVh9Hm/pub?gid=231475245&single=true&output=csv',
    codeSyncMinutes: 10,
  };

  // Selector đã xác nhận từ HTML thật của Pancake
  const SEL = {
    convCol: '#conversationCol',
    replyBox: '#replyBoxComposer',
    suggestList: '#qr_autocomplete',
    suggestItem: 'li.suggestion-element',
    shortcutTag: '.shortcut-tag',
  };
  /* ============================================ */

  const LS_KEY = 'pk_bulk_sent';          // bản rất cũ (Set tên)
  const LS_CODES = 'pk_bulk_codes';
  // Danh sách mã: nhập trên panel, nhiều mã cách nhau dấu phẩy -> mỗi khách chọn ngẫu nhiên 1 mã
  const getCodes = () => (localStorage.getItem(LS_CODES) ?? '')
    .split(/[,\s]+/).map((c) => c.trim()).filter(Boolean)
    .map((c) => (c.startsWith('/') ? c : '/' + c));
  const pickCode = () => { const l = getCodes(); return l[Math.floor(Math.random() * l.length)]; };

  /* ===== NHẬN DIỆN KHÁCH =====
     key = ID hội thoại Pancake "pageId_psid" (vd 1339282855926915_29118608514486441)
     Dữ liệu cũ chưa có ID được lưu dạng key "name:<tên>" và tự gắn ID khi gặp lại khách. */
  const ID_RE = /^\d{6,}_\d{6,}$/;
  const isNameKey = (k) => typeof k === 'string' && k.startsWith('name:');
  const nameKey = (n) => 'name:' + n;
  const LS_NAMES = 'pk_bulk_names';               // key -> tên hiển thị
  let names = {};
  try { names = JSON.parse(localStorage.getItem(LS_NAMES) || '{}'); } catch (e) {}
  let namesTimer = null;
  const saveNames = () => { clearTimeout(namesTimer); namesTimer = setTimeout(() => localStorage.setItem(LS_NAMES, JSON.stringify(names)), 500); };
  const displayName = (k) => (isNameKey(k) ? k.slice(5) : names[k] || '?');
  const shortId = (k) => (isNameKey(k) ? '(chưa có ID)' : k);

  /* (1) CHỐNG TRÙNG THEO MÃ: mỗi mã có danh sách key khách đã nhận riêng.
         Khách đã nhận /ck4 sẽ không nhận lại /ck4, nhưng vẫn nhận được /ck41. */
  const LS_SENT = 'pk_bulk_sent_by_code';
  const sentBy = new Map();
  try { Object.entries(JSON.parse(localStorage.getItem(LS_SENT) || '{}')).forEach(([c, a]) => sentBy.set(c, new Set(a))); } catch (e) {}
  const saveSent = () => localStorage.setItem(LS_SENT, JSON.stringify(Object.fromEntries([...sentBy].map(([c, st]) => [c, [...st]]))));
  const hasReceived = (key, code) => !!sentBy.get(code)?.has(key);
  const markSent = (key, code) => { if (!key || !code) return; if (!sentBy.has(code)) sentBy.set(code, new Set()); sentBy.get(code).add(key); saveSent(); };
  const unmarkSent = (key, code) => { if (sentBy.get(code)?.delete(key)) saveSent(); };
  const codesLeftFor = (key) => getCodes().filter((c) => !hasReceived(key, c));
  const sentCountCurrent = () => { const u = new Set(); getCodes().forEach((c) => sentBy.get(c)?.forEach((n) => u.add(n))); return u.size; };
  const legacySent = JSON.parse(localStorage.getItem(LS_KEY) || '[]'); // bản rất cũ (chưa tách theo mã)

  /* (2) DS CHẶN VĨNH VIỄN: key -> { why, t }. Không mất khi F5 / Xóa log / Reset mã. */
  const LS_BLOCK2 = 'pk_bulk_block_v2';
  let blockMap = new Map();
  try { blockMap = new Map(Object.entries(JSON.parse(localStorage.getItem(LS_BLOCK2) || '{}'))); } catch (e) {}
  const saveBlock = () => localStorage.setItem(LS_BLOCK2, JSON.stringify(Object.fromEntries(blockMap)));
  const isBlocked = (key) => blockMap.has(key);
  const PERMA_RE = /\(#551\)|isn't available|không có mặt/i;
  const autoBlock = () => localStorage.getItem('pk_bulk_autoblock') !== '0';   // mặc định bật
  function addBlock(key, why, name) {
    if (!key || key === nameKey('?') || blockMap.has(key)) return;
    if (name && !isNameKey(key)) { names[key] = name; saveNames(); }
    blockMap.set(key, { why: why || '', t: Date.now() }); saveBlock();
    log('🚫 Chặn vĩnh viễn:', displayName(key), shortId(key), why || '');
    try { refreshSkip(); } catch (e) { /* panel chưa sẵn sàng */ }
  }

  /* ===== CHUYỂN DỮ LIỆU CŨ (theo tên) -> key "name:<tên>" ===== */
  if (!localStorage.getItem('pk_bulk_migrated_v20')) {
    // sentBy cũ đang chứa tên trần
    sentBy.forEach((st, c) => sentBy.set(c, new Set([...st].map((n) => (ID_RE.test(n) || isNameKey(n) ? n : nameKey(n))))));
    saveSent();
    // DS chặn cũ (Set tên)
    try {
      [...JSON.parse(localStorage.getItem('pk_bulk_blocklist') || '[]'),
       ...JSON.parse(localStorage.getItem('pk_bulk_skiplist') || '[]')]
        .forEach((n) => { if (!blockMap.has(nameKey(n))) blockMap.set(nameKey(n), { why: 'cũ', t: Date.now() }); });
    } catch (e) {}
    saveBlock();
    localStorage.removeItem('pk_bulk_blocklist'); localStorage.removeItem('pk_bulk_skiplist');
    localStorage.setItem('pk_bulk_migrated_v20', '1');
    console.log('[PK-BULK] Đã chuyển dữ liệu sang nhận diện theo ID (dữ liệu cũ sẽ tự gắn ID khi gặp lại khách)');
  }

  // Gặp khách có ID: cập nhật tên + gắn ID cho dữ liệu cũ cùng tên (đã nhận mã / bị chặn)
  function adopt(cid, name) {
    if (!cid || !name) return;
    if (names[cid] !== name) { names[cid] = name; saveNames(); }
    const nk = nameKey(name);
    let changed = false;
    sentBy.forEach((st) => { if (st.has(nk)) { st.delete(nk); st.add(cid); changed = true; } });
    if (changed) saveSent();
    if (blockMap.has(nk)) {
      const v = blockMap.get(nk); blockMap.delete(nk);
      if (!blockMap.has(cid)) blockMap.set(cid, v);
      saveBlock();
      try { refreshSkip(); } catch (e) {}
    }
  }
  let running = false;
  let stopMsg = null;        // lý do dừng lượt gần nhất

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rand = (a, b) => a + Math.floor(Math.random() * (b - a));
  const log = (...a) => console.log('%c[PK-BULK]', 'color:#1677ff;font-weight:bold', ...a);

  /* ================== BÁO CÁO GỬI TIN ==================
     Không chờ thêm: kết quả được bắt ngầm từ phản hồi server + thông báo lỗi của Pancake */
  const LS_REPORT = 'pk_bulk_report';
  let report = [];
  try { report = JSON.parse(localStorage.getItem(LS_REPORT) || '[]'); } catch (e) {}
  // key của 1 dòng log (log cũ chưa có key -> theo tên)
  function entryKey(e) { return e.key || nameKey(e.name); }
  // Sửa log cũ: lỗi #10 (ngoài window) thực tế đã gửi được qua extension Pancake -> chuyển thành công
  {
    const FB10 = /\(#10\)|outside of (the )?allowed window|policy-overview/i;
    let fixed = 0;
    report.forEach((e) => {
      if (e.status === 'fail' && FB10.test(e.err || '')) { e.status = 'ok'; e.err = ''; markSent(entryKey(e), e.code); fixed++; }
    });
    if (fixed) {
      localStorage.setItem(LS_REPORT, JSON.stringify(report));
      console.log('[PK-BULK] Đã sửa', fixed, 'dòng lỗi #10 thành thành công');
    }
  }
  /* Sửa DS chặn nhầm: khách bị tự chặn vì #551 (API báo lỗi nhưng thực tế extension Pancake vẫn gửi được)
     -> bỏ chặn, chuyển log sang ⏳ chờ xác minh, tạm tính "đã nhận" để không gửi trùng trước khi xác minh */
  if (!localStorage.getItem('pk_bulk_fix551_v22')) {
    const unblocked = [];
    blockMap.forEach((v, k) => { if (/^#551/.test((v && v.why) || '')) unblocked.push(k); });
    unblocked.forEach((k) => blockMap.delete(k));
    saveBlock();
    let conv = 0;
    report.forEach((e) => {
      if (e.status === 'fail' && PERMA_RE.test(e.err || '')) {
        if (e.code) markSent(entryKey(e), e.code);
        if (isNameKey(entryKey(e))) { e.status = 'ok'; e.err = ''; }      // log cũ chưa có ID: không mở lại được -> coi như đã nhận
        else { e.status = 'verify'; e.apiErr = e.err; e.err = 'Có thể bị chặn nhầm → chờ xác minh'; }
        conv++;
      }
    });
    localStorage.setItem(LS_REPORT, JSON.stringify(report));
    localStorage.setItem('pk_bulk_fix551_v22', JSON.stringify({ unblocked: unblocked.length, toVerify: conv, t: Date.now() }));
    console.log('[PK-BULK] Đã bỏ chặn', unblocked.length, 'khách #551, chuyển', conv, 'dòng log sang ⏳ chờ xác minh');
  }
  let current = null;                       // khách vừa bấm Enter gửi
  let saveTimer = null;
  function saveReport() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (report.length > 3000) report = report.slice(-3000);
      localStorage.setItem(LS_REPORT, JSON.stringify(report));
      if (typeof renderLog === 'function') renderLog();
    }, 150);
  }
  function addEntry(key, name, code, status, err = '') {
    const e = { t: Date.now(), key, name, code, status, err };
    report.push(e); saveReport();
    return e;
  }
  function setResult(entry, ok, msg) {
    if (!entry) return;
    if (!ok) {
      entry.status = 'fail'; entry.err = String(msg || 'Lỗi không rõ').slice(0, 200);
      unmarkSent(entryKey(entry), entry.code);  // lỗi -> chưa tính là đã nhận mã này
      unmarkLast(entryKey(entry), entry.t);    // lỗi -> không tính vào giới hạn 1 tin/ngày
      if (PERMA_RE.test(entry.err) && autoBlock()) addBlock(entryKey(entry), '#551', entry.name);
    }
    else if (entry.status === 'pending') entry.status = 'ok';
    saveReport();
  }
  /* ===== GIỚI HẠN 1 TIN / KHÁCH / NGÀY =====
     lastSent: key -> thời điểm gửi gần nhất (mọi mã). Mặc định BẬT; tắt tay chỉ có hiệu lực trong ngày hôm nay. */
  const LS_LAST = 'pk_bulk_last_sent';
  let lastSent = {};
  try { lastSent = JSON.parse(localStorage.getItem(LS_LAST) || '{}'); } catch (e) {}
  const dayStr = (t) => new Date(t).toLocaleDateString('en-CA');      // YYYY-MM-DD theo giờ máy
  const todayStr = () => dayStr(Date.now());
  let lastTimer = null;
  const saveLast = () => { clearTimeout(lastTimer); lastTimer = setTimeout(() => localStorage.setItem(LS_LAST, JSON.stringify(lastSent)), 300); };
  // dọn bản ghi cũ hơn 3 ngày + dựng từ log hôm nay (lần đầu)
  Object.keys(lastSent).forEach((k) => { if (Date.now() - lastSent[k] > 3 * 864e5) delete lastSent[k]; });
  report.forEach((e) => {
    if (e.key && e.code && e.status !== 'fail' && e.status !== 'info' && e.status !== 'notpl' && dayStr(e.t) === todayStr())
      lastSent[e.key] = Math.max(lastSent[e.key] || 0, e.t);
  });
  saveLast();
  const oneDaily = () => localStorage.getItem('pk_bulk_daily_off') !== todayStr();   // tự BẬT lại sang ngày mới
  const sentToday = (key) => !!lastSent[key] && dayStr(lastSent[key]) === todayStr();
  function markLast(key, t) { if (key && !isNameKey(key)) { lastSent[key] = t; saveLast(); } }
  function unmarkLast(key, t) { if (lastSent[key] === t) { delete lastSent[key]; saveLast(); } }

  // ⏳ Chờ xác minh: vẫn tính "đã nhận" (để không gửi trùng) cho tới khi xác minh xong
  function markVerify(entry, note) {
    if (!entry || entry.status === 'fail') return;
    if (entry.status !== 'verify') { entry.status = 'verify'; entry.apiErr = note; entry.err = note + ' → chờ xác minh'; }
    saveReport();
  }
  // Sau 15s chưa có phản hồi lỗi -> coi như thành công
  setInterval(() => {
    let changed = false;
    report.forEach((e) => { if (e.status === 'pending' && Date.now() - e.t > 15000) { e.status = 'ok'; changed = true; } });
    if (changed) saveReport();
  }, 5000);

  // --- Bắt phản hồi API gửi tin (XHR + fetch) ---
  const trust10 = () => localStorage.getItem('pk_bulk_trust10') !== '0';   // mặc định BẬT
  const W = (typeof unsafeWindow !== 'undefined') ? unsafeWindow : window;
  const SEND_RE = /\/conversations\/[^/?#]+\/messages/i;
  const ownerNow = () => (current && Date.now() - current.t < 5000 ? current : null);
  function judge(entry, status, text) {
    if (!entry.apiMs) entry.apiMs = Date.now() - entry.t;   // thời gian API phản hồi (để tự học)
    let j = null; try { j = JSON.parse(text); } catch (e) {}
    const ok = status >= 200 && status < 300 && !(j && (j.success === false || j.error));
    const msg = j && (j.message || (j.error && (j.error.message || j.error)) || j.reason);
    entry.net = true;
    // #10 (ngoài khung 24h/7 ngày): extension Pancake tự gửi lại và thực tế gần như luôn thành công
    if (!ok && trust10() && /\(#10\)|outside (of )?(the )?allowed window/i.test(String(msg || text))) {
      entry.vnote = '#10 – extension Pancake tự gửi lại (không chờ xác minh)';
      setResult(entry, true);
      return;
    }
    if (!ok) {
      // API Facebook báo lỗi (#551, #10...) nhưng extension Pancake thường tự gửi lại thành công
      // -> chưa kết luận, đánh dấu ⏳ chờ xác minh (xem bong bóng tin thật sau)
      markVerify(entry, 'API: ' + String(msg || ('HTTP ' + status)).slice(0, 150));
      return;
    }
    setResult(entry, true);
  }
  try {
    const XP = W.XMLHttpRequest.prototype;
    const _open = XP.open, _send = XP.send;
    XP.open = function (m, u) { this.__pk = { m: String(m).toUpperCase(), u: String(u) }; return _open.apply(this, arguments); };
    XP.send = function () {
      const info = this.__pk, owner = ownerNow();
      if (owner && info && info.m === 'POST' && SEND_RE.test(info.u)) {
        this.addEventListener('loadend', () => judge(owner, this.status, this.responseText));
      }
      return _send.apply(this, arguments);
    };
    const _fetch = W.fetch;
    W.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const m = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      const owner = ownerNow();
      const pr = _fetch.apply(this, arguments);
      if (owner && m === 'POST' && SEND_RE.test(url)) {
        pr.then((r) => r.clone().text().then((t) => judge(owner, r.status, t))).catch((e) => setResult(owner, false, e.message));
      }
      return pr;
    };
  } catch (e) { log('Không gắn được bộ bắt phản hồi:', e.message); }

  // --- Bắt thông báo lỗi Pancake ("Không thể gửi tin nhắn...") ---
  const ERR_RE = /Không thể gửi|isn't available|\(#\d+\)|gửi thất bại|failed to send/i;
  new MutationObserver((muts) => {
    for (const m of muts) for (const n of m.addedNodes) {
      if (n.nodeType !== 1 || panel?.contains(n)) continue;
      // Bỏ qua lỗi cũ hiển thị trong khung chat / danh sách (chỉ bắt thông báo popup mới)
      if (n.closest && n.closest('#message-col-list, #conversationCol, #reply_box')) continue;
      const txt = (n.textContent || '').replace(/\s+/g, ' ').trim();
      if (txt.length > 400 || !ERR_RE.test(txt)) continue;
      // Thông báo không ghi tên khách -> mọi khách vừa gửi (8s) chưa có kết quả đều chuyển ⏳ chờ xác minh
      report.forEach((x) => { if (x.status === 'pending' && Date.now() - x.t < 8000) markVerify(x, 'Thông báo: ' + txt.slice(0, 150)); });
    }
  }).observe(document.body, { childList: true, subtree: true });
  /* ===================================================== */

  async function waitFor(fn, timeout = 8000, step = 100) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const v = fn();
      if (v) return v;
      await sleep(step);
    }
    return null;
  }

  // Click mô phỏng đủ chuỗi sự kiện (Pancake có thể nghe mousedown thay vì click)
  function fireClick(el) {
    const o = { bubbles: true, cancelable: true, view: window, button: 0 };
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach((t) =>
      el.dispatchEvent(t.startsWith('pointer') ? new PointerEvent(t, o) : new MouseEvent(t, o))
    );
  }

  function setReactValue(el, value) {
    el.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: value.slice(-1) }));
  }

  function pressEnter(el) {
    ['keydown', 'keypress', 'keyup'].forEach((type) =>
      el.dispatchEvent(new KeyboardEvent(type, {
        bubbles: true, cancelable: true, key: 'Enter', code: 'Enter', keyCode: 13, which: 13,
      }))
    );
  }

  /* --- Tự nhận diện các dòng khách trong cột trái ---
     Dòng khách = phần tử nhỏ nhất trong #conversationCol có ảnh avatar + giờ (HH:MM hoặc dd.mm) */
  const TIME_RE = /\b\d{1,2}[:.]\d{2}\b/;
  function getConvItems() {
    const col = document.querySelector(SEL.convCol);
    if (!col) return [];
    // Cách chính: mỗi dòng khách có id="pageId_psid"
    const seen = new Set();
    const byId = [...col.querySelectorAll('[id]')].filter((e) => {
      if (!ID_RE.test(e.id) || seen.has(e.id) || !e.querySelector('img')) return false;
      seen.add(e.id); return true;
    });
    if (byId.length) return byId;
    // Dự phòng: nhận diện theo cấu trúc
    // ứng viên: có avatar + đúng 1 mốc giờ (tức chỉ chứa 1 khách)
    const cands = [...col.querySelectorAll('div, li')].filter((e) =>
      e.querySelector('img') && countItems(e) === 1 && (e.innerText || '').length < 500
    );
    // giữ phần tử ngoài cùng = nguyên 1 dòng khách
    return cands.filter((e) => !cands.some((p) => p !== e && p.contains(e)));
  }
  function countItems(el) {
    return (el.innerText.match(new RegExp(TIME_RE.source, 'g')) || []).length;
  }
  const nameOf = (item) => (item.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean)[0];
  // ID hội thoại của 1 dòng (pageId_psid)
  function cidOf(item) {
    if (ID_RE.test(item.id || '')) return item.id;
    const inner = [...item.querySelectorAll('[id]')].find((e) => ID_RE.test(e.id));
    if (inner) return inner.id;
    for (let e = item.parentElement, i = 0; e && i < 3; e = e.parentElement, i++) if (ID_RE.test(e.id || '')) return e.id;
    return null;
  }
  // key + tên của 1 dòng; đồng thời gắn ID cho dữ liệu cũ cùng tên
  function infoOf(item) {
    const name = nameOf(item) || '?', cid = cidOf(item);
    if (cid) adopt(cid, name);
    return { key: cid || nameKey(name), name, cid };
  }
  const keyOf = (item) => infoOf(item).key;

  // ID hội thoại đang mở: lấy từ state React của Pancake (conversations.selectedId)
  function selectedConvId() {
    const starts = [document.querySelector('#conversationList'), document.querySelector(SEL.convCol)].filter(Boolean);
    for (const el of starts) {
      const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
      let f = k && el[k], h = 0;
      while (f && h < 40) {
        const c = f.memoizedProps && f.memoizedProps.conversations;
        if (c && typeof c === 'object' && 'selectedId' in c) return c.selectedId || null;
        f = f.return; h++;
      }
    }
    return undefined;   // không đọc được state
  }

  // Chuẩn hoá Unicode (tiếng Việt có thể là NFD/NFC khác nhau) + bỏ hoa/thường + gộp khoảng trắng
  const norm = (s) => (s || '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
  function hasTag(item, tag) {
    const t = norm(tag);
    if (norm(item.textContent).includes(t)) return true;
    // tag có thể nằm trong title/aria-label/data-*
    return [...item.querySelectorAll('*')].some((e) =>
      [...e.attributes].some((a) => norm(a.value).includes(t))
    );
  }


  // Khách của hội thoại đang mở -> { key, name }
  function currentOpen() {
    const sel = selectedConvId();
    if (sel && ID_RE.test(sel)) {
      const row = getConvItems().find((it) => cidOf(it) === sel);
      const name = row ? nameOf(row) : (names[sel] || currentOpenName() || '?');
      if (row) adopt(sel, name);
      return { key: sel, name };
    }
    const n = currentOpenName();
    return n ? { key: nameKey(n), name: n } : null;
  }
  // Dự phòng: tên ở header khung chat trùng 1 tên trong danh sách
  function currentOpenName() {
    const col = document.querySelector(SEL.convCol);
    const names = new Set(getConvItems().map(nameOf));
    let best = null, bestTop = Infinity;
    for (const e of document.querySelectorAll('body *')) {
      if (e.children.length || col.contains(e) || panel.contains(e) || !e.offsetParent) continue;
      const t = e.textContent.trim();
      if (!names.has(t)) continue;
      const top = e.getBoundingClientRect().top;
      if (top < bestTop) { bestTop = top; best = t; }
    }
    // fallback: dòng đang được chọn (nền khác nền mặc định) trong danh sách
    if (!best) {
      const sel = getConvItems().find((it) => /select|active/i.test(it.className + ' ' + (it.parentElement?.className || '')));
      if (sel) best = nameOf(sel);
    }
    return best;
  }

  // Khách có kết quả GẦN NHẤT là lỗi (nếu sau đó gửi lại thành công thì không tính)
  function failedKeys() {
    const last = new Map();
    report.forEach((e) => { if (e.status !== 'info' && e.status !== 'notpl') last.set(entryKey(e), e.status); });
    return new Set([...last].filter(([, st]) => st === 'fail').map(([k]) => k));
  }
  // khách lỗi: theo ID, hoặc theo tên với log cũ chưa có ID
  const isFailed = (fails, key, name) => fails.has(key) || fails.has(nameKey(name));
  const skipFailed = () => localStorage.getItem('pk_bulk_skipfail') !== '0'; // mặc định: bỏ qua
  // Khách có tương tác HÔM NAY: giờ trên dòng khách chỉ là "HH:MM" (hôm qua có chữ "hôm qua", cũ hơn là ngày dd.mm)
  const skipRecent = () => localStorage.getItem('pk_bulk_skiprecent') !== '0';    // mặc định: bỏ qua
  function isRecentRow(item) {
    const leaves = [...item.querySelectorAll('*')].filter((e) => !e.children.length);
    // ô thời gian: "HH:MM", "HH:MM hôm qua" hoặc ngày "dd.mm"
    const tEl = leaves.find((e) => /^\d{1,2}:\d{2}\b/.test((e.textContent || '').trim()) || /^\d{1,2}[./]\d{1,2}([./]\d{2,4})?$/.test((e.textContent || '').trim()));
    if (!tEl) return false;
    const t = tEl.textContent.trim();
    if (/^\d{1,2}[./]\d{1,2}/.test(t) && !/^\d{1,2}:\d{2}/.test(t)) return false;            // ngày cũ
    const around = (tEl.parentElement ? tEl.parentElement.textContent : t).trim();
    if (around.length < 40 && /hôm qua|yesterday/i.test(around)) return false;                // hôm qua
    return /^\d{1,2}:\d{2}$/.test(t) || /^\d{1,2}:\d{2}$/.test(around);                       // chỉ giờ = hôm nay
  }
  const triedThisRun = new Set(); // chống gửi lại liên tục 1 khách trong cùng 1 lượt
  function pageOfKey(k) { return k && !isNameKey(k) ? k.split('_')[0] : ''; }
  // Page thiếu mẫu (ghi nhớ trong 1 lượt): pageId -> Set(mã). Khách cùng page bỏ qua ngay, thử mã khác nếu có
  const missingTpl = new Map();
  const notplRun = new Map();      // key -> { name, page, codes } khách bỏ qua vì page thiếu mẫu (lượt này)
  const isMissing = (key, c) => { const pg = pageOfKey(key); return !!pg && !!missingTpl.get(pg)?.has(c); };
  const usableCodes = (key) => codesLeftFor(key).filter((c) => !isMissing(key, c));
  function noteNotpl(key, name, codes) {
    if (notplRun.has(key)) return;
    notplRun.set(key, { name, page: pageOfKey(key), codes });
    addEntry(key, name, codes.join(','), 'notpl', `Page ${pageOfKey(key) || '?'} không có mẫu ${codes.join(', ')} → chưa gửi`);
  }

  function getTargets() {
    const fails = skipFailed() ? failedKeys() : null;
    const waiting = verifyKeySet(), daily = oneDaily(), recent = skipRecent();
    return getConvItems().filter((it) => {
      const { key, name } = infoOf(it);
      if (!name || name === '?' || isBlocked(key) || triedThisRun.has(key)) return false;
      if (waiting.has(key) || waiting.has(nameKey(name))) return false;   // đang ⏳ chờ xác minh
      if (daily && sentToday(key)) return false;                          // hôm nay đã nhận 1 tin
      if (recent && isRecentRow(it)) return false;                        // khách vừa tương tác hôm nay
      const left = codesLeftFor(key);
      if (!left.length) return false;                        // đã nhận hết các mã đang chọn
      if (fails && isFailed(fails, key, name)) return false;
      if (!left.some((c) => !isMissing(key, c))) {           // page này không có mẫu nào trong các mã còn lại
        if (running) noteNotpl(key, name, left);
        return false;
      }
      return !CFG.tagFilter || hasTag(it, CFG.tagFilter);
    });
  }

  // Chế độ nhiều page (pancake.vn/multi_pages) có thể có nhiều ô nhập / popup ẩn -> luôn lấy cái ĐANG HIỆN
  const visible = (e) => !!(e && e.offsetParent && e.getBoundingClientRect().width > 0);
  function replyBox() {
    const all = [...document.querySelectorAll(SEL.replyBox)];
    return all.find(visible) ||
      [...document.querySelectorAll('#reply_box textarea, .reply-box-container textarea')].find((t) => visible(t) && t.name !== 'hiddenTextarea') ||
      all[0] || null;
  }
  function findSuggestion() {
    const list = [...document.querySelectorAll(SEL.suggestList)].find(visible) || document.querySelector(SEL.suggestList);
    if (!list) return null;
    return [...list.querySelectorAll(SEL.suggestItem)].find(
      (li) => li.querySelector(SEL.shortcutTag)?.textContent.trim() === CFG.shortcut
    );
  }

  // Đã mở đúng hội thoại? Ưu tiên so ID với selectedId của Pancake; dự phòng: tên ở header
  function isOpened(key, name) {
    const sel = selectedConvId();
    if (sel !== undefined && !isNameKey(key)) return sel === key;
    return headerHasName(name);
  }
  function headerHasName(name) {
    const col = document.querySelector(SEL.convCol);
    return [...document.querySelectorAll('body *')].some((e) =>
      e.children.length === 0 && !col.contains(e) && e.textContent.trim() === name && e.offsetParent
    );
  }

  // Thử click lần lượt nhiều phần tử con (React gắn onClick ở phần tử bên trong, event chỉ nổi lên chứ không đi xuống)
  async function openConv(item, key, name) {
    const leaves = [...item.querySelectorAll('*')].filter((e) => e.children.length === 0);
    let candidates = [
      ['link', item.querySelector('a[href]')],
      ['name', leaves.find((e) => e.textContent.trim() === name)],
      ['avatar', item.querySelector('img')],
      ['preview', leaves.find((e) => /\[|Botcake|Voice|Attachment/.test(e.textContent))],
      ['first', item.firstElementChild],
      ['item', item],
    ].filter(([, el]) => el);

    // Ưu tiên kiểu click đã thành công lần trước -> khỏi thử sai mất 3s/lần
    const ok = localStorage.getItem('pk_bulk_clickmode');
    if (ok) candidates.sort((a, b) => (b[0] === ok) - (a[0] === ok));

    for (const [mode, el] of candidates) {
      if (el.tagName === 'A') el.click(); else fireClick(el);
      if (await waitFor(() => isOpened(key, name), 2500)) {
        if (mode !== ok) localStorage.setItem('pk_bulk_clickmode', mode);
        await waitFor(() => headerHasName(name), 800);   // chờ khung chat chuyển xong (không bắt buộc)
        return true;
      }
    }
    return false;
  }

  // Gửi: thử Enter, nếu ô nhập chưa trống thì tìm nút gửi (máy bay giấy) và click
  const boxEmpty = (box) => !box.value.trim();
  function findSendBtn(box) {
    const area = box.closest('.reply-box-container') || document.querySelector('#reply_box');
    if (!area) return null;
    const byClass = area.querySelector('[class*="send" i], [id*="send" i]');
    if (byClass) return byClass;
    // fallback: icon/button nằm ngoài cùng bên phải, hàng dưới cùng của khung trả lời
    const icons = [...area.querySelectorAll('button, svg, i, [role="button"]')]
      .filter((e) => e.getBoundingClientRect().width > 0);
    icons.sort((a, b) => {
      const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      return (rb.bottom - ra.bottom) || (rb.right - ra.right);
    });
    return icons[0] || null;
  }
  // số ảnh đính kèm đang nằm trong khung trả lời (mẫu chỉ có ảnh thì ô chữ trống, phải nhìn ảnh)
  // ảnh đính kèm: đếm trong cả khung trả lời #reply_box (ảnh xem trước có thể nằm ngoài .reply-box-container)
  const attachCount = (box) => (document.querySelector('#reply_box') || box.closest('.reply-box-container') || document).querySelectorAll('img').length;
  const popupOpen = () => [...document.querySelectorAll(SEL.suggestList)].some((e) => !!e.offsetParent);
  // Gửi: Enter; nếu chưa gửi (thường do ảnh của mẫu còn đang tải lên) thì bấm Enter lại mỗi ~0,8s,
  // sau ~2,5s thử thêm nút gửi; tối đa ~8s. Ô nhập trống + hết ảnh đính kèm = đã gửi.
  async function sendNow(box, baseImgs = 0) {
    const cur = () => (box.isConnected ? box : replyBox()) || box;
    const sent = () => boxEmpty(cur()) && attachCount(cur()) <= baseImgs;
    const t0 = Date.now();
    let clicked = false, tries = 0;
    while (Date.now() - t0 < 8000) {
      const b = cur();
      // chỉ Enter lại khi chữ của mẫu CÒN trong ô (tránh gửi lặp ảnh khi chữ đã đi rồi)
      if (tries === 0 || !boxEmpty(b)) { b.focus(); pressEnter(b); tries++; }   // Enter lần 2 = gửi
      if (await waitFor(sent, 800, 50)) { if (tries > 1) log(`Gửi được sau ${tries} lần Enter (${((Date.now() - t0) / 1000).toFixed(1)}s)`); return true; }
      if (!clicked && Date.now() - t0 > 2500) {
        const btn = findSendBtn(b);
        if (btn) { log('Enter chưa gửi được, thử click nút gửi:', btn); fireClick(btn.closest('button, [role="button"]') || btn); clicked = true;
          if (await waitFor(sent, 800, 50)) return true; }
      }
    }
    return false;
  }

  async function waitImagesStable(box, maxMs = 2000) {
    const area = box.closest('.reply-box-container') || document.querySelector('#reply_box') || document;
    let last = -1, stable = 0;
    const t0 = Date.now();
    while (Date.now() - t0 < maxMs) {
      const n = area.querySelectorAll('img').length;
      stable = n === last ? stable + 1 : 0;
      last = n;
      if (stable >= 2) return n;
      await sleep(100);
    }
    return last;
  }

  /* ===== TỰ HỌC THỜI GIAN CHỜ =====
     apiMs: API gửi tin mất bao lâu mới phản hồi · redMs: tin lỗi mất bao lâu mới hiện đỏ.
     Chờ = mức 90% các lần trước × 1,3 (có giới hạn) -> không next quá sớm, cũng không chờ thừa. */
  const LS_TIMING = 'pk_bulk_timing';
  let timing = { api: [], red: [] };
  try { timing = Object.assign(timing, JSON.parse(localStorage.getItem(LS_TIMING) || '{}')); } catch (e) {}
  const p90 = (a) => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(b.length * 0.9))]; };
  function learn(kind, ms) {
    if (!(ms > 0 && ms < 60000)) return;
    timing[kind].push(Math.round(ms)); if (timing[kind].length > 40) timing[kind].shift();
    localStorage.setItem(LS_TIMING, JSON.stringify(timing));
  }
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const apiWaitMs = () => { const p = p90(timing.api); return p == null ? 2000 : clamp(p * 1.3, 800, 4000); };
  const redWaitMs = () => { const p = p90(timing.red); return p == null ? 3000 : clamp(p * 1.3 + 500, 1500, 10000); };
  // Đếm số "tin đỏ" ở cuối khung chat đang mở (để so trước / sau khi gửi)
  function redCount() {
    const sc = messageScroller();
    if (!sc) return 0;
    const box = sc.getBoundingClientRect();
    return [...sc.querySelectorAll('*')].filter((e) => {
      const r = e.getBoundingClientRect();
      if (!(r.width > 40 && r.height > 12 && r.bottom > box.bottom - 600 && r.top < box.bottom + 5)) return false;
      return isRedBg(getComputedStyle(e).backgroundColor) || (typeof e.className === 'string' && /fail|error|resend|retry/i.test(e.className));
    }).length;
  }
  function vlogRow(key, name, code, vres, text) {
    report.push({ t: Date.now(), key: isNameKey(key) ? '' : key, name, code, status: 'info', vres, err: text }); saveReport();
  }

  async function processOne(item) {
    const { key, name } = infoOf(item);
    const t0 = performance.now();
    log('→ Mở:', name, shortId(key));
    item.scrollIntoView({ block: 'center' });
    if (!(await openConv(item, key, name))) throw new Error('Không mở được hội thoại ' + name);
    await sleep(150);

    let box = await waitFor(() => replyBox());
    if (!box) throw new Error('Không thấy ô nhập #replyBoxComposer');
    const pg = pageOfKey(key);
    let li = null, baseImgs = 0;
    const tried = [];
    while (true) {
      const left = usableCodes(key);
      if (!left.length) {                                   // page không có mẫu nào trong các mã đang chọn
        setReactValue(box, '');
        noteNotpl(key, name, tried.length ? tried : codesLeftFor(key));
        log(`⚠ Bỏ qua ${name}: page ${pg || '?'} không có mẫu ${(tried.length ? tried : codesLeftFor(key)).join(', ')}`);
        return 'notpl';
      }
      CFG.shortcut = left[Math.floor(Math.random() * left.length)];
      log('Mã dùng:', CFG.shortcut);
      setReactValue(box, '');
      await sleep(80);
      baseImgs = attachCount(box);
      setReactValue(box, CFG.shortcut);
      li = await waitFor(findSuggestion, 5000);
      if (!li) {                                            // thử gõ lại 1 lần (phòng popup hiện chậm)
        setReactValue(box, ''); await sleep(150); setReactValue(box, CFG.shortcut);
        li = await waitFor(findSuggestion, 2500);
      }
      if (li) break;
      setReactValue(box, '');                               // xóa mã khỏi ô nhập
      if (!pg) throw new Error(`Không thấy mẫu ${CFG.shortcut} trong popup`);
      if (!missingTpl.has(pg)) missingTpl.set(pg, new Set());
      missingTpl.get(pg).add(CFG.shortcut);
      tried.push(CFG.shortcut);
      log(`⚠ Page ${pg} không có mẫu ${CFG.shortcut} → bỏ qua mã này cho page trong lượt chạy`);
    }
    // Bước 1 (= Enter lần 1): chọn mẫu -> nội dung đổ vào ô nhập
    fireClick(li.querySelector('.suggestion-row') || li);
    // Đã đổ mẫu = ô nhập không còn là "/ckX" (mẫu có chữ) hoặc có thêm ảnh đính kèm (mẫu chỉ có ảnh)
    const isFilled = () => {
      const v = box.value.trim();
      if (v && v !== CFG.shortcut) return true;                       // mẫu có chữ
      if (!v && attachCount(box) > baseImgs) return true;              // mẫu chỉ có ảnh
      if (!v && !popupOpen()) return true;                             // Pancake đã "ăn" mã /ckX và đóng popup
      return false;
    };
    let filled = await waitFor(isFilled, 3000);
    if (!filled) {
      log('Click mẫu chưa ăn, thử Enter lần 1');
      box.focus(); pressEnter(box);
      filled = await waitFor(isFilled, 3000);
    }
    if (!filled) log('Chẩn đoán ô nhập:', { value: box.value.slice(0, 60), imgs: attachCount(box), baseImgs,
      boxes: [...document.querySelectorAll('textarea')].map((t) => ({ id: t.id, vis: !!t.offsetParent, val: t.value.slice(0, 30) })) });
    if (!filled) throw new Error('Không đổ được nội dung mẫu vào ô nhập');
    // Chờ ảnh của mẫu gắn xong: số ảnh trong khung trả lời không đổi 3 lần liên tiếp (tối đa 2s)
    await waitImagesStable(box);
    // Bước 2 (= Enter lần 2): gửi -> xử lý trong sendNow()

    if (!CFG.autoSend) { log('✔ TEST xong (chưa gửi):', name); return; }

    const redBefore = redCount();
    current = addEntry(key, name, CFG.shortcut, 'pending');
    if (!(await sendNow(box, baseImgs))) {
      setResult(current, false, 'Không bấm gửi được (ô nhập chưa trống)');
      throw new Error('Đã chọn mẫu nhưng gửi không thành công: ' + name);
    }
    markSent(key, CFG.shortcut);
    markLast(key, current.t);

    // Xác minh TẠI CHỖ: chờ API phản hồi; nếu API báo lỗi (#10/#551) thì ở lại xem tin có hiện đỏ không
    const entry = current;
    await waitFor(() => entry.net || entry.status !== 'pending', apiWaitMs(), 50);
    if (entry.apiMs) learn('api', entry.apiMs);
    if (entry.status === 'verify') {
      const T = redWaitMs();
      setStatus(`⏳ ${name}: API báo lỗi, chờ tối đa ${(T / 1000).toFixed(1)}s xem tin có gửi được không...`);
      const red = await waitFor(() => redCount() > redBefore, T, 150);
      const at = new Date().toLocaleTimeString('vi-VN', { hour12: false });
      if (red) {
        learn('red', Date.now() - entry.t);
        setResult(entry, false, (entry.apiErr || 'Gửi lỗi') + ' (xác minh tại chỗ: tin đỏ)');
        vlogRow(key, name, entry.code, 'fail', '🔎 Xác minh tại chỗ → ✖ lỗi thật (tin đỏ)' + (isBlocked(key) ? ' → đã chặn vĩnh viễn' : ''));
      } else {
        entry.status = 'ok'; entry.err = ''; entry.verified = true;
        entry.vnote = `✔ xác minh tại chỗ ${at}: không có tin đỏ sau ${(T / 1000).toFixed(1)}s`;
        saveReport();
        vlogRow(key, name, entry.code, 'ok', `🔎 Xác minh tại chỗ → ✔ đã nhận (chờ ${(T / 1000).toFixed(1)}s)`);
      }
    }
    log(`✔ Xong: ${name} (${((performance.now() - t0) / 1000).toFixed(1)}s xử lý)`);
  }

  // Tìm khung cuộn của danh sách khách
  function listScroller() {
    const it = getConvItems()[0];
    for (let e = it && it.parentElement; e && e !== document.body; e = e.parentElement) {
      const oy = getComputedStyle(e).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && e.scrollHeight > e.clientHeight + 5) return e;
    }
    return null;
  }
  // Khung cuộn kể cả khi danh sách đang ngắn (chưa có thanh cuộn)
  function listScrollerAny() {
    const it = getConvItems()[0];
    for (let e = it && it.parentElement; e && e !== document.body; e = e.parentElement) {
      const oy = getComputedStyle(e).overflowY;
      if (oy === 'auto' || oy === 'scroll') return e;
    }
    return null;
  }
  const rowSig = () => { const a = getConvItems(); return a.length + ':' + a.map((it) => cidOf(it) || nameOf(it)).join('|'); };
  function kickScroll(sc) {
    sc.dispatchEvent(new Event('scroll', { bubbles: true }));
    sc.dispatchEvent(new WheelEvent('wheel', { deltaY: 600, bubbles: true, cancelable: true }));
  }
  // Cuộn xuống để Pancake tải thêm; true nếu có khách hợp lệ mới.
  // Pancake tải mỗi lần ~30 khách và tải trang sau KHÁ CHẬM (nhất là khi có bộ lọc) ->
  // chạm đáy thì chờ tới ~10s, cuộn "nhắc" lại 2 lần trước khi kết luận hết danh sách.
  async function loadMore() {
    let sc = listScroller() || listScrollerAny();
    if (!sc) { log('Không tìm thấy khung cuộn danh sách'); return 'noscroll'; }
    let bottomHits = 0;
    for (let i = 0; i < 40 && running; i++) {
      sc = listScroller() || listScrollerAny() || sc;          // Pancake có thể vẽ lại khung
      const before = sc.scrollTop, sig = rowSig();
      sc.scrollTop = before + sc.clientHeight * 0.9;
      kickScroll(sc);
      if (await waitFor(() => getTargets().length > 0, 2500)) return true;
      const moved = sc.scrollTop !== before, changed = rowSig() !== sig;
      if (moved || changed) { bottomHits = 0; continue; }   // còn cuộn được / có dòng mới -> cuộn tiếp
      // Đang ở đáy: chờ Pancake tải trang sau
      bottomHits++;
      setStatus(`Đang chờ Pancake tải thêm khách... (lần ${bottomHits}/3)`);
      sc.scrollTop = Math.max(0, sc.scrollHeight - sc.clientHeight - 200); kickScroll(sc);   // nhích lên rồi xuống
      await sleep(300);
      sc.scrollTop = sc.scrollHeight; kickScroll(sc);
      const h0 = sc.scrollHeight;
      await waitFor(() => getTargets().length > 0 || rowSig() !== sig || sc.scrollHeight !== h0, 10000, 250);
      if (getTargets().length) { log(`Pancake tải thêm khách sau ${bottomHits} lần chờ`); return true; }
      if (rowSig() !== sig || sc.scrollHeight !== h0) { bottomHits = 0; continue; }
      if (bottomHits >= 3) return getTargets().length > 0;
    }
    return getTargets().length > 0;
  }

  // Thống kê lý do các dòng đang hiện bị bỏ qua
  function skipStats() {
    const items = getConvItems(), fails = failedKeys();
    let ok = 0, fail = 0, tried = 0, manual = 0, today = 0, recentN = 0;
    items.forEach((it) => {
      const { key, name } = infoOf(it);
      if (isBlocked(key)) manual++;
      else if (skipRecent() && isRecentRow(it)) recentN++;
      else if (oneDaily() && sentToday(key)) today++;
      else if (!codesLeftFor(key).length) ok++;
      else if (skipFailed() && isFailed(fails, key, name)) fail++;
      else if (triedThisRun.has(key)) tried++;
    });
    return `${items.length} dòng đang hiện: ${recentN} khách tương tác hôm nay, ${today} đã nhận tin hôm nay, ${ok} đã nhận mã này, ${fail} lỗi bỏ qua, ${manual} bị chặn vĩnh viễn` + (tried ? `, ${tried} đã thử lượt này` : '');
  }

  // Kết thúc lượt: hiện lý do dừng trên panel + ghi 1 dòng vào log
  function finish(kind, reason, count) {
    const color = { done: '#16a34a', limit: '#1677ff', stop: '#d97706', error: '#dc2626' }[kind];
    const icon = { done: '🏁', limit: '🔢', stop: '⏹', error: '⚠️' }[kind];
    const text = `${icon} Dừng: ${reason} · Lượt này gửi ${count} khách`;
    log(text);
    report.push({ t: Date.now(), key: '', name: '— DỪNG —', code: '', status: 'info', err: reason + ` (gửi ${count})` });
    saveReport();
    stopMsg = { text, color };
    running = false; updateUI();
    flashPanel(color);
  }
  function flashPanel(color) {
    panel.style.boxShadow = `0 0 0 3px ${color}`;
    setTimeout(() => (panel.style.boxShadow = '0 2px 8px rgba(0,0,0,.2)'), 4000);
  }

  /* ================== XÁC MINH SAU (phương án C) ==================
     Khách bị API/ thông báo báo lỗi -> ⏳. Sau vài giây quay lại mở hội thoại, xem bong bóng tin cuối:
     đỏ/❗ = lỗi thật (✖, #551 thì chặn) · bình thường = đã nhận (✔). */
  function pendingVerify() {
    const last = new Map();
    report.forEach((e) => { if (e.status !== 'info' && e.status !== 'notpl') last.set(entryKey(e), e); });
    return [...last.values()].filter((e) => e.status === 'verify');
  }
  // key + tên đang chờ xác minh -> không gửi cho tới khi xác minh xong
  function verifyKeySet() {
    const st = new Set();
    pendingVerify().forEach((e) => { st.add(entryKey(e)); if (e.name) st.add(nameKey(e.name)); });
    return st;
  }
  // Khung chứa tin nhắn (cuộn được, không chứa ô trả lời)
  function messageScroller() {
    const col = document.querySelector('#message-col-list');
    if (!col) return null;
    const reply = document.querySelector('#reply_box');
    let best = null, bestH = 0;
    col.querySelectorAll('div').forEach((e) => {
      if (reply && e.contains(reply)) return;
      const oy = getComputedStyle(e).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && e.clientHeight > bestH) { best = e; bestH = e.clientHeight; }
    });
    return best;
  }
  const isRedBg = (c) => {
    const m = (c || '').match(/[\d.]+/g); if (!m || m.length < 3) return false;
    const [r, g, b, a = 1] = m.map(Number);
    return a > 0.3 && r > 170 && g < 110 && b < 110;
  };
  // Kiểm tra tin cuối của hội thoại đang mở: 'fail' | 'ok' | 'unknown'
  async function checkLastBubble() {
    await sleep(700);                                     // chờ khung chat vẽ xong
    const sc = messageScroller();
    if (!sc) return { r: 'unknown', why: 'không thấy khung tin nhắn' };
    sc.scrollTop = sc.scrollHeight;                       // xuống tin mới nhất
    await sleep(200);
    const box = sc.getBoundingClientRect();
    const zone = [...sc.querySelectorAll('*')].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 40 && r.height > 12 && r.bottom > box.bottom - 420 && r.top < box.bottom + 5;
    });
    const bad = zone.find((e) => isRedBg(getComputedStyle(e).backgroundColor) ||
      (typeof e.className === 'string' && /fail|error|resend|retry/i.test(e.className)));
    if (bad) return { r: 'fail', why: (typeof bad.className === 'string' ? bad.className : '').slice(0, 60) };
    return { r: 'ok', why: '' };
  }
  async function scrollListTo(top) {
    const sc = listScroller(); if (!sc) return false;
    const before = sc.scrollTop;
    sc.scrollTop = top === 'top' ? 0 : before + sc.clientHeight * 0.9;
    sc.dispatchEvent(new Event('scroll', { bubbles: true }));
    await sleep(1200);
    return sc.scrollTop !== before;
  }
  /* --- Tìm khách bằng ô "Tìm kiếm" của Pancake (không phụ thuộc vị trí trong danh sách) --- */
  function searchInput() {
    return document.querySelector('.conversation-menu-search-input') ||
      document.querySelector(SEL.convCol + ' input[placeholder*="Tìm"], ' + SEL.convCol + ' input[type="text"]');
  }
  function setInputValue(el, value) {
    el.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function submitSearch(el) {
    pressEnter(el);
    const form = el.closest('form');
    if (form) form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  }
  let searchUsed = false;
  // Tìm dòng khách: ID khớp; với dữ liệu cũ chưa có ID thì khớp theo tên
  const findRow = (key, nm) => getConvItems().find((it) =>
    isNameKey(key) ? nameOf(it) === nm : cidOf(it) === key);
  async function locateRow(key, nm, allowSearch = true) {
    let row = findRow(key, nm);                         // đang hiện sẵn -> khỏi tìm
    if (row || !allowSearch) return row || null;
    const inp = searchInput();
    if (!inp) return null;
    const queries = [nm];
    if (!isNameKey(key)) queries.push(key.split('_')[1]);   // thử thêm psid
    for (const q of queries) {
      if (!q || q === '?') continue;
      searchUsed = true;
      setInputValue(inp, q);
      row = await waitFor(() => findRow(key, nm), 2000);   // Pancake tự tìm khi gõ?
      if (row) return row;
      submitSearch(inp);                                    // ...hoặc cần Enter
      row = await waitFor(() => findRow(key, nm), 3000);
      if (row) return row;
    }
    return null;
  }
  async function clearSearch() {
    if (!searchUsed) return;
    const inp = searchInput();
    if (inp) { setInputValue(inp, ''); submitSearch(inp); inp.blur(); await sleep(1200); }
    searchUsed = false;
  }

  // allowSearch=false: xác minh giữa lượt gửi -> KHÔNG dùng ô Tìm kiếm (giữ nguyên bộ lọc Pancake),
  // chỉ xác minh khách đang hiện; khách còn lại xác minh khi kết thúc lượt
  // Khách ⏳ thuộc page đang mở? (đang ở chế độ gộp nhiều page thì tính tất cả)
  const onThisPage = (e) => { const pg = curPageId(); const kp = pageOfKey(entryKey(e)); return !pg || !kp || kp === pg; };
  const MAX_VTRIES = 2;   // xác minh không được quá 2 lần -> coi như đã nhận, thôi xác minh lại
  function giveUp(e, why) {
    e.vtries = (e.vtries || 0) + 1;
    if (e.vtries >= MAX_VTRIES) {
      e.status = 'ok'; e.err = ''; e.verified = false;
      e.vnote = `? không xác minh được sau ${e.vtries} lần (${why}) – coi như đã nhận, không xác minh lại`;
      markSent(entryKey(e), e.code);
      return true;
    }
    return false;
  }

  async function verifyPass(allowSearch = false) {
    const list = pendingVerify().filter(onThisPage);      // chỉ xác minh khách của page đang mở
    if (!list.length) return { ok: 0, fail: 0, left: 0, total: 0 };
    const newest = Math.max(...list.map((e) => e.t));
    const wait = 5000 - (Date.now() - newest);           // cho extension Pancake xử lý xong
    if (wait > 0) { setStatus(`⏳ Chờ ${Math.ceil(wait / 1000)}s rồi xác minh ${list.length} khách...`); await sleep(wait); }
    let ok = 0, fail = 0, done = 0;

    // xác minh 1 khách khi đã có dòng của khách trong danh sách
    async function verifyOne(e, it) {
      let key = entryKey(e);
      const nm = (!isNameKey(key) && names[key]) || e.name || displayName(key);
      const vlog = (vres, text) => { report.push({ t: Date.now(), key: isNameKey(key) ? '' : key, name: nm, code: e.code, status: 'info', vres, err: text }); saveReport(); };
      const cid = cidOf(it);
      if (isNameKey(key) && cid) { adopt(cid, nm); e.key = cid; key = cid; }   // gắn ID cho dữ liệu cũ
      done++;
      setStatus(`⏳ Xác minh ${done}/${list.length}: ${nm}`);
      it.scrollIntoView({ block: 'center' });
      if (!(await openConv(it, key, nm))) {
        const g = giveUp(e, 'không mở được hội thoại'); saveReport();
        vlog('unk', g ? '🔎 Xác minh → ? không mở được (lần cuối) → coi như đã nhận' : '🔎 Xác minh → ? không mở được hội thoại, để ⏳ lần sau');
        return;
      }
      const res = await checkLastBubble();
      const at = new Date().toLocaleTimeString('vi-VN', { hour12: false });
      if (res.r === 'fail') {
        fail++;
        setResult(e, false, (e.apiErr || 'Gửi lỗi') + ' (đã xác minh: tin đỏ)');
        vlog('fail', '🔎 Xác minh → ✖ lỗi thật (tin đỏ)' + (isBlocked(key) ? ' → đã chặn vĩnh viễn' : ''));
      } else if (res.r === 'ok') {
        ok++; e.status = 'ok'; e.err = ''; e.verified = true; e.vnote = `✔ đã xác minh ${at}: tin gửi bình thường`;
        markSent(key, e.code); saveReport();
        vlog('ok', '🔎 Xác minh → ✔ đã nhận (tin bình thường)');
      } else {
        const g = giveUp(e, res.why || 'không kiểm tra được'); saveReport();
        vlog('unk', '🔎 Xác minh → ? ' + (res.why || 'không kiểm tra được') + (g ? ' (lần cuối) → coi như đã nhận' : ', để ⏳ lần sau'));
      }
      log('Xác minh', nm, key, '→', res.r, res.why);
    }
    const matchRow = (e, it) => {
      const k = entryKey(e), cid = cidOf(it);
      return isNameKey(k) ? nameOf(it) === k.slice(5) : cid === k;
    };

    if (allowSearch) {
      // dùng ô Tìm kiếm: tìm được khách ở bất kỳ đâu, NHƯNG Pancake sẽ bỏ bộ lọc đang đặt
      for (const e of list) {
        if (!running) break;
        const key = entryKey(e);
        const nm = (!isNameKey(key) && names[key]) || e.name || displayName(key);
        setStatus(`⏳ Xác minh: ${nm} (đang tìm...)`);
        const it = await locateRow(key, nm, true);
        if (!it) {
          const g = giveUp(e, 'không tìm thấy khách');
          report.push({ t: Date.now(), key: isNameKey(key) ? '' : key, name: nm, code: e.code, status: 'info', vres: 'unk',
            err: g ? '🔎 Xác minh → ? không tìm thấy khách (lần cuối) → coi như đã nhận, thôi xác minh lại' : '🔎 Xác minh → ? không tìm thấy khách (kể cả bằng ô Tìm kiếm), để ⏳ lần sau' });
          saveReport(); continue;
        }
        await verifyOne(e, it);
      }
      await clearSearch();
    } else {
      // GIỮ bộ lọc Pancake: chỉ dò trong danh sách đang lọc (cuộn xuống tối đa 15 lần)
      const todo = new Set(list);
      await scrollListTo('top');
      for (let pass = 0; pass < 15 && running && todo.size; pass++) {
        for (const it of getConvItems()) {
          if (!running || !todo.size) break;
          const e = [...todo].find((x) => matchRow(x, it));
          if (!e) continue;
          todo.delete(e);
          await verifyOne(e, it);
        }
        if (todo.size && !(await scrollListTo('down'))) break;
      }
      await scrollListTo('top');
    }
    const gave = list.filter((x) => x.status === 'ok' && x.verified === false).length;
    const result = { ok, fail, gave, left: list.filter((x) => x.status === 'verify').length, total: list.length };
    report.push({ t: Date.now(), key: '', name: '— XÁC MINH —', code: '', status: 'info', err: verifyText(result).replace(/^ · /, '') });
    saveReport();
    return result;
  }
  const verifyText = (v) => (v.total ? ` · Xác minh ${v.total}: ✔ ${v.ok} đã nhận, ✖ ${v.fail} lỗi thật` + (v.gave ? `, ? ${v.gave} không xác minh được (coi như đã nhận)` : '') + (v.left ? `, ⏳ ${v.left} còn chờ` : '') : '');

  // Tóm tắt khách bỏ qua do page thiếu mẫu
  function notplText() {
    if (!notplRun.size) return '';
    const byPg = new Map();
    notplRun.forEach((v) => { const k = v.page || '?'; if (!byPg.has(k)) byPg.set(k, { n: 0, codes: new Set() }); const o = byPg.get(k); o.n++; v.codes.forEach((c) => o.codes.add(c)); });
    return ` · ⚠ Bỏ qua ${notplRun.size} khách do page không có mẫu: ` +
      [...byPg].map(([p, o]) => `Page ${p} (${[...o.codes].join(', ')}: ${o.n} khách)`).join('; ');
  }
  async function run(limit = CFG.maxPerRun) {
    if (!getCodes().length) { stopMsg = { text: '⚠ Chưa chọn mã nào – bấm chọn mã ở trên trước khi gửi', color: '#dc2626' }; updateUI(); return; }
    running = true; stopMsg = null; updateUI();
    triedThisRun.clear(); missingTpl.clear(); notplRun.clear();
    let count = 0;
    const end = async (kind, reason) => {
      let v = { total: 0 };
      // Xác minh 1 lần khi xong lượt, dùng ô Tìm kiếm (khách vừa gửi đã rơi khỏi bộ lọc "từ hôm qua về trước")
      if (kind !== 'stop' && pendingVerify().filter(onThisPage).length) v = await verifyPass(true);
      const warn = v.total ? ' · ⚠ Đã dùng ô Tìm kiếm để xác minh: kiểm tra / đặt lại bộ lọc Pancake trước lượt sau' : '';
      return finish(kind, reason + verifyText(v) + notplText() + warn, count);
    };
    log(`Tìm thấy ${getConvItems().length} dòng khách, ${getTargets().length} khách hợp lệ`);
    while (true) {
      if (!running) return end('stop', 'Bạn bấm Stop');
      if (count >= limit) return end('limit', `Đủ giới hạn Tối đa (${limit})`);

      const targets = getTargets();
      if (!targets.length) {
        setStatus('Đang cuộn tải thêm khách...');
        const r = await loadMore();
        if (r === true) continue;
        if (!running) return end('stop', 'Bạn bấm Stop');
        if (r === 'noscroll') return end('done', `Hết khách trong danh sách (danh sách ngắn, không cần cuộn) (${skipStats()})`);
        return end('done', `Đã cuộn hết danh sách, không còn khách mới (${skipStats()})`);
      }
      const tInfo = infoOf(targets[0]);
      triedThisRun.add(tInfo.key);
      try { if ((await processOne(targets[0])) !== 'notpl') count++; }
      catch (e) {
        log('✖ Lỗi:', e.message);
        if (!report.length || report[report.length - 1].status !== 'fail' || Date.now() - report[report.length - 1].t > 3000)
          addEntry(tInfo.key, tInfo.name, CFG.shortcut, 'fail', 'Script: ' + e.message);
        return end('error', 'Lỗi thao tác: ' + e.message);
      }
      setStatus(`Đang chạy... ${count}/${limit}` + (pendingVerify().length ? ` · ⏳ ${pendingVerify().length} chờ xác minh` : ''));
      if (count < limit) await sleep(rand(CFG.delayMin, CFG.delayMax));
    }
  }

  /* -------- Panel điều khiển -------- */
  const panel = document.createElement('div');
  panel.style.cssText =
    'position:fixed;right:16px;top:60px;z-index:99999;background:#fff;border:1px solid #ccc;' +
    'border-radius:8px;padding:8px;font:12px sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.2);' +
    'resize:both;overflow:auto;width:360px;min-width:280px;min-height:40px;max-width:95vw;max-height:95vh;box-sizing:border-box';
  panel.innerHTML = `
    <div id="pkHead" style="cursor:move;user-select:none;display:flex;justify-content:space-between;gap:8px">
      <b>⠿ Bulk Pancake <span style="font-weight:normal;color:#888;font-size:11px">v2.9.17</span></b>
      <span style="white-space:nowrap">
        <span id="pkZoomOut" style="cursor:pointer;padding:0 4px" title="Chữ nhỏ hơn">A−</span>
        <span id="pkZoomIn" style="cursor:pointer;padding:0 4px" title="Chữ to hơn">A+</span>
        <span id="pkMin" style="cursor:pointer;padding:0 4px" title="Thu gọn / mở rộng">▁</span>
      </span>
    </div>
    <div id="pkBody">
    Mã: <input id="pkCodes" list="pkCodeDL" style="width:150px;font-size:12px" placeholder="/ck4, /ck41">
    <datalist id="pkCodeDL"></datalist>
    <button id="pkLibEdit" title="Mã tự thêm trên máy này (ngoài Sheet chung)">⚙ Mã riêng</button>
    <button id="pkSync" title="Tải lại danh sách mã từ Google Sheet chung">↻</button>
    <button id="pkNotesBtn" title="Xem danh sách mã kèm ghi chú">ℹ Ghi chú</button>
    <button id="pkSelAll" title="Chọn tất cả mã đang hiện">☑ Tất cả</button>
    <button id="pkSelNone" title="Bỏ chọn tất cả mã">☐ Bỏ chọn</button><br>
    <div id="pkSyncInfo" style="font-size:10px;color:#888"></div>
    <div id="pkChips" style="margin:2px 0;display:flex;flex-wrap:wrap;gap:3px"></div>
    <div id="pkNotes" style="display:none;margin:2px 0;max-height:200px;overflow-y:auto;border:1px solid #eee;border-radius:4px"></div>
    <div id="pkLibBox" style="display:none;margin:3px 0">
      <textarea id="pkLibTa" rows="5" wrap="off" style="width:100%;box-sizing:border-box;font-size:11px" placeholder="Mã riêng của máy này (ngoài Sheet chung)&#10;Mỗi dòng 1 mã, ghi chú sau dấu |&#10;/ck99 | thử nghiệm"></textarea><br>
      <button id="pkLibSave">Lưu mã riêng</button> <span style="color:#888">Mã trong Sheet chung không cần thêm ở đây</span>
    </div>
    Giãn cách (giây): <input id="pkDelay" style="width:50px;font-size:12px" placeholder="2-4">
    Tối đa: <input id="pkMax" type="number" min="1" style="width:50px;font-size:12px" placeholder="30"><br>
    <button id="pkOne">Gửi 1 khách</button>
    <button id="pkStart" style="color:red">Gửi tất cả</button>
    <button id="pkStop">Stop</button>
    <button id="pkScan">Scan</button>
    <button id="pkReset" title="Cho phép gửi lại các mã đang nhập cho mọi khách (không ảnh hưởng DS chặn)">Reset mã này</button>
    <div style="margin-top:4px">
      <button id="pkSkipCur" title="Chặn vĩnh viễn khách của hội thoại đang mở (bấm lại để bỏ chặn)">🚫 Chặn khách đang mở</button>
      <button id="pkSkipEdit">DS chặn vĩnh viễn (<span id="pkSkipN">0</span>)</button>
    </div>
    <div style="margin-top:4px">
      <button id="pkVerify" title="Mở lại các khách ⏳ để xem tin thật đã gửi được hay lỗi">⏳ Xác minh (<span id="pkVerifyN">0</span>)</button>
      <button id="pkVerifyView" title="Xem danh sách khách đang chờ xác minh">📋 DS chờ xác minh</button>
      <button id="pkCheckCur" title="Kiểm tra tin cuối của hội thoại đang mở có bị lỗi (đỏ) không">🔎 Kiểm tra tin cuối</button>
      <button id="pkDiag" title="Thử chọn mẫu trên hội thoại đang mở (KHÔNG gửi) và ghi chẩn đoán">🧪 Thử mẫu</button>
    </div>
    <div id="pkVerifyBox" style="display:none;margin-top:4px">
      <div id="pkVerifyList" style="max-height:160px;overflow-y:auto;font:11px/1.45 monospace;background:#fffbeb;border:1px solid #fde68a;border-radius:4px;padding:2px 4px"></div>
      <button id="pkVerifyCopy" style="margin-top:3px">Copy DS</button>
    </div>
    <div id="pkSkipBox" style="display:none;margin-top:4px">
      <textarea id="pkSkipTa" rows="5" wrap="off" style="width:100%;box-sizing:border-box;font-size:11px" placeholder="Mỗi dòng: Tên – ID (lý do)&#10;Thêm mới: dán ID hoặc tên"></textarea><br>
      <button id="pkSkipSave">Lưu</button> <span style="color:#888">Mỗi dòng 1 khách · dán ID hoặc tên · xóa dòng = bỏ chặn</span><br>
      <button id="pkOldToVerify" style="margin-top:3px" title="Bỏ chặn các khách lý do (cũ) và đưa sang ⏳ chờ xác minh">↩ Chặn cũ → chờ xác minh (<span id="pkOldN">0</span>)</button>
    </div>
    <label style="display:block;margin-top:4px"><input type="checkbox" id="pkAutoBlock"> Tự chặn vĩnh viễn khách lỗi #551 (không có mặt)</label>
    <label style="display:block;margin-top:4px;font-weight:bold" title="Mặc định BẬT. Tắt chỉ có hiệu lực trong hôm nay, sang ngày mới tự bật lại">
      <input type="checkbox" id="pkDaily"> Mỗi khách tối đa 1 tin/ngày <span id="pkDailyN" style="color:#0891b2;font-weight:normal"></span></label>
    <label style="display:block;margin-top:4px" title="Lỗi #10 = ngoài khung thời gian; extension Pancake tự gửi lại và thường thành công. Bật = không dừng lại chờ xác minh các khách này (nhanh hơn nhiều)">
      <input type="checkbox" id="pkTrust10"> Lỗi #10 coi như gửi được (không chờ xác minh)</label>
    <label style="display:block;margin-top:4px" title="Khách có tin nhắn/cập nhật trong hôm nay (giờ hiện dạng HH:MM) sẽ không được gửi">
      <input type="checkbox" id="pkSkipRecent"> Bỏ qua khách có tương tác hôm nay</label>
    <label style="display:block;margin-top:4px"><input type="checkbox" id="pkSkipFail"> Bỏ qua khách lỗi tạm thời (không gửi lại) <span id="pkFailN" style="color:#dc2626"></span></label>
    <div id="pkStatus" style="margin-top:4px;color:#555"></div>
    <div style="margin-top:6px;border-top:1px solid #eee;padding-top:4px">
      <button id="pkStatsBtn">📊 Thống kê theo mã</button>
      <div id="pkStats" style="display:none;margin-top:4px;max-height:220px;overflow-y:auto"></div>
    </div>
    <div style="margin-top:6px;border-top:1px solid #eee;padding-top:4px;display:flex;justify-content:space-between;align-items:center;gap:6px">
      <span id="pkCount"></span>
      <span>
        <select id="pkFilter" style="font-size:11px"><option value="all">Tất cả</option><option value="fail">Lỗi</option><option value="ok">Thành công</option><option value="verify">Chờ xác minh</option><option value="vres">Kết quả xác minh</option><option value="notpl">Thiếu mẫu</option></select>
        <button id="pkCopy" title="Copy CSV để dán vào Google Sheets">Copy</button>
        <button id="pkClearLog">Xóa log</button>
      </span>
    </div>
    <div id="pkLog" style="height:180px;overflow-y:auto;font:11px/1.45 monospace;margin-top:4px;background:#fafafa;border:1px solid #eee;border-radius:4px;padding:2px 4px"></div>
    </div>`;
  // Bọc nội dung vào 1 lớp trong: phóng to/thu nhỏ chữ chỉ áp lên lớp này,
  // khung ngoài (vị trí, kéo thả, kéo giãn) giữ nguyên toạ độ thật -> không bị lệch chuột / nhảy vị trí
  const inner = document.createElement('div');
  inner.id = 'pkInner';
  while (panel.firstChild) inner.appendChild(panel.firstChild);
  panel.appendChild(inner);
  document.body.appendChild(panel);

  // --- Kéo thả panel (giữ chuột ở tiêu đề) + nhớ vị trí ---
  const LS_POS = 'pk_bulk_pos_v2'; // đổi key để bỏ vị trí cũ đã lưu
  const clampPos = (x, y) => [
    Math.max(0, Math.min(x, window.innerWidth - panel.offsetWidth)),
    Math.max(0, Math.min(y, window.innerHeight - panel.offsetHeight)),
  ];
  const placeAt = (x, y) => {
    [x, y] = clampPos(x, y);
    Object.assign(panel.style, { left: x + 'px', top: y + 'px', right: 'auto', bottom: 'auto' });
  };
  try { const p = JSON.parse(localStorage.getItem(LS_POS)); if (p) placeAt(p.x, p.y); } catch (e) {}
  const head = panel.querySelector('#pkHead');
  head.addEventListener('mousedown', (ev) => {
    if (['pkMin', 'pkZoomIn', 'pkZoomOut'].includes(ev.target.id)) return;
    ev.preventDefault();
    const r = panel.getBoundingClientRect();
    const dx = ev.clientX - r.left, dy = ev.clientY - r.top;
    const move = (e) => placeAt(e.clientX - dx, e.clientY - dy);
    const up = () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      const r2 = panel.getBoundingClientRect();
      localStorage.setItem(LS_POS, JSON.stringify({ x: r2.left, y: r2.top }));
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  });

  // --- Thu gọn / mở rộng + nhớ trạng thái ---
  const body = panel.querySelector('#pkBody');
  // --- Kéo to / thu nhỏ khung (góc phải dưới) + cỡ chữ, nhớ lại ---
  const LS_SIZE = 'pk_bulk_size';
  const logBox = panel.querySelector('#pkLog');
  let zoom = parseFloat(localStorage.getItem('pk_bulk_zoom') || '1');
  const applyZoom = () => { inner.style.zoom = zoom; localStorage.setItem('pk_bulk_zoom', zoom); try { fitLog(); } catch (e) {} };
  panel.querySelector('#pkZoomIn').onclick = () => { zoom = Math.min(1.6, +(zoom + 0.1).toFixed(1)); applyZoom(); };
  panel.querySelector('#pkZoomOut').onclick = () => { zoom = Math.max(0.7, +(zoom - 0.1).toFixed(1)); applyZoom(); };
  applyZoom();
  try {
    const sz = JSON.parse(localStorage.getItem(LS_SIZE) || 'null');
    if (sz) { panel.style.width = sz.w + 'px'; if (sz.h) panel.style.height = sz.h + 'px'; }
  } catch (e) {}
  // Khi khung được kéo cao/thấp: khung log giãn theo để lấp đầy
  function fitLog() {
    if (!panel.style.height || body.style.display === 'none') { logBox.style.height = '180px'; return; }
    // log là phần tử cuối: cho nó chiếm từ mép trên của log tới đáy panel
    const z = parseFloat(inner.style.zoom) || 1;
    const avail = (panel.getBoundingClientRect().bottom - logBox.getBoundingClientRect().top) / z - 8 /*padding*/ - 6;
    logBox.style.height = Math.max(60, Math.floor(avail)) + 'px';
  }
  let sizeTimer = null;
  if (window.ResizeObserver) new ResizeObserver(() => {
    fitLog();
    clearTimeout(sizeTimer);
    sizeTimer = setTimeout(() => {
      if (body.style.display === 'none') return;
      localStorage.setItem(LS_SIZE, JSON.stringify({ w: panel.offsetWidth, h: panel.style.height ? panel.offsetHeight : 0 }));
    }, 300);
  }).observe(panel);

  let savedH = '';
  const setMin = (m) => {
    if (m) { savedH = panel.style.height; panel.style.height = ''; panel.style.resize = 'none'; }
    else { if (savedH) panel.style.height = savedH; panel.style.resize = 'both'; }
    body.style.display = m ? 'none' : '';
    panel.querySelector('#pkMin').textContent = m ? '▢' : '▁';
    localStorage.setItem('pk_bulk_min', m ? '1' : '');
  };
  setMin(!!localStorage.getItem('pk_bulk_min'));
  panel.querySelector('#pkMin').onclick = () => setMin(body.style.display !== 'none');

  const setStatus = (t) => (panel.querySelector('#pkStatus').textContent = t);
  function updateUI() {
    panel.querySelector('#pkStart').disabled = running;
    panel.querySelector('#pkOne').disabled = running;
    panel.querySelector('#pkVerify').disabled = running;
    const st = panel.querySelector('#pkStatus');
    if (running) { st.style.color = '#555'; st.textContent = 'Đang chạy...'; return; }
    st.style.color = stopMsg ? stopMsg.color : '#555';
    st.textContent = (stopMsg ? stopMsg.text + ' · ' : '') + `Đã nhận mã ${getCodes().join(', ')}: ${sentCountCurrent()} khách` +
      ` · ⏱ tự học: chờ API ${(apiWaitMs() / 1000).toFixed(1)}s, chờ tin đỏ ${(redWaitMs() / 1000).toFixed(1)}s`;
  }
  const codesInput = panel.querySelector('#pkCodes');
  codesInput.value = getCodes().join(', ');

  // --- Thư viện mã = mã từ Google Sheet chung (ưu tiên) + mã riêng của máy này ---
  const LS_LIB = 'pk_bulk_code_lib';            // mã riêng (máy này)
  const LS_SHEET = 'pk_bulk_sheet_cache';       // bản lưu gần nhất của Sheet chung
  const normCode = (c) => { c = String(c || '').trim(); return c ? (c.startsWith('/') ? c : '/' + c) : ''; };
  const curPageId = () => (location.pathname.match(/\d{6,}/) || [])[0] || '';
  let localLib = [];
  try { localLib = JSON.parse(localStorage.getItem(LS_LIB) || '[]'); } catch (e) {}
  let sheetCache = null;                        // { t, rows:[{code,note,date,active,pages}] }
  try { sheetCache = JSON.parse(localStorage.getItem(LS_SHEET) || 'null'); } catch (e) {}
  let syncErr = '';
  const saveLib = () => localStorage.setItem(LS_LIB, JSON.stringify(localLib));

  // Mã của Sheet áp dụng cho page đang mở (bỏ mã "Ngừng")
  function sheetCodes() {
    if (!sheetCache) return [];
    const pg = curPageId();
    return sheetCache.rows.filter((r) => r.active && (!r.pages.length || r.pages.includes(pg)));
  }
  // DS hiển thị: Sheet trước (theo thứ tự trong Sheet), rồi mã riêng chưa có trong Sheet
  function allCodes() {
    const sh = sheetCodes().map((r) => ({ code: r.code, note: [r.note, r.date].filter(Boolean).join(' · '), src: 'sheet' }));
    const inSheet = new Set((sheetCache?.rows || []).map((r) => r.code));
    return sh.concat(localLib.filter((x) => !inSheet.has(x.code)).map((x) => ({ ...x, src: 'local' })));
  }

  // CSV parser (hỗ trợ dấu phẩy / xuống dòng trong ngoặc kép)
  function parseCSV(text) {
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
      else if (ch === '"') q = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }
  function rowsFromCSV(text) {
    const t = parseCSV(text).filter((r) => r.some((c) => c.trim()));
    if (!t.length) return [];
    const h = t[0].map((x) => norm(x));
    const col = (re, def) => { const i = h.findIndex((x) => re.test(x)); return i >= 0 ? i : def; };
    const cCode = col(/^mã|^ma\b|code/, 1), cNote = col(/tóm tắt|ghi chú|nội dung|note/, 2),
      cDate = col(/ngày|date/, 0), cStat = col(/trạng thái|status/, -1), cPage = col(/^page/, -1);
    return t.slice(1).map((r) => ({
      code: normCode(r[cCode]),
      note: (r[cNote] || '').trim(),
      date: (r[cDate] || '').trim(),
      active: cStat < 0 || !/ngừng|ngung|stop|off|tắt|tat|ẩn/i.test(r[cStat] || ''),
      pages: cPage < 0 ? [] : String(r[cPage] || '').split(/[,\s;]+/).map((x) => x.trim()).filter(Boolean),
    })).filter((x) => x.code && x.code !== '/');
  }

  async function syncCodes(manual) {
    if (!CFG.codeSheetUrl) return;
    try {
      const r = await fetch(CFG.codeSheetUrl + (CFG.codeSheetUrl.includes('?') ? '&' : '?') + '_t=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const rows = rowsFromCSV(await r.text());
      if (!rows.length) throw new Error('Sheet trống hoặc sai cột');
      sheetCache = { t: Date.now(), rows };
      localStorage.setItem(LS_SHEET, JSON.stringify(sheetCache));
      syncErr = '';
      // mã đang chọn mà đã "Ngừng"/bị xóa khỏi Sheet -> tự bỏ chọn
      const valid = new Set(allCodes().map((x) => x.code));
      const cur = getCodes(), keep = cur.filter((c) => valid.has(c));
      if (keep.length !== cur.length && !running) {
        const removed = cur.filter((c) => !valid.has(c));
        setCodes(keep.length ? keep : []);
        setStatus(`⚠ Đã bỏ chọn mã ngừng dùng / không còn trong Sheet: ${removed.join(', ')}`);
      } else if (manual) setStatus(`↻ Đã tải ${sheetCodes().length} mã từ Sheet chung`);
    } catch (e) {
      syncErr = /Failed to fetch|NetworkError|Content Security/i.test(e.message)
        ? 'Không đọc được Sheet (có thể Pancake chặn – xem Console)' : e.message;
      log('Lỗi đồng bộ DS mã:', e.message);
      if (manual) setStatus('⚠ ' + syncErr + (sheetCache ? ' – đang dùng bản lưu gần nhất' : ''));
    }
    renderLib();
  }

  function setCodes(list) {
    localStorage.setItem(LS_CODES, list.join(', '));
    codesInput.value = list.length ? getCodes().join(', ') : '';
    log('Đã chọn mã:', list);
    renderChips(); updateUI(); renderStats();
  }
  function addToLib(codes) {
    const known = new Set(allCodes().map((x) => x.code));
    let added = false;
    codes.forEach((c) => { if (c && !known.has(c)) { localLib.push({ code: c, note: '' }); added = true; } });
    if (added) { saveLib(); renderLib(); }
  }
  function renderChips() {
    const cur = new Set(codesInput.value ? getCodes() : []);
    const lib = allCodes();
    panel.querySelector('#pkChips').innerHTML = lib.map((x) => {
      const on = cur.has(x.code), n = sentBy.get(x.code)?.size || 0;
      const border = x.src === 'local' ? '1px dashed #999' : `1px solid ${on ? '#1677ff' : '#ccc'}`;
      return `<span data-code="${esc(x.code)}" title="${esc((x.note ? x.note + ' · ' : '') + (x.src === 'local' ? 'mã riêng máy này · ' : '') + 'đã gửi ' + n + ' khách · bấm để chọn/bỏ')}" ` +
        `style="cursor:pointer;user-select:none;padding:1px 6px;border-radius:10px;font-size:11px;border:${border};` +
        `background:${on ? '#1677ff' : '#f5f5f5'};color:${on ? '#fff' : '#333'}">${on ? '✓ ' : ''}${esc(x.code)}</span>`;
    }).join('') || '<i style="color:#999;font-size:11px">Chưa có mã</i>';
    panel.querySelector('#pkCodeDL').innerHTML = lib.map((x) => `<option value="${esc(x.code)}">${esc(x.note)}</option>`).join('');
    const nb = panel.querySelector('#pkNotes');
    if (nb.style.display !== 'none') {
      const td = 'style="padding:2px 4px;border-bottom:1px solid #f0f0f0;vertical-align:top"';
      nb.innerHTML = `<table style="border-collapse:collapse;width:100%;font-size:11px">
        <tr style="background:#f3f4f6"><th ${td}></th><th ${td}>Mã</th><th ${td}>Tóm tắt nội dung</th><th ${td}>Ngày</th><th ${td} title="Số khách đã nhận mã này">Đã gửi</th></tr>` +
        lib.map((x) => {
          const on = cur.has(x.code), r = (sheetCache?.rows || []).find((y) => y.code === x.code);
          return `<tr data-code="${esc(x.code)}" style="cursor:pointer;${on ? 'background:#eff6ff;font-weight:bold' : ''}">
            <td ${td}>${on ? '✓' : ''}</td><td ${td}>${esc(x.code)}${x.src === 'local' ? ' <span style="color:#999">(riêng)</span>' : ''}</td>
            <td ${td}>${esc(r ? r.note : x.note)}</td><td ${td} style="white-space:nowrap;color:#888">${esc(r ? r.date : '')}</td>
            <td ${td} style="text-align:right">${sentBy.get(x.code)?.size || 0}</td></tr>`;
        }).join('') + '</table>';
    }
    const info = panel.querySelector('#pkSyncInfo');
    info.style.color = syncErr ? '#dc2626' : '#888';
    info.textContent = syncErr ? '⚠ ' + syncErr + (sheetCache ? ` · dùng bản lưu ${new Date(sheetCache.t).toLocaleString('vi-VN')}` : '')
      : sheetCache ? `📄 Sheet chung: ${sheetCodes().length} mã cho page này · cập nhật ${new Date(sheetCache.t).toLocaleTimeString('vi-VN', { hour12: false })}` : '📄 Đang tải DS mã...';
  }
  function renderLib() {
    const ta = panel.querySelector('#pkLibTa');
    if (document.activeElement !== ta) ta.value = localLib.map((x) => x.code + (x.note ? ' | ' + x.note : '')).join('\n');
    renderChips();
  }
  panel.querySelector('#pkSelAll').onclick = () => { if (!running) setCodes(allCodes().map((x) => x.code)); };
  panel.querySelector('#pkSelNone').onclick = () => { if (!running) setCodes([]); };
  panel.querySelector('#pkNotesBtn').onclick = () => {
    const nb = panel.querySelector('#pkNotes');
    nb.style.display = nb.style.display === 'none' ? '' : 'none';
    renderChips(); fitLog();
  };
  // bấm 1 dòng trong bảng ghi chú = chọn / bỏ mã đó
  panel.querySelector('#pkNotes').addEventListener('click', (ev) => {
    const c = ev.target.closest('[data-code]')?.dataset.code; if (!c || running) return;
    const cur = codesInput.value ? getCodes() : [];
    setCodes(cur.includes(c) ? cur.filter((x) => x !== c) : [...cur, c]);
  });
  panel.querySelector('#pkChips').addEventListener('click', (ev) => {
    const c = ev.target.closest('[data-code]')?.dataset.code; if (!c || running) return;
    const cur = codesInput.value ? getCodes() : [];
    setCodes(cur.includes(c) ? cur.filter((x) => x !== c) : [...cur, c]);
  });
  panel.querySelector('#pkLibEdit').onclick = () => {
    const b = panel.querySelector('#pkLibBox');
    b.style.display = b.style.display === 'none' ? '' : 'none';
    renderLib(); fitLog();
  };
  panel.querySelector('#pkLibSave').onclick = () => {
    const seen = new Set();
    localLib = panel.querySelector('#pkLibTa').value.split('\n').map((l) => {
      const [c, ...rest] = l.split('|');
      return { code: normCode(c), note: rest.join('|').trim() };
    }).filter((x) => x.code && !seen.has(x.code) && seen.add(x.code));
    saveLib(); panel.querySelector('#pkLibTa').blur(); renderLib();
    setStatus(`Đã lưu mã riêng: ${localLib.length} mã`);
  };
  panel.querySelector('#pkSync').onclick = () => syncCodes(true);
  // Bản trước lưu mọi mã vào DS riêng -> bỏ những mã đã có trong Sheet
  if (!localStorage.getItem('pk_bulk_lib_v28')) {
    localStorage.setItem('pk_bulk_lib_v28', '1');
    localStorage.setItem('pk_bulk_lib_v28_pending', '1');
  }
  // gõ tay vào ô Mã: mã mới tự thêm vào DS mã
  codesInput.onchange = () => {
    const list = codesInput.value.split(/[,\s]+/).map(normCode).filter(Boolean);
    addToLib(list);
    setCodes(list);
  };
  const delayInput = panel.querySelector('#pkDelay');
  const applyDelay = (v) => {
    const [mn, mx] = String(v).split(/[-–,\s]+/).map(Number).filter((n) => n >= 0);
    if (mn === undefined) return;
    CFG.delayMin = mn * 1000;
    CFG.delayMax = Math.max(mn, mx ?? mn) * 1000 + 1;
    delayInput.value = `${mn}-${Math.max(mn, mx ?? mn)}`;
    localStorage.setItem('pk_bulk_delay', delayInput.value);
  };
  applyDelay(localStorage.getItem('pk_bulk_delay') || `${CFG.delayMin / 1000}-${CFG.delayMax / 1000}`);
  delayInput.onchange = () => { applyDelay(delayInput.value); log('Giãn cách:', delayInput.value, 'giây'); };
  const maxInput = panel.querySelector('#pkMax');
  const applyMax = (v) => {
    const n = parseInt(v, 10);
    CFG.maxPerRun = n > 0 ? n : 30;
    maxInput.value = CFG.maxPerRun;
    localStorage.setItem('pk_bulk_max', CFG.maxPerRun);
  };
  applyMax(localStorage.getItem('pk_bulk_max') || 30);
  maxInput.onchange = () => { applyMax(maxInput.value); log('Tối đa mỗi lượt:', CFG.maxPerRun); };
  // --- Hiển thị log ---
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const hhmm = (t) => new Date(t).toLocaleTimeString('vi-VN', { hour12: false });
  const SCAN_ST = {
    ok:    { label: 'Hợp lệ',   color: '#16a34a', outline: '2px solid #16a34a' },
    got:   { label: 'Đã nhận',  color: '#d97706', outline: '2px dashed #d97706' },
    block: { label: 'Bị chặn',  color: '#dc2626', outline: '2px solid #dc2626' },
    fail:  { label: 'Lỗi',      color: '#9333ea', outline: '2px dashed #9333ea' },
    wait:  { label: 'Chờ xác minh', color: '#d97706', outline: '2px dotted #d97706' },
    today: { label: 'Đã nhận hôm nay', color: '#0891b2', outline: '2px dashed #0891b2' },
    recent: { label: 'Tương tác hôm nay', color: '#64748b', outline: '2px dashed #64748b' },
    noid:  { label: 'Không ID', color: '#6b7280', outline: '2px dashed #6b7280' },
  };
  const openScans = new Set();   // dòng SCAN đang xổ ra (giữ nguyên khi log vẽ lại)
  const ICON = { ok: '<span style="color:#16a34a">✔</span>', fail: '<span style="color:#dc2626">✖</span>', pending: '<span style="color:#999">…</span>', verify: '<span style="color:#d97706">⏳</span>', notpl: '<span style="color:#ea580c">⚠</span>', info: '<span style="color:#1677ff">■</span>' };
  // --- Thống kê theo mã ---
  let statsOpenCode = null;               // mã đang mở danh sách khách
  function codeStats() {
    const m = new Map();
    const get = (c) => { if (!m.has(c)) m.set(c, { code: c, ok: 0, fail: 0, block: 0, first: 0, last: 0 }); return m.get(c); };
    sentBy.forEach((set, c) => (get(c).ok = set.size));
    const failN = new Map();                                // khách có lần gửi gần nhất theo mã là lỗi
    report.forEach((e) => {
      if (!e.code || e.status === 'info' || e.status === 'notpl') return;
      const st = get(e.code);
      if (!st.first || e.t < st.first) st.first = e.t;
      if (e.t > st.last) st.last = e.t;
      failN.set(e.code + '|' + entryKey(e), e.status === 'fail');
    });
    failN.forEach((isFail, k) => {
      if (!isFail) return;
      const [c, n] = [k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1)];
      if (isBlocked(n)) get(c).block++; else get(c).fail++;
    });
    return [...m.values()].sort((a, b) => (b.last || 0) - (a.last || 0) || b.ok - a.ok);
  }
  const dmy = (t) => (t ? new Date(t).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' }) : '—');
  function renderStats() {
    const box = panel.querySelector('#pkStats');
    if (box.style.display === 'none') return;
    const rows = codeStats();
    const cur = new Set(getCodes());
    const td = 'style="padding:2px 4px;border-bottom:1px solid #eee"';
    let html = `<table style="border-collapse:collapse;width:100%;font-size:11px">
      <tr style="background:#f3f4f6"><th ${td}>Mã</th><th ${td} title="Số khách đã nhận thành công">✔ Đã nhận</th>
      <th ${td} title="Lỗi tạm thời (chưa nhận)">✖ Lỗi</th><th ${td} title="Lỗi đã bị chặn vĩnh viễn">🚫</th>
      <th ${td}>Ngày gửi</th><th ${td}></th></tr>`;
    rows.forEach((r) => {
      html += `<tr style="${cur.has(r.code) ? 'background:#eff6ff;font-weight:bold' : ''}">
        <td ${td}>${esc(r.code)}</td><td ${td} style="color:#16a34a;text-align:right">${r.ok}</td>
        <td ${td} style="color:#dc2626;text-align:right">${r.fail}</td><td ${td} style="text-align:right">${r.block}</td>
        <td ${td}>${dmy(r.first)}${r.last && dmy(r.last) !== dmy(r.first) ? '→' + dmy(r.last) : ''}</td>
        <td ${td}><a href="#" data-view="${esc(r.code)}">${statsOpenCode === r.code ? 'Ẩn' : 'Xem'}</a></td></tr>`;
      if (statsOpenCode === r.code) {
        const keys = [...(sentBy.get(r.code) || [])];
        html += `<tr><td colspan="6" style="padding:4px">
          <textarea readonly rows="5" wrap="off" style="width:100%;font-size:11px">${esc(keys.map((k) => `${displayName(k)} – ${shortId(k)}`).join('\n'))}</textarea>
          <button data-copy="${esc(r.code)}">Copy DS (${keys.length})</button>
          <button data-reset="${esc(r.code)}" style="color:#dc2626">Reset mã ${esc(r.code)}</button></td></tr>`;
      }
    });
    if (!rows.length) html += `<tr><td colspan="6" style="padding:4px;color:#999">Chưa có dữ liệu</td></tr>`;
    const total = new Set(); sentBy.forEach((st) => st.forEach((n) => total.add(n)));
    html += `</table><div style="margin-top:4px;color:#555">Tổng: ${total.size} khách đã nhận ít nhất 1 mã · ${blockMap.size} khách bị chặn vĩnh viễn</div>`;
    box.innerHTML = html;
    fitLog();
  }
  panel.querySelector('#pkStatsBtn').onclick = () => {
    const b = panel.querySelector('#pkStats');
    b.style.display = b.style.display === 'none' ? '' : 'none';
    renderStats(); fitLog();
  };
  panel.querySelector('#pkStats').addEventListener('click', async (ev) => {
    const a = ev.target;
    if (a.dataset.view) { ev.preventDefault(); statsOpenCode = statsOpenCode === a.dataset.view ? null : a.dataset.view; renderStats(); }
    if (a.dataset.copy) {
      const txt = ['Tên khách\tID khách\tPage'].concat([...(sentBy.get(a.dataset.copy) || [])]
        .map((k) => [displayName(k), isNameKey(k) ? '' : k, isNameKey(k) ? '' : k.split('_')[0]].join('\t'))).join('\n');
      try { await navigator.clipboard.writeText(txt); } catch (e) { const ta = a.parentElement.querySelector('textarea'); ta.select(); document.execCommand('copy'); }
      setStatus(`Đã copy danh sách khách nhận ${a.dataset.copy}`);
    }
    if (a.dataset.reset) {
      if (!confirm(`Xóa lịch sử đã nhận ${a.dataset.reset}? Khách sẽ có thể nhận lại mã này.`)) return;
      sentBy.delete(a.dataset.reset); saveSent(); updateUI(); renderStats();
    }
  });

  function renderLog() {
    renderStats();
    const f = panel.querySelector('#pkFilter').value;
    const c = { ok: 0, fail: 0, pending: 0, verify: 0, notpl: 0 };
    report.forEach((e) => { if (e.status in c) c[e.status]++; });
    panel.querySelector('#pkFailN').textContent = `(${failedKeys().size} khách)`;
    panel.querySelector('#pkCount').innerHTML =
      `<span style="color:#16a34a">✔ ${c.ok}</span> · <span style="color:#dc2626">✖ ${c.fail}</span> · <span style="color:#d97706">⏳ ${c.verify}</span>` + (c.notpl ? ` · <span style="color:#ea580c" title="Chưa gửi do page không có mẫu">⚠ ${c.notpl}</span>` : '') + ` · … ${c.pending}`;
    { const all = pendingVerify(), here = all.filter(onThisPage).length;
      panel.querySelector('#pkVerifyN').textContent = here === all.length ? all.length : `${here} page này / ${all.length}`; }
    try { refreshDaily(); } catch (e) {}
    renderVerifyList();
    const rows = report.filter((e) => f === 'all' || e.status === f || (f === 'vres' && (e.vres || e.name === '— XÁC MINH —'))).slice(-300).reverse();
    panel.querySelector('#pkLog').innerHTML = rows.map((e) => {
      if (e.detail) {   // dòng SCAN: bấm để xổ danh sách khách
        const items = e.detail.map((d) =>
          `<div style="padding-left:14px" title="${esc(d.id ? 'ID: ' + d.id : 'Không đọc được ID')}">` +
          `<span style="color:${SCAN_ST[d.st].color}">● ${SCAN_ST[d.st].label}</span> ${esc(d.name)} ` +
          `<span style="color:#999">${esc(d.id || '(không ID)')}</span></div>`).join('');
        return `<details data-t="${e.t}" ${openScans.has(String(e.t)) ? 'open' : ''}><summary style="cursor:pointer">${ICON.info} ${hhmm(e.t)} <b>— SCAN —</b> ${esc(e.code)}` +
          `<br><span style="color:#1677ff;padding-left:14px">${esc(e.err)}</span></summary>${items}</details>`;
      }
      const errColor = e.vres === 'ok' ? '#16a34a' : e.vres === 'fail' ? '#dc2626' : e.vres === 'unk' ? '#d97706'
        : e.status === 'info' ? '#1677ff' : e.status === 'verify' ? '#d97706' : e.status === 'notpl' ? '#ea580c' : '#dc2626';
      return `<div title="${esc((e.key ? 'ID: ' + e.key + '\n' : '') + (e.err || '') + (e.vnote ? '\n' + e.vnote : ''))}">${e.vres ? '🔎' : ICON[e.status]} ${hhmm(e.t)} <b>${esc((e.key && names[e.key]) || e.name || '?')}</b> ${esc(e.code)}` +
        (e.err ? `<br><span style="color:${errColor};padding-left:14px">${esc(e.err)}</span>` : '') +
        (e.vnote ? `<br><span style="color:#16a34a;padding-left:14px">${esc(e.vnote)}</span>` : '') + `</div>`;
    }).join('') || '<i style="color:#999">Chưa có log</i>';
  }
  panel.querySelector('#pkFilter').onchange = renderLog;
  // --- DS chờ xác minh (lấy từ log: dòng gần nhất của mỗi khách đang ở trạng thái ⏳) ---
  function renderVerifyList() {
    const box = panel.querySelector('#pkVerifyBox');
    if (box.style.display === 'none') return;
    const list = pendingVerify().sort((a, b) => b.t - a.t);
    const nameOfE = (e) => (e.key && names[e.key]) || e.name || '?';
    panel.querySelector('#pkVerifyList').innerHTML = list.length ? list.map((e) =>
      `<div title="${esc(e.apiErr || e.err || '')}">⏳ ${hhmm(e.t)} <b>${esc(nameOfE(e))}</b> ${esc(e.code || '')}` +
      `<br><span style="color:#999;padding-left:14px">${esc(isNameKey(entryKey(e)) ? '(chưa có ID)' : entryKey(e))}</span>` +
      `<br><span style="color:#d97706;padding-left:14px">${esc(e.apiErr || e.err || '')}</span></div>`).join('')
      : '<i style="color:#999">Không có khách nào chờ xác minh</i>';
    fitLog();
  }
  panel.querySelector('#pkVerifyView').onclick = () => {
    const b = panel.querySelector('#pkVerifyBox');
    b.style.display = b.style.display === 'none' ? '' : 'none';
    renderVerifyList(); fitLog();
  };
  panel.querySelector('#pkVerifyCopy').onclick = async () => {
    const list = pendingVerify();
    const txt = ['Thời gian\tTên khách\tID khách\tMã\tLý do'].concat(list.map((e) => [
      new Date(e.t).toLocaleString('vi-VN'), (e.key && names[e.key]) || e.name || '',
      isNameKey(entryKey(e)) ? '' : entryKey(e), e.code || '', e.apiErr || e.err || ''].join('\t'))).join('\n');
    try { await navigator.clipboard.writeText(txt); } catch (err) {}
    setStatus(`Đã copy ${list.length} khách chờ xác minh`);
  };
  panel.querySelector('#pkLog').addEventListener('toggle', (ev) => {
    const d = ev.target; if (!d.dataset || !d.dataset.t) return;
    if (d.open) openScans.add(d.dataset.t); else openScans.delete(d.dataset.t);
  }, true);
  // Chuyển đổi từ bản cũ: khách lỗi trước đây vẫn nằm trong "đã gửi" -> tách ra
  if (!localStorage.getItem('pk_bulk_migrated_v16')) {
    // Dựng lại "đã nhận" theo mã từ log
    report.forEach((e) => { if (e.status === 'ok' && e.code) markSent(entryKey(e), e.code); });
    // Khách đã gửi từ trước khi có log (không rõ mã) -> tính là đã nhận các mã đang nhập
    const logged = new Set(report.map((e) => e.name));
    legacySent.filter((n) => !logged.has(n)).forEach((n) => getCodes().forEach((c) => markSent(nameKey(n), c)));
    // Lỗi #551 cũ -> chặn vĩnh viễn
    report.forEach((e) => { if (e.status === 'fail' && PERMA_RE.test(e.err || '')) addBlock(entryKey(e), '#551 cũ', e.name); });
    localStorage.removeItem(LS_KEY);
    localStorage.setItem('pk_bulk_migrated_v16', '1');
    log('Đã chuyển dữ liệu sang chế độ chống trùng theo mã');
  }
  // --- Bỏ qua thủ công ---
  const skipN = panel.querySelector('#pkSkipN'), skipTa = panel.querySelector('#pkSkipTa');
  // Mỗi dòng: "Tên – ID (lý do)"
  const blockLine = (k, v) => `${displayName(k)} – ${shortId(k)}${v && v.why ? ` (${v.why})` : ''}`;
  const refreshSkip = () => {
    skipN.textContent = blockMap.size;
    const oldN = panel.querySelector('#pkOldN');
    if (oldN) oldN.textContent = [...blockMap.values()].filter((v) => /^cũ$/.test((v && v.why) || '')).length;
    if (document.activeElement !== skipTa) skipTa.value = [...blockMap].map(([k, v]) => blockLine(k, v)).join('\n');
  };
  refreshSkip();
  const shortTag = (k) => (isNameKey(k) ? '' : ` (${k.split('_')[1].slice(0, 7)}…)`);
  panel.querySelector('#pkSkipCur').onclick = () => {
    const cur = currentOpen();
    if (!cur) { setStatus('Chưa nhận ra hội thoại đang mở – hãy mở 1 khách trong danh sách trước'); return; }
    if (isBlocked(cur.key)) { blockMap.delete(cur.key); saveBlock(); setStatus(`Đã bỏ chặn: ${cur.name}${shortTag(cur.key)}`); }
    else { addBlock(cur.key, 'tự chặn', cur.name); setStatus(`🚫 Chặn vĩnh viễn: ${cur.name}${shortTag(cur.key)}`); }
    refreshSkip();
  };
  panel.querySelector('#pkSkipEdit').onclick = () => {
    const b = panel.querySelector('#pkSkipBox');
    b.style.display = b.style.display === 'none' ? '' : 'none';
    fitLog();
  };
  // Đọc lại textarea: mỗi dòng tìm ID (pageId_psid hoặc psid) -> chặn theo ID; không có ID -> chặn theo tên
  function parseBlockLine(line) {
    let s2 = line.trim();
    if (!s2) return null;
    let why = '';
    const mWhy = s2.match(/\(([^()]*)\)\s*$/);
    if (mWhy && !/chưa có ID/.test(mWhy[1])) { why = mWhy[1].trim(); s2 = s2.slice(0, mWhy.index).trim(); }
    s2 = s2.replace(/\(chưa có ID\)/, '').trim();
    const full = s2.match(/\d{6,}_\d{6,}/);
    const pageId = (location.pathname.match(/\d{6,}/) || [])[0];
    let key = null, name = s2.replace(/\s*[–-]\s*$/, '').trim();
    if (full) { key = full[0]; name = s2.replace(full[0], '').replace(/\s*[–-]\s*$/, '').replace(/^\s*[–-]\s*/, '').trim(); }
    else {
      const ps = s2.match(/(^|\s)(\d{10,})(\s|$)/);
      if (ps && pageId) { key = pageId + '_' + ps[2]; name = s2.replace(ps[2], '').replace(/\s*[–-]\s*$/, '').replace(/^\s*[–-]\s*/, '').trim(); }
    }
    if (!key) key = nameKey(name);
    return { key, name, why: why || 'tự chặn' };
  }
  panel.querySelector('#pkSkipSave').onclick = () => {
    const old = blockMap;
    blockMap = new Map();
    skipTa.value.split('\n').map(parseBlockLine).filter(Boolean).forEach(({ key, name, why }) => {
      if (name && !isNameKey(key)) names[key] = name;
      blockMap.set(key, old.get(key) ? { ...old.get(key), why } : { why, t: Date.now() });
    });
    saveNames(); saveBlock(); skipTa.blur(); refreshSkip();
    setStatus(`Đã lưu DS chặn: ${blockMap.size} khách`);
  };

  const autoBox = panel.querySelector('#pkAutoBlock');
  autoBox.checked = autoBlock();
  autoBox.onchange = () => localStorage.setItem('pk_bulk_autoblock', autoBox.checked ? '1' : '0');

  const dailyBox = panel.querySelector('#pkDaily');
  const refreshDaily = () => {
    dailyBox.checked = oneDaily();
    const n = Object.keys(lastSent).filter(sentToday).length;
    panel.querySelector('#pkDailyN').textContent = dailyBox.checked ? `(hôm nay đã gửi ${n} khách)` : '⚠ ĐANG TẮT trong hôm nay';
  };
  dailyBox.onchange = () => {
    if (!dailyBox.checked) {
      if (!confirm('Tắt giới hạn 1 tin/ngày?\n\nKhách đã nhận tin hôm nay sẽ có thể nhận thêm tin (mã khác).\nChỉ tắt trong hôm nay – sang ngày mới tự bật lại.')) { dailyBox.checked = true; return; }
      localStorage.setItem('pk_bulk_daily_off', todayStr());
    } else localStorage.removeItem('pk_bulk_daily_off');
    refreshDaily(); log('Giới hạn 1 tin/ngày:', oneDaily() ? 'BẬT' : 'TẮT (hôm nay)');
  };
  refreshDaily();
  setInterval(refreshDaily, 60000);   // sang ngày mới tự bật lại

  const t10Box = panel.querySelector('#pkTrust10');
  t10Box.checked = trust10();
  t10Box.onchange = () => { localStorage.setItem('pk_bulk_trust10', t10Box.checked ? '1' : '0'); log('#10 coi như gửi được:', t10Box.checked); };
  const recentBox = panel.querySelector('#pkSkipRecent');
  recentBox.checked = skipRecent();
  recentBox.onchange = () => { localStorage.setItem('pk_bulk_skiprecent', recentBox.checked ? '1' : '0'); log('Bỏ qua khách tương tác hôm nay:', recentBox.checked); };

  const skipBox = panel.querySelector('#pkSkipFail');
  skipBox.checked = skipFailed();
  skipBox.onchange = () => {
    localStorage.setItem('pk_bulk_skipfail', skipBox.checked ? '1' : '0');
    log(skipBox.checked ? 'Bỏ qua khách lỗi' : 'Cho phép gửi lại khách lỗi');
  };
  panel.querySelector('#pkCopy').onclick = async () => {
    const f = panel.querySelector('#pkFilter').value;
    const rows = report.filter((e) => f === 'all' || e.status === f || (f === 'vres' && (e.vres || e.name === '— XÁC MINH —')));
    const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const csv = ['Thời gian\tTên khách\tID khách\tPage\tMã\tTrạng thái\tLỗi']
      .concat(rows.map((e) => [new Date(e.t).toLocaleString('vi-VN'), (e.key && names[e.key]) || e.name || '?',
        e.key && !isNameKey(e.key) ? e.key : '', e.key && !isNameKey(e.key) ? e.key.split('_')[0] : '', e.code,
        e.status === 'ok' ? 'Thành công' : e.status === 'fail' ? 'Lỗi' : e.status === 'info' ? (e.vres ? 'Xác minh' : 'Thông tin') : e.status === 'verify' ? 'Chờ xác minh' : e.status === 'notpl' ? 'Thiếu mẫu' : 'Chờ', e.err].map(q).join('\t')))
      .join('\n');
    try { await navigator.clipboard.writeText(csv); }
    catch (err) { const ta = document.createElement('textarea'); ta.value = csv; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
    setStatus(`Đã copy ${rows.length} dòng – dán vào Google Sheets`);
  };
  panel.querySelector('#pkClearLog').onclick = () => {
    if (!confirm('Xóa toàn bộ log gửi tin?')) return;
    report = []; localStorage.removeItem(LS_REPORT); renderLog();
  };
  renderLog();

  panel.querySelector('#pkOldToVerify').onclick = () => {
    const olds = [...blockMap].filter(([, v]) => /^cũ$/.test((v && v.why) || ''));
    if (!olds.length) { setStatus('Không có khách nào bị chặn với lý do (cũ)'); return; }
    if (!confirm(`Bỏ chặn ${olds.length} khách lý do (cũ) và đưa sang ⏳ chờ xác minh?\n\n` +
      `• Tin cuối đỏ (lỗi thật) → chặn lại\n• Tin cuối bình thường → bỏ chặn hẳn\n\n` +
      `Lưu ý: khách SPAM bạn tự chặn ở bản cũ cũng mang lý do (cũ).\nHãy đổi lý do của họ thành (tự chặn) rồi bấm Lưu trước khi làm bước này.`)) return;
    const t = Date.now();
    olds.forEach(([k]) => {
      blockMap.delete(k);
      report.push({ t, key: isNameKey(k) ? '' : k, name: displayName(k), code: '', status: 'verify',
        apiErr: 'Chặn cũ (#551)', err: 'Chặn cũ → chờ xác minh' });
    });
    saveBlock(); saveReport(); refreshSkip();
    setStatus(`↩ Đã đưa ${olds.length} khách chặn cũ sang ⏳ — bấm "⏳ Xác minh" để kiểm tra`);
  };
  panel.querySelector('#pkVerify').onclick = async () => {
    if (running) return;
    if (!pendingVerify().filter(onThisPage).length) { setStatus('Không có khách nào của page này chờ xác minh (khách ⏳ page khác: mở đúng page hoặc chế độ gộp trang để xác minh)'); return; }
    const useSearch = confirm('Xác minh bằng ô Tìm kiếm?\n\nOK = tìm được mọi khách, NHƯNG Pancake sẽ BỎ bộ lọc đang đặt (phải lọc lại trước khi gửi tiếp).\nCancel = giữ nguyên bộ lọc, chỉ xác minh khách có trong danh sách đang lọc.');
    running = true; stopMsg = null; updateUI();
    const v = await verifyPass(useSearch);
    running = false;
    stopMsg = { text: '⏳ Xác minh xong' + verifyText(v), color: '#d97706' };
    updateUI(); renderLog();
  };
  panel.querySelector('#pkCheckCur').onclick = async () => {
    setStatus('🔎 Đang kiểm tra tin cuối...');
    const res = await checkLastBubble();
    setStatus(res.r === 'fail' ? `🔎 Tin cuối: ❌ LỖI (${res.why || 'nền đỏ'})` : res.r === 'ok' ? '🔎 Tin cuối: ✅ bình thường' : '🔎 Không kiểm tra được: ' + res.why);
  };
  // 🧪 Chẩn đoán: làm đúng các bước chọn mẫu trên hội thoại đang mở, KHÔNG gửi, ghi kết quả + copy
  panel.querySelector('#pkDiag').onclick = async () => {
    if (running) return;
    const code = getCodes()[0];
    if (!code) { setStatus('Chọn 1 mã trước khi thử'); return; }
    CFG.shortcut = code;
    const vis = (e) => !!(e && e.offsetParent);
    const R = { v: '2.9.17', url: location.href, ua: navigator.userAgent.slice(0, 90), code, steps: {} };
    setStatus('🧪 Đang thử mẫu ' + code + ' (không gửi)...');
    R.steps.composers = [...document.querySelectorAll(SEL.replyBox)].map((b) => ({ visible: vis(b), ph: (b.placeholder || '').slice(0, 40) }));
    R.steps.textareas = [...document.querySelectorAll('textarea')].map((t) => ({ id: t.id, name: t.name, visible: vis(t) }));
    R.steps.contenteditable = document.querySelectorAll('[contenteditable="true"]').length;
    const box = replyBox();
    if (!box) R.steps.error = 'Không thấy ô nhập – hãy mở 1 hội thoại';
    else {
      setReactValue(box, ''); await sleep(100);
      const base = attachCount(box);
      setReactValue(box, code);
      const tPop = Date.now();
      const li0 = await waitFor(findSuggestion, 5000);          // chờ popup giống lúc gửi thật
      R.steps.popupWaitMs = Date.now() - tPop;
      const lists = [...document.querySelectorAll(SEL.suggestList)];
      R.steps.popup = { count: lists.length, visible: lists.map(vis) };
      const list = lists.find(vis) || lists[0];
      R.steps.codesInPopup = list ? [...list.querySelectorAll(SEL.suggestItem)].map((li) => li.querySelector(SEL.shortcutTag)?.textContent.trim()).slice(0, 15) : [];
      const li = li0 || findSuggestion();
      R.steps.foundCode = !!li;
      if (li) {
        fireClick(li.querySelector('.suggestion-row') || li); await sleep(2500);
        R.steps.afterClick = { value: box.value.slice(0, 80), len: box.value.length, imgs: attachCount(box), baseImgs: base, popupStillVisible: vis(list),
          imgsReplyBox: (document.querySelector('#reply_box') || document).querySelectorAll('img').length,
          imgsContainer: (box.closest('.reply-box-container') || document).querySelectorAll('img').length,
          imgsMsgCol: (document.querySelector('#message-col-list') || document).querySelectorAll('img').length,
          replyBoxText: ((document.querySelector('#reply_box') || {}).innerText || '').replace(/\s+/g, ' ').slice(0, 120) };
        if (box.value.trim() === code) {
          box.focus(); pressEnter(box); await sleep(2500);
          R.steps.afterEnter = { value: box.value.slice(0, 80), len: box.value.length, imgs: attachCount(box) };
        }
        R.steps.filledTextareas = [...document.querySelectorAll('textarea')].filter((t) => t.value.trim())
          .map((t) => ({ id: t.id, visible: vis(t), val: t.value.slice(0, 50) }));
      }
    }
    const txt = JSON.stringify(R, null, 1);
    log('🧪 Chẩn đoán:', R);
    report.push({ t: Date.now(), key: '', name: '— THỬ MẪU —', code, status: 'info', err: txt.replace(/\s+/g, ' ').slice(0, 3000) });
    saveReport();
    try { await navigator.clipboard.writeText(txt); } catch (e) { const ta = document.createElement('textarea'); ta.value = txt; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
    setStatus('🧪 Xong – đã copy kết quả, dán gửi Claude. Ô nhập có thể còn nội dung mẫu: xoá đi, KHÔNG gửi.');
  };
  panel.querySelector('#pkOne').onclick = () => run(1);
  panel.querySelector('#pkStart').onclick = () => run(CFG.maxPerRun);
  panel.querySelector('#pkStop').onclick = () => (running = false);
  // --- Scan: phân loại từng khách đang hiện, hiện tóm tắt trên panel + 1 dòng log xổ ra được ---
  panel.querySelector('#pkScan').onclick = () => {
    const items = getConvItems(), fails = failedKeys(), codes = getCodes().join(', ');
    const detail = [], cnt = { ok: 0, got: 0, block: 0, fail: 0, wait: 0, today: 0, recent: 0, noid: 0 };
    const waiting = verifyKeySet();
    items.forEach((it) => {
      const { key, name, cid } = infoOf(it);
      let st = 'ok';
      if (isBlocked(key)) st = 'block';
      else if (waiting.has(key) || waiting.has(nameKey(name))) st = 'wait';
      else if (oneDaily() && sentToday(key)) st = 'today';
      else if (skipRecent() && isRecentRow(it)) st = 'recent';
      else if (!codesLeftFor(key).length) st = 'got';
      else if (skipFailed() && isFailed(fails, key, name)) st = 'fail';
      if (!cid && st === 'ok') cnt.noid++;
      cnt[st]++;
      it.style.outline = SCAN_ST[st].outline;
      detail.push({ key, name, st, id: cid || '' });
    });
    const summary = `${items.length} dòng đang hiện · ${cnt.ok} hợp lệ · ${cnt.recent} tương tác hôm nay · ${cnt.today} đã nhận tin hôm nay · ${cnt.got} đã nhận ${codes} · ${cnt.block} bị chặn · ${cnt.wait} chờ xác minh · ${cnt.fail} lỗi bỏ qua` +
      (cnt.noid ? ` · ⚠ ${cnt.noid} khách không đọc được ID` : '');
    stopMsg = { text: '🔍 Scan: ' + summary, color: '#1677ff' };
    updateUI();
    report.filter((x) => x.detail).slice(0, -4).forEach((x) => delete x.detail);   // chỉ giữ chi tiết 5 lần scan gần nhất
    const tScan = Date.now();
    openScans.clear(); openScans.add(String(tScan));                     // tự xổ lần scan mới nhất
    report.push({ t: tScan, key: '', name: '— SCAN —', code: codes, status: 'info', err: summary, detail: detail.slice(0, 300) });
    saveReport();
    log('Scan:', summary, detail);
  };
  panel.querySelector('#pkReset').onclick = () => {
    const codes = getCodes();
    if (!confirm(`Cho phép gửi lại ${codes.join(', ')} cho tất cả khách đã nhận?\n(DS chặn vĩnh viễn giữ nguyên)`)) return;
    codes.forEach((c) => sentBy.delete(c)); saveSent(); updateUI(); renderStats();
  };
  renderLib();
  syncCodes(false).then(() => {
    if (localStorage.getItem('pk_bulk_lib_v28_pending') && sheetCache) {   // dọn mã riêng trùng Sheet (1 lần)
      const inSheet = new Set(sheetCache.rows.map((r) => r.code));
      localLib = localLib.filter((x) => !inSheet.has(x.code)); saveLib();
      localStorage.removeItem('pk_bulk_lib_v28_pending'); renderLib();
    }
  });
  setInterval(() => { if (!running) syncCodes(false); }, (CFG.codeSyncMinutes || 10) * 60000);
  updateUI();
})();
