// js/food_and_beverages.js  飲食料の配布（数量選択 → 確定／キャンセル）

const ITEMS = ['water', 'snack', 'meal'];   // 1日の上限は、サーバー（Apps Script の DAILY_LIMIT）で決める
const DETECT_IDLE_MS = 30000;   // 検出後、何も選ばないまま初期化するまで
const SELECT_IDLE_MS = 60000;   // 選び始めてから、操作がなければキャンセル扱いにするまで

const box        = document.getElementById('action-buttons');
const confirmBox = document.getElementById('confirm-panel');
const rows = {};   // item → { btn, note, qty }
for (const item of ITEMS){
  const row = document.querySelector(`.food-row[data-item="${item}"]`);
  rows[item] = { btn: row.querySelector('.item-btn'), note: row.querySelector('.item-note'), qty: row.querySelector('.qty') };
}

let currentQr = '', entryState = null, idleTimer = null;
let selected = {};   // item → 数量（未選択は未定義）
let limits = null;   // item → 1日の上限（状況を取得するまでは null）
let received = {};   // item → 当日の受取数

function setIdle(ms){ clearTimeout(idleTimer); idleTimer = setTimeout(resetToScan, ms); }
function clearIdle(){ clearTimeout(idleTimer); idleTimer = null; }

// 残りの受取数（上限 － 当日の受取数）
function remaining(item){ return limits ? Math.max(0, limits[item] - (received[item] || 0)) : 0; }

// ボタンの有効/無効：状態未取得・退所済み・上限まで受取済みは押せない
function applyLocks(){
  const blocked = entryState === null || entryState === 'left';
  for (const item of ITEMS){
    const done = !!limits && remaining(item) === 0;
    rows[item].btn.disabled = blocked || done;
    rows[item].note.textContent = blocked || !limits ? ''
      : done ? '受け取り済み'
      : limits[item] > 1 ? `本日 ${received[item] || 0}/${limits[item]}` : '';
  }
}

function anySelected(){ return Object.values(selected).some(v => v > 0); }
function renderSelection(){
  for (const [item, r] of Object.entries(rows)){
    const open = selected[item] !== undefined;
    r.qty.classList.toggle('is-open', open);
    r.qty.querySelectorAll('.qty-pill').forEach(p =>
      p.classList.toggle('is-selected', Number(p.dataset.value) === selected[item]));
  }
  confirmBox.classList.toggle('is-open', anySelected());
}
function clearSelections(){ selected = {}; renderSelection(); }

// 数量ピル（1〜残りの数）を、受付中の人に合わせて作る
function buildPills(){
  for (const item of ITEMS){
    const r = rows[item];
    r.qty.replaceChildren();
    for (let v = 1; v <= remaining(item); v++){
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'qty-pill';
      pill.dataset.value = v;
      pill.textContent = v;
      pill.addEventListener('click', ()=>{
        selected[item] = v;
        renderSelection();
        setIdle(SELECT_IDLE_MS);
      });
      r.qty.appendChild(pill);
    }
  }
}
// 品目のボタン：押すと1つ選ぶ。選んでいる品目をもう一度押すと、選択を取り消す
for (const item of ITEMS){
  const r = rows[item];
  r.btn.addEventListener('click', ()=>{
    if (r.btn.disabled) return;
    beepPress();
    if (selected[item] === undefined) selected[item] = 1;
    else delete selected[item];
    renderSelection();
    setIdle(SELECT_IDLE_MS);
  });
}

// 待機状態に戻る（カメラは動き続けている）
function resetToScan(message){
  clearIdle();
  startCooldown(currentQr);
  currentQr = ''; entryState = null; limits = null; received = {};
  clearSelections();
  box.hidden = true;
  hidePerson();
  showScanPrompt();
  if (message) flashPrompt(message, 2500);
  resetInactivityTimer();
}

function showEntryState(){
  showState(entryState);
  if (entryState === 'left'){
    setPrompt('退所済みのため受け取れません');
  } else {
    setPrompt('飲食料を選んで確定を押してください');
    if (entryState === 'none') document.getElementById('person-state').textContent = '入所記録がありません（受け取りはできます）';
  }
}

async function onDetect(qr){
  if (qr === currentQr || inCooldown(qr)) return;   // 同じ人の連続検出は無視
  // 新しい人に切り替え（選択中だった内容は破棄）
  beepScan();
  resetInactivityTimer();
  currentQr = qr; entryState = null; limits = null; received = {};
  clearSelections();
  buildPills();
  showPerson('', '');
  showState(null);
  box.hidden = false;
  applyLocks();
  setPrompt('読み取りました。確認しています...');
  setIdle(DETECT_IDLE_MS);

  try {
    const res = await jsonpRetry({ op:'food_status', qr }, 2);
    if (qr !== currentQr) return;   // 確認中に別の人へ切り替わった
    if (res && res.error === 'unregistered'){
      beepError();
      return resetToScan('未登録のコードです');
    }
    if (res && res.error === 'bad_key'){
      beepError();
      setPrompt('受付キーが違います。設定を確認してください');
      return setIdle(2500);
    }
    if (!res || !res.ok) throw new Error('status failed');
    showPerson(res.name, res.photo);
    entryState = res.entry.state;
    limits = res.limits; received = res.received;
    buildPills();
    applyLocks();
    showEntryState();
  } catch(e){
    console.error('food_status error', e);
    if (qr !== currentQr) return;
    beepError();
    setPrompt('状況の取得に失敗しました');
    setIdle(2000);
  }
}

confirmBox.querySelector('#confirm-submit').addEventListener('click', async ()=>{
  if (!anySelected() || !currentQr) return;
  const qr = currentQr;
  const p = { op:'food_submit', qr, rid:newRequestId() };
  for (const item of ITEMS) p[item] = selected[item] || 0;

  clearIdle();
  beepPress();
  box.hidden = true;
  setPrompt('記録しています...');
  try {
    const res = await jsonpRetry(p);
    if (res && res.ok){
      beepOK();
      return resetToScan('記録しました');
    }
    if (res && res.error === 'left'){
      beepError();
      setPrompt('退所済みのため受け取れません');
      return setTimeout(resetToScan, 2000);
    }
    if (res && res.error === 'limit'){   // 他の端末で受け取り済みになっていた
      beepError();
      setPrompt('1日の上限を超えるため受け取れません');
      return setTimeout(resetToScan, 2500);
    }
    throw new Error((res && res.error) || 'submit failed');
  } catch(e){
    console.error('food_submit error', e);
    beepError();
    setPrompt('記録に失敗しました');
    setTimeout(resetToScan, 1200);
  }
});

confirmBox.querySelector('#confirm-cancel').addEventListener('click', ()=> resetToScan());

document.addEventListener('DOMContentLoaded', ()=> startScanner(onDetect));
