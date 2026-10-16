// js/dashboard.js  運営ダッシュボード（表示＋在庫の入力）
// jsonp() と getApiUrl() は common.js のものを使う

const REFRESH_MS = 30000;   // 自動更新の間隔
const STATE_ORDER = { in:0, out:1, left:2 };
const STATE_OF_IO = { '外出':'out', '退所':'left' };   // それ以外（入所・再入所・帰所）は在所

const el = id => document.getElementById(id);
let data = null;                        // 最新のAPI結果
let view = { tab:'overview', filter:'all', query:'', sortKey:'', sortDir:1, foodItem:'water' };
const ITEM_LABEL = { water:'飲料水', snack:'軽食', meal:'食事' };
const FOOD_ORDER = ['water', 'meal', 'snack'];   // 配給タブの品目の並び（飲料水を先頭に）
let timer = null;

// 合言葉は、この画面の中（メモリ）だけで覚える。保存しないので、画面を開き直すたびに必ず聞く
let pin = '';

// ---- 画面の切り替え ----
function showLogin(msg){
  if (typeof closeStockModal === 'function') closeStockModal();
  if (typeof closePersonModal === 'function') closePersonModal();
  clearInterval(timer); timer = null;
  el('app').hidden = true;
  el('refresh').hidden = true;
  el('updated').textContent = '';
  el('login').hidden = false;
  el('login-msg').textContent = msg || '';
  el('pin').value = '';
  el('pin').focus();
}
function showApp(){
  el('login').hidden = true;
  el('app').hidden = false;
  el('refresh').hidden = false;
}
function showBanner(msg){
  el('banner').textContent = msg || '';
  el('banner').hidden = !msg;
}

// ---- データ取得 ----
async function load(){
  if (!getApiUrl()){
    showLogin('WebアプリURLが未設定です。設定画面（settings.html）で保存してください。');
    return;
  }
  try {
    const res = await jsonp({ op:'dashboard', pin });
    if (res && res.ok){
      data = res;
      showApp();
      showBanner('');
      el('updated').textContent = `最終更新 ${res.now.slice(11, 19)}`;
      render();
      if (!timer) timer = setInterval(load, REFRESH_MS);
    } else if (res && res.error === 'bad_pin'){
      pin = '';
      showLogin('合言葉が違います');
    } else if (res && res.error === 'locked'){
      showLogin('合言葉をまちがえたため、しばらくロックされています。5分ほどたってから、もう一度お試しください。');
    } else if (res && res.error === 'pin_not_set'){
      showLogin('合言葉が未設定です。Apps Scriptの「スクリプト プロパティ」に DASHBOARD_PIN を設定してください。');
    } else {
      throw new Error((res && res.error) || 'failed');
    }
  } catch(e){
    console.error('dashboard error', e);
    if (data) showBanner('更新できません。前回の表示のままです。');
    else showLogin('読み込めません。WebアプリのURLと通信を確認してください。');
  }
}

// ---- 描画 ----（状態の表示名 STATE_LABEL は common.js のものを使う）
function stateText(p){
  const b = document.createElement('span');
  b.className = `state-text state-${p.state}`;
  b.textContent = STATE_LABEL[p.state] + (p.outHours ? `（${p.outHours}時間）` : '');   // 外出中は、経過時間も
  return b;
}
// 外出が長く続いている人（時間は、Apps Script の OUT_ALERT_HOURS）
const isLongOut = p => p.outHours !== null && p.outHours >= data.outAlertHours;
function cell(text, className){
  const td = document.createElement('td');
  td.textContent = text;
  if (className) td.className = className;
  return td;
}

// 氏名欄：氏名画像（あれば）＋文字の氏名。画像が読めないときは、文字だけにする
function nameBox(name, photo){
  const box = document.createElement('span');
  box.className = 'name-box';
  if (photo){
    const img = document.createElement('img');
    img.className = 'name-img';
    img.loading = 'lazy';
    img.alt = '';
    img.src = normalizeDrive(photo);
    img.addEventListener('error', () => img.remove());
    box.appendChild(img);
  }
  const t = document.createElement('span');
  t.className = 'name-text';
  t.textContent = name;
  box.appendChild(t);
  return box;
}

