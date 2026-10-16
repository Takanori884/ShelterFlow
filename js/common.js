// js/common.js
// 全画面共通：API通信（JSONP）・画面の消灯防止・効果音・名簿・カメラ（QR読取）・案内文・タイマー

// ====== API ======
function getApiUrl(){ return localStorage.getItem('spreadsheetURL') || ''; }

const TIMEOUT_MS = 15000;   // Apps Script は、しばらく使っていないと、最初の返事が遅いことがある
function jsonp(params = {}){
  const url = getApiUrl();
  if (!url) return Promise.reject(new Error('WebアプリURLが未設定です'));
  return new Promise((resolve, reject)=>{
    const cb = 'cb_' + Math.random().toString(36).slice(2);
    const key = localStorage.getItem('receptionKey');   // 受付キー（受付端末のみ保存）
    const qs = Object.entries({ ...params, ...(key ? { key } : {}), callback: cb })
      .map(([k,v])=> `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
    const s = document.createElement('script');
    const cleanup = ()=>{ s.remove(); };
    // 時間切れのあとに返事が届いても、エラー（cb_… is not defined）にならないよう、受け口は残す
    const timer = setTimeout(()=>{ cleanup(); window[cb] = ()=>{ delete window[cb]; }; reject(new Error('timeout')); }, TIMEOUT_MS);
    window[cb] = (data)=>{ clearTimeout(timer); cleanup(); delete window[cb]; resolve(data); };
    s.onerror = (e)=>{ clearTimeout(timer); cleanup(); delete window[cb]; reject(e); };
    s.src = `${url}?${qs}`;
    document.body.appendChild(s);
  });
}

// 通信が切れても、再送する（記録する操作は同じ操作IDで送るので、サーバー側は二重に記録しない。状態の確認は、何度送っても同じ）
async function jsonpRetry(params, tries = 3){
  let lastError;
  for (let i = 0; i < tries; i++){
    try { return await jsonp(params); } catch(e){ lastError = e; }
  }
  throw lastError;
}
// 操作1回ごとの識別ID
function newRequestId(){
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

// ====== 画面を消さない（iPadの自動ロック対策。使えない端末では何もしない） ======
let wakeLock = null;
async function keepAwake(){
  try {
    if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
    wakeLock = await navigator.wakeLock.request('screen');
  } catch(_) {}
}
document.addEventListener('visibilitychange', keepAwake);
document.addEventListener('pointerdown', () => { if (!wakeLock || wakeLock.released) keepAwake(); }, { passive:true });
keepAwake();

// ====== 効果音（iOSで再生許可を保つため、1つの audio 要素を使い回す） ======
let beepEl = null;
function playBeep(src){
  if (!beepEl) beepEl = document.getElementById('beep-sound');
  if (!beepEl) return;
  try {
    if (beepEl.getAttribute('data-current-src') !== src){
      try { beepEl.pause(); } catch(_) {}
      beepEl.removeAttribute('src');   // 進行中のロードを破棄
      beepEl.load();
      beepEl.src = src;
      beepEl.setAttribute('data-current-src', src);
    }
    beepEl.currentTime = 0;
    const p = beepEl.play();
    if (p && typeof p.catch === 'function') p.catch(()=>{});
  } catch(_) {}
}
function beepScan(){  playBeep('sound/beep1.mp3'); }       // QR検出時
function beepPress(){ playBeep('sound/beep1.mp3'); }       // ボタン押下時
function beepOK(){    playBeep('sound/beep2.mp3'); }       // 記録完了時
function beepError(){ playBeep('sound/beep-error.mp3'); }  // エラー時

// ====== 名簿（QR → { name, photo }）：端末に保存して使う ======
let mapping = {};

function loadCachedMapping(){
  try { return JSON.parse(localStorage.getItem('mapping') || 'null'); } catch(_) { return null; }
}
// APIから名簿を取得して端末に保存。件数を返す
async function refreshMapping(){
  const data = await jsonp({ op:'mapping', _: Date.now() });
  if (!data || typeof data !== 'object' || data.ok === false) throw new Error((data && data.error) || 'mapping failed');
  mapping = data;
  localStorage.setItem('mapping', JSON.stringify(data));
  return Object.keys(data).length;
}
// 保存済みの名簿があればそれを使い、なければAPIから取得
async function loadMapping(){
  const cached = loadCachedMapping();
  if (cached && Object.keys(cached).length){ mapping = cached; return; }
  await refreshMapping();
}
function fetchPerson(qr){
  const v = mapping[qr];
  return v ? { name: v.name || '', photo: v.photo || '' } : { name:'', photo:'' };
}
function normalizeDrive(u){
  const m = String(u||'').match(/(?:id=|\/d\/)([a-zA-Z0-9_-]+)/);
  return m ? `https://drive.google.com/thumbnail?id=${m[1]}&sz=w512` : u;
}

// ====== 本人情報の表示（氏名・現在の状態・写真） ======
const STATE_LABEL = { in:'在所', out:'外出中', left:'退所済み', none:'未入所' };

function showPerson(name, photo){
  document.getElementById('person-name').textContent = name || '';
  const img = document.getElementById('person-photo');
  const hide = () => {
    img.removeAttribute('src');
    img.alt = '';
    img.classList.remove('is-visible');
  };
  img.onerror = hide;   // 画像が読み込めないときは、何も表示しない
  if (photo){
    img.src = normalizeDrive(photo);
    img.alt = name || '';
    img.classList.add('is-visible');
  } else {
    hide();
  }
}
function showState(state){
  const el = document.getElementById('person-state');
  el.textContent = state ? `現在：${STATE_LABEL[state]}` : '';
  el.className = 'person-state' + (state ? ` state-${state}` : '');
}
function hidePerson(){
  showPerson('', '');
  showState(null);
}

// ====== 案内文 ======
let basePrompt = '';
let flashTimer = null;
function paintPrompt(msg){
  const el = document.querySelector('.camera-prompt');
  if (el) el.textContent = msg;
}
// 案内文を切り替える（一時表示中でも、戻り先を更新する）
function setPrompt(msg){
  basePrompt = msg;
  clearTimeout(flashTimer); flashTimer = null;
  paintPrompt(msg);
}
// 一定時間だけ別のメッセージを出し、その後もとの案内文に戻す
function flashPrompt(msg, ms){
  clearTimeout(flashTimer);
  paintPrompt(msg);
  flashTimer = setTimeout(()=>{ flashTimer = null; paintPrompt(basePrompt); }, ms);
}
function showScanPrompt(){ setPrompt('QRコードをカメラにかざしてください'); }

// ====== 同じQRの連続検出を防ぐ（処理直後は数秒間無視） ======
const cooldowns = {};
function startCooldown(qr, ms = 3000){ if (qr) cooldowns[qr] = Date.now() + ms; }
function inCooldown(qr){ return (cooldowns[qr] || 0) > Date.now(); }

// ====== 60秒無操作でメニューへ戻る ======
let inactivityTimer = null;
function resetInactivityTimer(){
  clearTimeout(inactivityTimer);
  inactivityTimer = setTimeout(()=>{ location.href = 'index.html'; }, 60000);
}

// ====== カメラ（前面カメラ）とQR読取 ======
let videoElem = null, canvas = null, ctx = null;
let scanning = false, loopRunning = false, detectHandler = null;

function pauseScan(){ scanning = false; }
function resumeScan(){
  scanning = true;
  if (!loopRunning){ loopRunning = true; requestAnimationFrame(scanLoop); }
}
function scanLoop(){
  if (!scanning){ loopRunning = false; return; }
  if (videoElem.readyState >= 2){
    if (canvas.width !== videoElem.videoWidth)   canvas.width  = videoElem.videoWidth;
    if (canvas.height !== videoElem.videoHeight) canvas.height = videoElem.videoHeight;
    ctx.drawImage(videoElem, 0, 0, canvas.width, canvas.height);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const code = jsQR(img.data, img.width, img.height);
    if (code && code.data) detectHandler(code.data);
  }
  requestAnimationFrame(scanLoop);
}

// 画面の初期化：名簿読込 → カメラ起動 → QR検出時に onDetect(qr) を呼ぶ
async function startScanner(onDetect){
  if (!getApiUrl()){
    alert("設定 → Apps Script の『ウェブアプリURL（…/exec）』を先に保存してください。");
  }
  detectHandler = onDetect;
  showScanPrompt();

  try {
    await loadMapping();
  } catch(e){
    console.error('名簿の読み込みに失敗', e);
    setPrompt(e.message === 'bad_key' ? '受付キーが違います。設定を確認してください' : '名簿を読み込めません。設定を確認してください');
  }

  try {
    videoElem = document.getElementById('video');
    videoElem.srcObject = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
    await videoElem.play();
    canvas = document.createElement('canvas');
    ctx = canvas.getContext('2d', { willReadFrequently: true });
    resumeScan();
  } catch(e){
    console.error('カメラ起動失敗', e);
    alert('カメラを起動できませんでした。設定をご確認ください。');
    return;
  }
  resetInactivityTimer();
  // 画面を触っているあいだは、メニューへ戻さない
  document.addEventListener('pointerdown', resetInactivityTimer, { passive:true });
}
