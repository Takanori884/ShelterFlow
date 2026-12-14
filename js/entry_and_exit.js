// js/entry_and_exit.js  入退所（入所／外出／帰所／退所／再入所）

const IDLE_MS = 10000; // 操作がなければ元の待機画面に戻るまでの時間

// 状態ごとのボタン：押せる(true)／押せない(false)。current は「現在」印を付けるボタン
const ENTRY_UI = {
  in: { out: true, ret: true, missed: true, third: "leave" },   // 在所で押す帰所＝外出漏れ
  out: { out: false, ret: true, third: "leave", current: "out" },
  left: { out: false, ret: false, third: "reenter" },
  none: { out: false, ret: false, third: "enter", single: true },   // 記録がない人：入所のボタンだけ
};
// 右端のボタン（状態により 退所／再入所／入所 に変わる）
const THIRD = {
  leave: {
    action: "leave",
    label: "退所",
    desc: "避難所を出て<br>戻らない",
    cls: "btn-leave",
  },
  reenter: {
    action: "enter",
    label: "再入所",
    desc: "もう一度<br>避難所に入る",
    cls: "btn-enter",
  },
  enter: {
    action: "enter",
    label: "入所",
    desc: "はじめて<br>避難所に入る",
    cls: "btn-enter",
  },
};
const CHOOSE_PROMPT = {
  in: "外出・帰所（外出漏れ）・退所のボタンを押してください",
  out: "帰所・退所のボタンを押してください",
  left: "再入所のボタンを押してください",
  none: "入所のボタンを押してください",
};

const box = document.getElementById("action-buttons");
const outBtn = document.getElementById("out-btn");
const returnBtn = document.getElementById("return-btn");
const thirdBtn = document.getElementById("third-btn");
const allBtns = [outBtn, returnBtn, thirdBtn];

let currentQr = "",
  currentName = "",
  idleTimer = null;

function clearIdle() {
  clearTimeout(idleTimer);
  idleTimer = null;
}
function startIdle() {
  clearIdle();
  idleTimer = setTimeout(resetToScan, IDLE_MS);
}

// 現在の状態に合わせてボタンを描画
function renderButtons(state) {
  const ui = ENTRY_UI[state],
    third = THIRD[ui.third];
  outBtn.disabled = !ui.out;
  returnBtn.disabled = !ui.ret;
  outBtn.hidden = returnBtn.hidden = !!ui.single;
  outBtn.classList.toggle("is-current", ui.current === "out");
  returnBtn.classList.toggle("is-missed", !!ui.missed);
  returnBtn.querySelector(".entry-desc").innerHTML = ui.missed ? "<b>（外出漏れ）</b><br>外出の登録を<br>忘れていた" : "戻ってきた";

  thirdBtn.dataset.action = third.action;
  thirdBtn.className = `entry-btn is-third ${third.cls}${ui.single ? " is-single" : ""}`;
  thirdBtn.querySelector(".entry-label").textContent = third.label;
  thirdBtn.querySelector(".entry-desc").innerHTML = third.desc;
  thirdBtn.disabled = false;

  showState(state);
  setPrompt(CHOOSE_PROMPT[state]);
  box.hidden = false;
}

// 待機状態に戻る。message があれば数秒だけ表示
function resetToScan(message) {
  clearIdle();
  startCooldown(currentQr);
  currentQr = "";
  currentName = "";
  box.hidden = true;
  hidePerson();
  showScanPrompt();
  if (message) flashPrompt(message, 2500);
  resumeScan();
  resetInactivityTimer();
}

async function onDetect(qr) {
  if (inCooldown(qr)) return;
  beepScan();
  pauseScan();
  resetInactivityTimer();

  currentQr = qr;
  currentName = "";
  box.hidden = true;
  setPrompt("読み取りました。確認しています...");
  try {
    const res = await jsonpRetry({ op: "entry_status", qr }, 2);
    if (res && res.error === "unregistered") {
      currentQr = "";
      flashPrompt("未登録のコードです", 1500);
      startCooldown(qr, 1500);
      resumeScan();
      return;
    }
    if (res && res.error === "bad_key") {
      beepError();
      setPrompt("受付キーが違います。設定を確認してください");
      setTimeout(resetToScan, 2500);
      return;
    }
    if (!res || !res.ok) throw new Error("status failed");
    currentName = res.name;
    showPerson(res.name, res.photo);
    renderButtons(res.state);
    startIdle();
  } catch (e) {
    console.error("entry_status error", e);
    beepError();
    setPrompt("状態の確認に失敗しました");
    setTimeout(resetToScan, 1500);
  }
}

async function submit(action) {
  clearIdle();
  beepPress();
  allBtns.forEach((b) => (b.disabled = true));
  box.hidden = true;
  setPrompt("記録しています...");
  try {
    const res = await jsonpRetry({ op: "entry_exit", qr: currentQr, action, rid: newRequestId() });
    if (res && res.ok) {
      beepOK();
      return resetToScan(`${currentName}さん：${res.saved.io}を記録しました`);
    }
    if (res && res.error === "invalid_transition") {
      // 他の端末で状態が変わっていた
      beepError();
      renderButtons(res.state);
      flashPrompt("他の端末で状態が更新されていました", 2500);
      return startIdle();
    }
    throw new Error((res && res.error) || "entry_exit failed");
  } catch (e) {
    console.error("entry_exit error", e);
    beepError();
    setPrompt("記録に失敗しました");
    setTimeout(resetToScan, 1200);
  }
}

allBtns.forEach((btn) =>
  btn.addEventListener("click", () => {
    if (!btn.disabled && currentQr) submit(btn.dataset.action);
  }),
);

document.addEventListener("DOMContentLoaded", () => startScanner(onDetect));