function renderOverview(){
  el('count-stay').textContent = data.counts.in + data.counts.out;   // 入所者数＝在所＋外出中
  el('count-in').textContent   = data.counts.in;
  el('count-out').textContent  = data.counts.out;
  el('count-left').textContent = data.counts.left;

  const ul = el('recent');
  const scrolled = ul.scrollTop;   // 自動更新でも、見ている位置を保つ
  ul.replaceChildren();
  if (!data.recent.length){
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'まだ記録がありません';
    ul.appendChild(li);
    return;
  }
  for (const r of data.recent){
    const li = document.createElement('li');
    const ts = document.createElement('span'); ts.className = 'ts'; ts.textContent = r.ts;
    const name = nameBox(r.name, r.photo);
    const io = document.createElement('span'); io.textContent = r.io; io.className = `io state-${STATE_OF_IO[r.io] || 'in'}`;
    li.append(ts, name, io);
    ul.appendChild(li);
  }
  ul.scrollTop = scrolled;
}

function renderFilters(){
  const defs = [['all','すべて', data.people.length], ['stay','入所者', data.counts.in + data.counts.out], ['in','在所', data.counts.in], ['out','外出中', data.counts.out], ['left','退所済み', data.counts.left],
                ['nowater','水なし', data.people.filter(p => isWaiting(p, 'water')).length],
                ['nomeal','食事なし', data.people.filter(p => isWaiting(p, 'meal')).length]];
  const box = el('filters');
  box.replaceChildren();
  for (const [key, label, n] of defs){
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (view.filter === key ? ' is-active' : '');
    b.textContent = `${label} ${n}`;
    b.addEventListener('click', () => { view.filter = key; renderList(); });
    box.appendChild(b);
  }
}

// 在所・外出中で、今日まだその品目を受け取っていない人
function isWaiting(p, item){ return p.state !== 'left' && p[item] === 0; }

function sortValue(p, key){
  return key === 'state' ? STATE_ORDER[p.state] : (key === 'water' || key === 'meal') ? p[key] : String(p[key] || '');
}
function renderList(){
  renderFilters();
  const q = view.query.trim().toLowerCase();
  let rows = data.people.filter(p =>
    (view.filter === 'all' || p.state === view.filter || (view.filter === 'stay' && p.state !== 'left') || (view.filter.startsWith('no') && isWaiting(p, view.filter.slice(2)))) &&
    (!q || p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q)));
  if (view.sortKey){
    rows = rows.slice().sort((a, b) => {
      const x = sortValue(a, view.sortKey), y = sortValue(b, view.sortKey);
      return (x < y ? -1 : x > y ? 1 : 0) * view.sortDir;
    });
  }

  // 識別番号が1件もなければ、その列は出さない
  const hasId = data.people.some(p => p.id);
  document.querySelectorAll('.col-id').forEach(th => { th.hidden = !hasId; });
  document.querySelectorAll('#people th').forEach(th => {
    th.classList.toggle('is-sorted-asc',  th.dataset.key === view.sortKey && view.sortDir === 1);
    th.classList.toggle('is-sorted-desc', th.dataset.key === view.sortKey && view.sortDir === -1);
  });

  const wrap = document.querySelector('.table-wrap');
  const scrolled = wrap.scrollTop;
  const tbody = document.querySelector('#people tbody');
  tbody.replaceChildren();
  for (const p of rows){
    const tr = document.createElement('tr');
    tr.classList.add('clickable');
    tr.addEventListener('click', () => openPerson(p));
    if (isLongOut(p)) tr.classList.add('long-out');
    if (hasId) tr.appendChild(cell(p.id));
    const nm = document.createElement('td'); nm.appendChild(nameBox(p.name, p.photo)); tr.appendChild(nm);
    const st = document.createElement('td'); st.appendChild(stateText(p)); tr.appendChild(st);
    tr.appendChild(cell(`${p.water}本`));
    tr.appendChild(cell(`${p.meal}食`));
    tr.appendChild(cell(p.ts, 'ts'));
    tbody.appendChild(tr);
  }
  wrap.scrollTop = scrolled;
  el('list-count').textContent = `${rows.length}件を表示（行を押すと、今日の受け取りの内訳が見られます）`;
}

