/* 交接網頁共用勾選
   1. 每個項目用固定代號各存一筆：tick:<清單代號>:<項目代號> = "1"（已勾）或 "0"（取消）。
      不再把整份清單存成一個 JSON，兩個畫面交錯勾選也不會互相蓋掉。
   2. 監聽 storage 事件，同一台裝置的其他分頁勾選時即時同步。
   3. 寫入失敗（無痕模式、空間滿、瀏覽器拒絕）時在頁面上明示，並提供「複製目前勾選」。
   4. 舊格式（整份 JSON 或舊的逐項鍵）裡已勾的項目，載入時自動補進新格式；只補沒有紀錄的，不蓋掉已取消的。
   5. 匯出、匯入勾選（貼上文字）讓手機與筆電之間手動搬。
   6. 可選：從舊清單一次性帶入勾選（先預覽再確認）。
   使用：TickList.init({ list:'代號', name:'頁名', items:[{el,input,id,title}], ... }) */
(function (global) {
  'use strict';
  var PREFIX = 'tick:';

  function safeGet(store, k) { try { return store.getItem(k); } catch (e) { return null; } }

  function css() {
    if (document.getElementById('tick-css')) return;
    var s = document.createElement('style');
    s.id = 'tick-css';
    s.textContent =
      '.tick-box{background:#fff;border:1px solid #e6dfd0;border-radius:10px;padding:8px 12px;margin:10px 0;font-size:.92rem}' +
      '.tick-box p{margin:2px 0}.tick-box .tick-dev{color:#6b6458}' +
      '.tick-box button{font:inherit;font-size:.9rem;padding:5px 11px;margin:6px 6px 0 0;border-radius:8px;border:1px solid #cfc6b3;background:#fbf8f1;color:#222;cursor:pointer}' +
      '.tick-box textarea{display:block;width:100%;min-height:6.5em;margin-top:6px;font:13px/1.45 ui-monospace,Menlo,Consolas,monospace;border:1px solid #cfc6b3;border-radius:8px;padding:6px;box-sizing:border-box}' +
      '.tick-box .tick-pre{margin-top:6px;padding:6px 9px;background:#f4f8f7;border-left:3px solid #1f8a8a;border-radius:4px}' +
      '.tick-box .tick-pre ol{margin:4px 0;padding-left:1.4em;max-height:14em;overflow:auto}' +
      '.tick-warn{background:#fde8e6;color:#7a1610;border:2px solid #b3261e;border-radius:10px;padding:8px 12px;margin:8px 0;font-size:.95rem}' +
      '.tick-warn button{font:inherit;font-size:.9rem;padding:4px 10px;margin:6px 6px 0 0;border-radius:8px;border:1px solid #b3261e;background:#fff;color:#7a1610;cursor:pointer}' +
      '.tick-bar{position:fixed;left:0;right:0;bottom:0;z-index:30;background:#b3261e;color:#fff;padding:6px 12px;font-size:.9rem;display:flex;gap:8px;align-items:center;justify-content:center;flex-wrap:wrap}' +
      '.tick-bar button{font:inherit;font-size:.88rem;padding:3px 10px;border-radius:8px;border:1px solid #fff;background:#fff;color:#7a1610;cursor:pointer}' +
      '.tick-unsaved{outline:2px dashed #b3261e;outline-offset:2px}' +
      '.tick-title-click{cursor:pointer}';
    document.head.appendChild(s);
  }

  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    return e;
  }

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function stamp(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  /* 解析匯出文字：每行「[清單代號] 代號 代號 ...」。回傳 {清單代號:[代號...]} */
  function parseExport(text) {
    var out = {};
    String(text || '').split(/\r?\n/).forEach(function (line) {
      var m = line.match(/^\s*\[([A-Za-z0-9_\-]+)\]\s*(.*)$/);
      if (!m) return;
      var ids = m[2].split(/\s+/).filter(Boolean);
      out[m[1]] = (out[m[1]] || []).concat(ids);
    });
    return out;
  }

  function init(opt) {
    var store = opt.storage || (function () { try { return global.localStorage; } catch (e) { return null; } })();
    var list = opt.list;
    var items = opt.items || [];
    var byId = {};
    var unsaved = {};
    var failed = false;
    var warnBox = null, warnBar = null;
    var doc = opt.document || global.document;

    items.forEach(function (it) { byId[it.id] = it; });
    function key(id) { return PREFIX + list + ':' + id; }

    function write(id, on) {
      var v = on ? '1' : '0';
      var ok = false;
      if (store) {
        try { store.setItem(key(id), v); ok = store.getItem(key(id)) === v; } catch (e) { ok = false; }
      }
      if (ok) { delete unsaved[id]; } else { unsaved[id] = 1; failed = true; }
      return ok;
    }
    function read(id) { return store ? safeGet(store, key(id)) : null; }

    /* 舊格式轉入：只補新格式裡沒有紀錄的項目 */
    var migrated = 0;
    (opt.legacy || []).forEach(function (lg) {
      if (!store) return;
      if (lg.json) {
        var raw = safeGet(store, lg.json), obj = null;
        try { obj = JSON.parse(raw || 'null'); } catch (e) { obj = null; }
        if (!obj || typeof obj !== 'object') return;
        Object.keys(obj).forEach(function (oid) {
          if (!obj[oid]) return;
          var id = lg.map ? lg.map(oid) : oid;
          if (id == null || !byId[id]) return;
          if (read(id) === null) { write(id, true); migrated++; }
        });
      } else if (lg.itemKey) {
        items.forEach(function (it) {
          if (safeGet(store, lg.itemKey(it.id)) === '1' && read(it.id) === null) { write(it.id, true); migrated++; }
        });
      }
    });

    function paint(it) {
      var on = it.input.checked;
      if (it.el && it.el.classList) {
        it.el.classList.toggle(opt.doneClass || 'done', on);
        it.el.classList.toggle('tick-unsaved', !!unsaved[it.id]);
      }
    }
    function refresh() {
      items.forEach(paint);
      if (opt.onUpdate) opt.onUpdate(api);
      if (failed) showWarn();
    }

    /* 無障礙：勾選框名稱用項目標題；點標題也能勾 */
    items.forEach(function (it) {
      var inp = it.input;
      if (it.titleEl && doc && doc.getElementById) {
        if (!it.titleEl.id) it.titleEl.id = 'tk-' + list + '-' + String(it.id).replace(/[^A-Za-z0-9_\-]/g, '_');
        inp.setAttribute('aria-labelledby', it.titleEl.id);
        inp.removeAttribute('aria-label');
        var inLabel = inp.closest && inp.closest('label');
        if (!inLabel) {
          it.titleEl.classList.add('tick-title-click');
          it.titleEl.addEventListener('click', function (ev) {
            if (ev.target.closest && ev.target.closest('a,button,input,summary')) return;
            inp.checked = !inp.checked;
            inp.dispatchEvent(new Event('change', { bubbles: true }));
          });
        }
      }
      var v = read(it.id);
      inp.checked = v === '1';
      inp.addEventListener('change', function () { write(it.id, inp.checked); refresh(); });
    });

    /* 同一台裝置的其他分頁 */
    if (global.addEventListener && !opt.noStorageEvent) {
      global.addEventListener('storage', function (e) { onStorage(e); });
    }
    function onStorage(e) {
      if (e.storageArea && store && e.storageArea !== store) return;
      if (e.key === null) { items.forEach(function (it) { it.input.checked = read(it.id) === '1'; }); refresh(); return; }
      var p = PREFIX + list + ':';
      if (String(e.key).indexOf(p) !== 0) return;
      var it = byId[e.key.slice(p.length)];
      if (!it) return;
      it.input.checked = e.newValue === '1';
      delete unsaved[it.id];
      refresh();
    }

    /* 舊清單（例如 12/7 舊表）裡勾過、本頁也有的項目代號 */
    function oldIds() {
      var io = opt.importOld, ids = [];
      if (!io || !store) return ids;
      (io.keys || []).forEach(function (k) {
        var obj = null;
        try { obj = JSON.parse(safeGet(store, k) || 'null'); } catch (e) { obj = null; }
        if (!obj || typeof obj !== 'object') return;
        Object.keys(obj).forEach(function (ok) { if (obj[ok] && io.map[ok]) ids.push(io.map[ok]); });
      });
      return ids;
    }
    function checkedItems() { return items.filter(function (it) { return it.input.checked; }); }
    function exportText() {
      var on = checkedItems();
      var lines = ['台江土城文史交接頁・勾選匯出', '頁面：' + (opt.name || list), '時間：' + stamp(new Date()), '已勾 ' + on.length + ' 項',
        '[' + list + '] ' + on.map(function (it) { return it.id; }).join(' ')];
      on.forEach(function (it, i) { lines.push((i + 1) + '. ' + (it.title || it.id)); });
      return lines.join('\n');
    }
    /* 回傳預覽：要新增的、已經勾的、本頁找不到的 */
    function previewIds(ids) {
      var add = [], have = [], miss = [], seen = {};
      ids.forEach(function (id) {
        if (seen[id]) return; seen[id] = 1;
        var it = byId[id];
        if (!it) miss.push(id); else if (it.input.checked) have.push(it); else add.push(it);
      });
      return { add: add, have: have, miss: miss };
    }
    function applyAdd(its) {
      its.forEach(function (it) { it.input.checked = true; write(it.id, true); });
      refresh();
      return its.length;
    }
    function clearAll() { items.forEach(function (it) { if (it.input.checked || read(it.id) !== null) { it.input.checked = false; write(it.id, false); } }); refresh(); }

    function copyText(text, ta) {
      ta.value = text; ta.style.display = 'block';
      try { ta.focus(); ta.select(); } catch (e) {}
      var done = function (ok) { if (status) status.textContent = ok ? '已複製。貼到備忘錄或傳給自己，另一台裝置用「貼上匯入」。' : '無法自動複製，請長按下方文字框全選後複製。'; };
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); }); }
        else { done(doc.execCommand && doc.execCommand('copy')); }
      } catch (e) { done(false); }
    }

    function showWarn() {
      if (!doc || !doc.body) return;
      var n = Object.keys(unsaved).length;
      if (!warnBox) {
        warnBox = el('div', { 'class': 'tick-warn', role: 'alert' });
        var host = box || doc.body.firstChild;
        if (box) box.parentNode.insertBefore(warnBox, box); else doc.body.insertBefore(warnBox, host);
      }
      warnBox.innerHTML = '';
      warnBox.appendChild(el('b', null, '勾選沒有存進這台裝置。'));
      warnBox.appendChild(doc.createTextNode(' 瀏覽器拒絕保存（可能是無痕模式、儲存空間已滿或設定封鎖）。畫面上的勾選只在這個分頁有效，關掉就會消失' + (n ? '；目前有 ' + n + ' 項沒存到（虛線框起來的）' : '') + '。請先按「複製目前勾選」把結果存起來。'));
      var b = el('button', { type: 'button' }, '複製目前勾選');
      b.addEventListener('click', function () { copyText(exportText(), ta); });
      warnBox.appendChild(el('br'));
      warnBox.appendChild(b);
      /* 畫面底部常駐一條短提示，捲到哪裡都看得到 */
      if (!warnBar) { warnBar = el('div', { 'class': 'tick-bar', role: 'status' }); doc.body.appendChild(warnBar); }
      warnBar.innerHTML = '';
      warnBar.appendChild(el('span', null, '勾選沒有存進這台裝置' + (n ? '（' + n + ' 項）' : '')));
      var b2 = el('button', { type: 'button' }, '複製目前勾選');
      b2.addEventListener('click', function () { copyText(exportText(), ta); if (ta && ta.scrollIntoView) ta.scrollIntoView({ block: 'center' }); });
      warnBar.appendChild(b2);
    }

    /* 工具列 */
    var box = null, ta = null, status = null;
    if (doc && doc.createElement && opt.mount !== false) {
      css();
      box = el('div', { 'class': 'tick-box' });
      box.appendChild(el('p', { 'class': 'tick-dev' }, '勾選只存在這台裝置的這個瀏覽器，手機和筆電不會互通；要換裝置，先在這台按「複製目前勾選」，到另一台按「貼上匯入勾選」。同一台裝置開兩個分頁會自動同步。'));
      var bCopy = el('button', { type: 'button' }, '複製目前勾選');
      var bImp = el('button', { type: 'button' }, '貼上匯入勾選');
      box.appendChild(bCopy); box.appendChild(bImp);
      var bOld = null;
      if (opt.importOld) { bOld = el('button', { type: 'button' }, opt.importOld.label); box.appendChild(bOld); }
      if (opt.clearButton !== false) {
        var bClr = el('button', { type: 'button' }, '清除勾選');
        bClr.addEventListener('click', function () { if (global.confirm('清除這一頁的所有勾選？清除後無法復原。')) clearAll(); });
        box.appendChild(bClr);
      }
      status = el('p', { 'class': 'tick-dev', 'aria-live': 'polite' });
      ta = el('textarea', { 'aria-label': '勾選文字', spellcheck: 'false' }); ta.style.display = 'none';
      var pre = el('div', { 'class': 'tick-pre' }); pre.style.display = 'none';
      box.appendChild(status); box.appendChild(ta); box.appendChild(pre);

      bCopy.addEventListener('click', function () { pre.style.display = 'none'; copyText(exportText(), ta); });

      function showPreview(p, note, onOk) {
        pre.innerHTML = ''; pre.style.display = 'block';
        pre.appendChild(el('p', null, note + '會新增勾選 ' + p.add.length + ' 項；已經勾的 ' + p.have.length + ' 項不變' + (p.miss.length ? '；本頁找不到的 ' + p.miss.length + ' 個代號略過' : '') + '。只會新增勾選，不會取消本頁已勾的項目。'));
        if (p.add.length) {
          var ol = el('ol');
          p.add.forEach(function (it) { ol.appendChild(el('li', null, it.title || it.id)); });
          pre.appendChild(ol);
          var ok = el('button', { type: 'button' }, '確認帶入 ' + p.add.length + ' 項');
          var no = el('button', { type: 'button' }, '取消');
          ok.addEventListener('click', function () { var n = applyAdd(p.add); pre.innerHTML = ''; pre.appendChild(el('p', null, '已帶入 ' + n + ' 項。')); if (onOk) onOk(n); });
          no.addEventListener('click', function () { pre.style.display = 'none'; });
          pre.appendChild(ok); pre.appendChild(no);
        }
      }

      var impMode = false;
      bImp.addEventListener('click', function () {
        if (!impMode) {
          impMode = true; ta.value = ''; ta.style.display = 'block'; pre.style.display = 'none';
          status.textContent = '把另一台裝置複製的勾選文字貼進下面，再按一次「貼上匯入勾選」預覽。';
          try { ta.focus(); } catch (e) {}
          return;
        }
        var parsed = parseExport(ta.value);
        var ids = parsed[list];
        if (!ids) { status.textContent = '貼上的文字裡沒有這一頁的勾選（要有一行以 [' + list + '] 開頭）。'; return; }
        impMode = false;
        status.textContent = '';
        showPreview(previewIds(ids), '');
      });

      if (bOld) bOld.addEventListener('click', function () {
        var io = opt.importOld, ids = oldIds();
        ta.style.display = 'none'; status.textContent = '';
        if (!ids.length) { pre.innerHTML = ''; pre.style.display = 'block'; pre.appendChild(el('p', null, '這台裝置的舊表沒有勾過本頁也有的項目，不用帶入。')); return; }
        showPreview(previewIds(ids), io.note || '');
      });

      var mount = opt.mountAt || null;
      if (mount && mount.parentNode) { if (opt.mountBefore) mount.parentNode.insertBefore(box, mount); else mount.parentNode.insertBefore(box, mount.nextSibling); }
      else if (doc.body) doc.body.appendChild(box);
    }

    /* 開頁時先試寫一次，瀏覽器不讓存就馬上提示 */
    if (store) {
      try { store.setItem(PREFIX + '@probe', '1'); if (store.getItem(PREFIX + '@probe') !== '1') failed = true; store.removeItem(PREFIX + '@probe'); } catch (e) { failed = true; }
    } else failed = true;

    var api = {
      list: list, items: items, key: key, exportText: exportText, parseExport: parseExport,
      previewIds: previewIds, applyAdd: applyAdd, oldIds: oldIds, clearAll: clearAll, onStorage: onStorage,
      migrated: function () { return migrated; }, failed: function () { return failed; },
      unsaved: function () { return Object.keys(unsaved); },
      checkedCount: function () { return checkedItems().length; }
    };
    refresh();
    return api;
  }

  /* 從頁面元素收集項目的小工具 */
  function collect(nodes, o) {
    o = o || {};
    return [].slice.call(nodes).map(function (n) {
      var input = n.querySelector('input[type=checkbox]');
      var t = o.title ? n.querySelector(o.title) : null;
      var text = (t || n).textContent.replace(/\s+/g, ' ').trim();
      if (text.length > 80) text = text.slice(0, 78) + '…';
      return { el: n, input: input, id: o.id ? o.id(n) : n.getAttribute('data-id'), titleEl: t, title: text };
    }).filter(function (it) { return it.input && it.id; });
  }

  var TickList = { init: init, collect: collect, parseExport: parseExport, PREFIX: PREFIX };
  if (typeof module !== 'undefined' && module.exports) module.exports = TickList;
  global.TickList = TickList;
})(typeof window !== 'undefined' ? window : globalThis);