// 配給タブ：今日の配給の合計・選んだ品目の受取数ごとの人数・まだ受け取っていない人
function renderFood(){
  const f = data.food, item = view.foodItem, max = f.limits[item], label = ITEM_LABEL[item];
  el('total-water').textContent = f.totals.water;
  el('total-meal').textContent  = f.totals.meal;
  el('total-snack').textContent = f.totals.snack;

  const chips = el('food-items');
  chips.replaceChildren();
  for (const key of FOOD_ORDER){
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (key === item ? ' is-active' : '');
    b.textContent = ITEM_LABEL[key];
    b.addEventListener('click', () => { view.foodItem = key; renderFood(); });
    chips.appendChild(b);
  }

  const active = data.people.filter(p => p.state !== 'left');   // 在所＋外出中
  const waiting = active.filter(p => p[item] === 0);
  el('dist-title').textContent = `今日の${label}の受け取り（在所・外出中 ${active.length}人）`;

  const counts = Array(max + 1).fill(0);
  active.forEach(p => { counts[Math.min(p[item], max)]++; });
  const dist = el('food-dist');
  dist.replaceChildren();
  dist.style.setProperty('--n', counts.length);   // 受取数ごとのタイルは、1行に並べる
  counts.forEach((n, i) => {
    const d = document.createElement('div');
    d.className = 'tile' + (i === 0 && f.alerts[item] && n > 0 ? ' is-alert' : '');
    const l = document.createElement('span'); l.className = 'tile-label'; l.textContent = `${i}${STOCK_UNIT[item]}`;
    const num = document.createElement('span'); num.className = 'tile-num'; num.textContent = n;
    const unit = document.createElement('span'); unit.className = 'tile-unit'; unit.textContent = '人';
    d.append(l, num, unit);
    dist.appendChild(d);
  });

  const title = el('waiting-title');
  title.textContent = `まだ${label}を受け取っていない人（${waiting.length}人）`;
  const addNote = (text, cls) => {
    const note = document.createElement('span');
    note.className = 'alert-note' + (cls ? ' ' + cls : '');
    note.textContent = text;
    title.appendChild(note);
  };
  if (f.alerts[item] && waiting.length) addNote('　時刻を過ぎています。声かけをしてください');
  const it = data.stock && !data.stock.error && data.stock.items[item];
  if (it && it.stock !== null && it.entered){   // 在庫が分かるときは、残りも出す（食事は、今日の入荷があるとき）
    const short = it.stock < waiting.length * (it.perPerson || 1);
    addNote(short ? `　残り ${fmt(it.stock)}${it.unit}（足りません）` : `　残り ${fmt(it.stock)}${it.unit}`, short ? '' : 'ok-note');
  }

  const wrap = document.querySelector('#tab-food .table-wrap');
  const scrolled = wrap.scrollTop;
  const tbody = document.querySelector('#waiting tbody');
  tbody.replaceChildren();
  for (const p of waiting){
    const tr = document.createElement('tr');
    tr.className = 'clickable';
    tr.addEventListener('click', () => openPerson(p));
    const nm = document.createElement('td'); nm.appendChild(nameBox(p.name, p.photo)); tr.appendChild(nm);
    const st = document.createElement('td'); st.appendChild(stateText(p)); tr.appendChild(st);
    tr.appendChild(cell(p.ts, 'ts'));
    tbody.appendChild(tr);
  }
  if (!waiting.length){
    const tr = document.createElement('tr');
    const td = cell(`全員が、${label}を受け取っています`);
    td.colSpan = 3;
    tr.appendChild(td);
    tbody.appendChild(tr);
  }
  wrap.scrollTop = scrolled;
}

// 全タブ共通の注意（タブの右側）：未受取の人・在庫が少ない・棚卸の目安
function renderAlerts(){
  const box = el('alerts');
  box.replaceChildren();
  const add = (text, cls, go) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = `alert-chip ${cls}`; b.textContent = text;
    b.addEventListener('click', go);
    box.appendChild(b);
  };
  const active = data.people.filter(p => p.state !== 'left');
  for (const item of ['water', 'meal']){
    const n = active.filter(p => p[item] === 0).length;
    if (data.food.alerts[item] && n > 0) add(`${ITEM_LABEL[item]}が未受取 ${n}人`, 'bad', () => { view.foodItem = item; renderFood(); showTab('food'); });
  }
  const longOut = data.people.filter(isLongOut).length;
  if (longOut) add(`外出が${data.outAlertHours}時間以上 ${longOut}人`, 'bad', () => { view.filter = 'out'; renderList(); showTab('list'); });
  const st = data.stock;
  if (!st || st.error) return;
  const names = pick => ITEM_ORDER.filter(k => pick(st.items[k])).map(k => st.items[k].label).join('・');
  const low = names(it => it.level === 'low'), old = names(it => it.countOld);
  if (low) add(`在庫が少ない：${low}`, 'bad', () => showTab('stock'));
  if (old) add(`棚卸の目安：${old}`, 'warn', () => showTab('stock'));
}

// ---- 在庫タブ ----
const STOCK_UNIT = { water:'本', snack:'個', meal:'食' };
const TYPE_LABEL = { in:'入荷', count:'棚卸', out:'出庫・廃棄' };
const ITEM_ORDER = ['water', 'snack', 'meal'];
const fmt = n => Number(n).toLocaleString('ja-JP');
const fmtDays = d => d >= 10 ? '10日分以上' : `約${(Math.floor(d * 10) / 10).toFixed(1)}日分`;

function renderStock(){
  const st = data.stock;
  el('stock-error').hidden = !(st && st.error);
  const box = el('stock-cards');
  box.replaceChildren();
  if (!st || st.error) return;
  for (const key of ITEM_ORDER){
    const it = st.items[key];
    const c = document.createElement('div');
    c.className = `scard lv-${it.level}`;
    const label = document.createElement('div'); label.className = 'scard-label'; label.textContent = it.label;
    if (it.countOld){
      const h = document.createElement('span'); h.className = 'scard-hint'; h.textContent = `棚卸の目安（前回 ${it.countedAt.slice(5, 10)}）`; label.appendChild(h);
    }
    const num = document.createElement('div'); num.className = 'scard-num';
    const sub = document.createElement('div'); sub.className = 'scard-sub';
    const sub2 = document.createElement('div'); sub2.className = 'scard-sub scard-prev';
    if (it.stock === null){
      num.textContent = '未棚卸';
      sub.textContent = '最初に「棚卸」で、今ある数を入力してください';
    } else {
      num.textContent = fmt(it.stock);
      const u = document.createElement('span'); u.className = 'scard-unit'; u.textContent = it.unit; num.appendChild(u);
      if (it.scope === 'today'){
        sub.textContent = it.entered ? `今日の入荷 ${fmt(it.in)}　配給 ${fmt(it.given)}` : '今日の入荷が未入力です';
      } else {
        sub.textContent = it.days === null ? `棚卸 ${it.countedAt.slice(5, 16)}` : `あと${fmtDays(it.days)}（1人1日${it.perPerson}${it.unit}）`;
      }
    }
    // 前の日の最終の数（参考）
    if (it.morning !== null) sub2.textContent = `${it.scope === 'today' ? '前日の最終' : '今朝4時の残り'} ${fmt(it.morning)}${it.unit}`;
    c.append(label, num, sub, sub2);
    box.appendChild(c);
  }
  const tbody = document.querySelector('#stock-history tbody');
  tbody.replaceChildren();
  for (const r of st.history){
    const tr = document.createElement('tr');
    if (r.cancelled) tr.className = 'is-cancelled';
    const it = st.items[r.item];
    tr.append(cell(r.ts.slice(5, 16)), cell(it ? it.label : ''), cell(TYPE_LABEL[r.type] || ''), cell(fmt(r.qty)), cell(r.note));
    const td = document.createElement('td');
    if (!r.cancelled){
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'btn small danger'; b.textContent = '取消';
      let t = null;
      b.addEventListener('click', async () => {
        if (!b.classList.contains('armed')){      // 1回目：確認の状態にする。2回目で取り消す
          b.classList.add('armed'); b.textContent = '本当に取消';
          t = setTimeout(() => { b.classList.remove('armed'); b.textContent = '取消'; }, 4000);
          return;
        }
        clearTimeout(t); b.disabled = true;
        await stockCall({ op:'stock_cancel', row:r.row, ts:r.ts }, msg => showBanner(msg));
      });
      td.appendChild(b);
    }
    tr.appendChild(td);
    tbody.appendChild(tr);
  }
  if (!st.history.length){
    const tr = document.createElement('tr'); const td = cell('まだ入力がありません'); td.colSpan = 6; tr.appendChild(td); tbody.appendChild(tr);
  }
}

// 在庫の入力・取消を送る。失敗の理由は onError に渡す。成功したら読み込み直す
async function stockCall(params, onError){
  try {
    const res = await jsonpRetry({ ...params, pin, rid: newRequestId() });
    if (res && res.ok){ closeStockModal(); showBanner(''); await load(); return true; }
    const e = res && res.error;
    if (e === 'bad_pin'){ closeStockModal(); pin = ''; showLogin('合言葉が違います'); return false; }
    onError(e === 'locked' ? '合言葉をまちがえたため、しばらくロックされています。'
      : e === 'stale' ? '他の端末で更新されています。いったん閉じて、最新の数を見て数え直してください。'
      : e === 'not_found' ? '対象の記録が見つかりません（すでに取り消された可能性があります）。'
      : e === 'bad_qty' ? '数量を1以上の整数で入力してください。'
      : '記録できませんでした。もう一度お試しください。');
  } catch(_){
    onError('通信できません。もう一度お試しください。');
  }
  if (data) await load();
  return false;
}

let sm = null;   // 入力中の内容 { type, ver, focus }
function closeStockModal(){ el('stock-modal').hidden = true; sm = null; }
function openStockModal(type){
  if (!data || !data.stock || data.stock.error) return;
  sm = { type, ver: data.stock.ver, focus: 'water' };
  el('sm-title').textContent = TYPE_LABEL[type];
  el('sm-note').value = ''; el('sm-msg').textContent = '';
  el('sm-ok').disabled = false;
  const box = el('sm-rows');
  box.replaceChildren();
  for (const key of ITEM_ORDER){
    const it = data.stock.items[key];
    const off = type === 'count' && it.scope === 'today';   // 食事に棚卸はない
    const row = document.createElement('div');
    row.className = 'sm-row' + (off ? ' is-off' : '');
    const name = document.createElement('span'); name.className = 'sm-name'; name.textContent = `${it.label}（${it.unit}）`;
    const inp = document.createElement('input');
    inp.type = 'text'; inp.inputMode = 'numeric'; inp.autocomplete = 'off'; inp.dataset.item = key; inp.disabled = off;
    inp.addEventListener('focus', () => { sm.focus = key; });
    inp.addEventListener('input', updateStockModal);
    const cur = document.createElement('span'); cur.className = 'sm-cur'; cur.dataset.cur = key;
    row.append(name, inp, cur);
    box.appendChild(row);
  }
  el('stock-modal').hidden = false;
  updateStockModal();
  box.querySelector('input:not(:disabled)').focus();
}
// 欄の数量（空欄は null）
function qtyOf(input){
  const t = input.value.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/[^0-9]/g, '');
  return t === '' ? null : Math.min(Number(t), 1000000);
}
function stockInput(key){ return document.querySelector(`#sm-rows input[data-item="${key}"]`); }
function updateStockModal(){
  if (!sm) return;
  for (const key of ITEM_ORDER){
    const it = data.stock.items[key], q = qtyOf(stockInput(key)), cur = it.stock;
    let text = `現在 ${cur === null ? '未棚卸' : fmt(cur) + it.unit}`;
    if (q !== null){
      if (sm.type === 'count') text = `現在 ${cur === null ? '未棚卸' : fmt(cur)} → ${fmt(q)}`;
      else if (cur !== null) text = `現在 ${fmt(cur)} → ${fmt(cur + (sm.type === 'in' ? q : -q))}`;
    }
    document.querySelector(`[data-cur="${key}"]`).textContent = text;
  }
}
document.querySelectorAll('.sm-quick button').forEach(b => b.addEventListener('click', () => {
  if (!sm) return;
  const inp = stockInput(sm.focus);
  if (!inp || inp.disabled) return;
  const add = Number(b.dataset.add);
  inp.value = add === 0 ? '' : String(Math.min((qtyOf(inp) || 0) + add, 1000000));
  updateStockModal();
}));
document.querySelectorAll('[data-stock-type]').forEach(b => b.addEventListener('click', () => openStockModal(b.dataset.stockType)));
el('sm-cancel').addEventListener('click', closeStockModal);
el('stock-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (!sm) return;
  const lines = ITEM_ORDER.map(key => [key, qtyOf(stockInput(key))]).filter(([, q]) => q !== null);
  if (!lines.length || (sm.type !== 'count' && lines.some(([, q]) => q <= 0))){ el('sm-msg').textContent = '数量を入力してください（入力した品目だけ記録します）。'; return; }
  el('sm-ok').disabled = true; el('sm-msg').textContent = '記録しています...';
  const ok = await stockCall({ op:'stock_add', type:sm.type, lines:lines.map(([k, q]) => `${k}:${q}`).join(','), note:el('sm-note').value.trim(), ver:sm.ver },
    msg => { if (sm){ el('sm-msg').textContent = msg; el('sm-ok').disabled = false; } });
  if (!ok && sm) el('sm-ok').disabled = false;
});

// ---- 1人の、今日の受け取りの内訳 ----
let personSeq = 0;   // 開き直したときに、前の返事で上書きしないための番号
function closePersonModal(){ personSeq++; el('person-modal').hidden = true; }
async function openPerson(p){
  const seq = ++personSeq;
  const head = el('pm-head'), totals = el('pm-totals'), tbody = document.querySelector('#pm-table tbody');
  head.replaceChildren(nameBox(p.name, p.photo), stateText(p));
  totals.replaceChildren(); tbody.replaceChildren(); el('pm-msg').textContent = '読み込んでいます...';
  el('person-modal').hidden = false;
  try {
    const res = await jsonpRetry({ op:'food_history', pin, qr:p.qr }, 2);
    if (seq !== personSeq) return;
    if (!res || !res.ok){
      if (res && res.error === 'bad_pin'){ pin = ''; showLogin('合言葉が違います'); return; }
      throw new Error((res && res.error) || 'failed');
    }
    // 今日の受取数（上限に対して）
    for (const key of FOOD_ORDER){
      const t = document.createElement('div');
      const full = res.received[key] >= res.limits[key];
      t.className = 'tile' + (full ? ' is-full' : '');
      const l = document.createElement('span'); l.className = 'tile-label'; l.textContent = ITEM_LABEL[key];
      const n = document.createElement('span'); n.className = 'tile-num'; n.textContent = res.received[key];
      const u = document.createElement('span'); u.className = 'tile-unit'; u.textContent = `／${res.limits[key]}${STOCK_UNIT[key]}`;
      t.append(l, n, u);
      totals.appendChild(t);
    }
    // 受け取った回ごと
    for (const r of res.rows){
      const tr = document.createElement('tr');
      tr.append(cell(r.ts.slice(11, 19), 'ts'), ...['water', 'meal', 'snack'].map(k => cell(r[k] ? String(r[k]) : '－')));
      tbody.appendChild(tr);
    }
    if (!res.rows.length){
      const tr = document.createElement('tr'); const td = cell('今日は、まだ受け取りの記録がありません'); td.colSpan = 4; tr.appendChild(td); tbody.appendChild(tr);
    }
    // 回ごとの合計と受取数が合わなければ、知らせる
    const mismatch = ['water', 'snack', 'meal'].some(k => res.rows.reduce((a, r) => a + r[k], 0) !== res.received[k]);
    el('pm-msg').textContent = mismatch ? '回ごとの合計と受取数が一致しません。スプレッドシートを確認してください。' : '';
  } catch(_){
    if (seq === personSeq) el('pm-msg').textContent = '読み込めませんでした。もう一度お試しください。';
  }
}
el('pm-close').addEventListener('click', closePersonModal);
el('person-modal').addEventListener('click', e => { if (e.target === el('person-modal')) closePersonModal(); });

// 注意の帯の高さを、画面の高さの計算に反映する（帯が2行になっても、カードと一覧が収まるように）
function fitAlerts(){
  const box = el('alerts');
  box.hidden = !box.childElementCount;
  el('app').style.setProperty('--alerts-h', box.hidden ? '0px' : `${box.offsetHeight + 4}px`);
}

function render(){
  renderOverview();
  renderList();
  renderFood();
  renderStock();
  renderAlerts();
  fitAlerts();
}

// ---- 操作 ----
function showTab(name){
  view.tab = name;
  document.querySelectorAll('.tab').forEach(b => {
    b.classList.toggle('is-active', b.dataset.tab === name);
    el(`tab-${b.dataset.tab}`).hidden = b.dataset.tab !== name;
  });
}
document.querySelectorAll('.tab').forEach(btn => btn.addEventListener('click', () => showTab(btn.dataset.tab)));
el('search').addEventListener('input', e => { view.query = e.target.value; renderList(); });
document.querySelectorAll('#people th').forEach(th => th.addEventListener('click', () => {
  const key = th.dataset.key;
  view.sortDir = (view.sortKey === key) ? -view.sortDir : 1;
  view.sortKey = key;
  renderList();
}));
el('refresh').addEventListener('click', load);
el('login-form').addEventListener('submit', e => {
  e.preventDefault();
  pin = el('pin').value.trim();
  if (!pin) return;
  el('login-msg').textContent = '確認しています...';
  load();
});

// ---- 起動 ----
// 「戻る」で戻ってきたときも、前の画面が復元されないよう、読み込み直して合言葉を聞く
window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
document.addEventListener('DOMContentLoaded', () => {
  showLogin('');
});
