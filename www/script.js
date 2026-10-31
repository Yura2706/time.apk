/* ============================ CONSTANTS ============================ */
const KEY_LOG = "timeTracker.v1";
const KEY_SETTINGS = "timeTracker.settings.v1";
const DEFAULT_SETTINGS = {
    dailyNorm: 8.5, monthlyNorm: 182, firstDayOfWeek: 1,
    activityStyle: "calendar", theme: "auto",
    buttonStyle: "electric", borderStyle: "classic",
    clockStyle: "electric", clockFormat: "24", notifyEnable: false,
    uiMode: "new"
};
let settings = { ...DEFAULT_SETTINGS };
let log = [];
let startTs = null;
let calCurrentDate = new Date();
let notifiedMilestones = { date: null, m100: false, m125: false, m150: false };
let editingId = null;
let ref = null;
let lastJson = "";

/* live-состояние таймера */
let tsumLog = 0;          // уже записанное за сегодня
let raf = null;
let lastSec = -1;
let milestoneFor;         // для какого startTs вехи уже синхронизированы

/* ============================ HELPERS ============================ */
const $ = id => document.getElementById(id);
const p2 = n => String(n).padStart(2, "0");
const HOUR = 3600000;
const MONTH_NAMES = ["Январь","Февраль","Март","Апрель","Май","Июнь",
    "Июль","Август","Сентябрь","Октябрь","Ноябрь","Декабрь"];
const TYPE_LABEL = { work: "Обычная смена", off: "Выходной", sick: "Больничный", holiday: "Праздник" };
const fx = () => settings.uiMode !== "classic";   // «новый» режим: эффекты и графики
const reduceMotion = () => window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

const dur = ms => {
    if (isNaN(ms) || ms < 0) ms = 0;
    const s = Math.floor(ms / 1000);
    return p2(Math.floor(s / 3600)) + ":" + p2(Math.floor((s % 3600) / 60)) + ":" + p2(s % 60);
};
const durHM = ms => {
    if (!ms || ms <= 0) return "00:00";
    const m = Math.floor(ms / 60000);
    return p2(Math.floor(m / 60)) + ":" + p2(m % 60);
};
const durHours = ms => durHM(ms) + " ч";
const dt = ts => { const d = new Date(ts); return p2(d.getDate()) + "." + p2(d.getMonth()+1) + "." + d.getFullYear(); };
const tm = ts => { const d = new Date(ts); return p2(d.getHours()) + ":" + p2(d.getMinutes()) + ":" + p2(d.getSeconds()); };
const tmv = ts => { const d = new Date(ts); return p2(d.getHours()) + ":" + p2(d.getMinutes()); };
const dayKey = ts => dt(ts);
const z = v => v > 0 ? dur(v) : "–";
const buzz = () => { try { navigator.vibrate && navigator.vibrate(30); } catch(e) {} };
const normMs = () => settings.dailyNorm * HOUR;
const norm125Ms = () => (settings.dailyNorm + 2) * HOUR;
const noWork = r => r.type === "off" || r.type === "sick";
const localDateValue = (d = new Date()) => d.getFullYear() + "-" + p2(d.getMonth()+1) + "-" + p2(d.getDate());

let toastT;
function toast(msg) {
    const t = $("toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastT);
    toastT = setTimeout(() => t.classList.remove("show"), 2400);
}

/* ============================ SETTINGS ============================ */
function loadSettings() {
    try {
        const s = JSON.parse(localStorage.getItem(KEY_SETTINGS) || "{}");
        settings = {
            dailyNorm: parseFloat(s.dailyNorm) > 0 ? parseFloat(s.dailyNorm) : DEFAULT_SETTINGS.dailyNorm,
            monthlyNorm: parseFloat(s.monthlyNorm) > 0 ? parseFloat(s.monthlyNorm) : DEFAULT_SETTINGS.monthlyNorm,
            firstDayOfWeek: s.firstDayOfWeek !== undefined ? Number(s.firstDayOfWeek) : DEFAULT_SETTINGS.firstDayOfWeek,
            activityStyle: s.activityStyle || DEFAULT_SETTINGS.activityStyle,
            theme: s.theme || DEFAULT_SETTINGS.theme,
            buttonStyle: s.buttonStyle || DEFAULT_SETTINGS.buttonStyle,
            borderStyle: s.borderStyle || DEFAULT_SETTINGS.borderStyle,
            clockStyle: s.clockStyle || DEFAULT_SETTINGS.clockStyle,
            clockFormat: s.clockFormat || DEFAULT_SETTINGS.clockFormat,
            notifyEnable: !!s.notifyEnable,
            uiMode: s.uiMode === "classic" ? "classic" : "new"
        };
    } catch(e) { settings = { ...DEFAULT_SETTINGS }; }
    applyUIStyles();
}
function saveSettings() {
    try { localStorage.setItem(KEY_SETTINGS, JSON.stringify(settings)); } catch(e) {}
    applyUIStyles();
}
function applyUIStyles() {
    if (settings.theme === "light" || settings.theme === "dark") {
        document.documentElement.setAttribute("data-theme", settings.theme);
    } else {
        document.documentElement.removeAttribute("data-theme");
    }
    document.body.classList.toggle("mode-classic", settings.uiMode === "classic");
    document.body.classList.toggle("btn-electric", settings.buttonStyle === "electric");
    document.body.classList.toggle("border-electric", settings.borderStyle === "electric");
    const badge = $("real-clock-btn");
    if (badge) {
        badge.className = "real-clock-badge style-" + (settings.clockStyle || "electric");
        const iconWrap = badge.querySelector(".rc-icon-container");
        if (iconWrap) {
            if (settings.clockStyle === "classic") iconWrap.innerHTML = "🌐";
            else if (settings.clockStyle === "minimal") iconWrap.innerHTML = "⏱";
            else iconWrap.innerHTML = '<span class="live-dot"></span>';
        }
    }
}

/* ============================ STORAGE ============================ */
function load() {
    try {
        const d = JSON.parse(localStorage.getItem(KEY_LOG) || "{}");
        log = d.log || [];
        startTs = d.startTs || null;
    } catch(e) { log = []; startTs = null; }
}
function local() {
    try { localStorage.setItem(KEY_LOG, JSON.stringify({ log, startTs })); } catch(e) {}
}
function save() {
    local();
    if (ref) {
        lastJson = JSON.stringify({ log, startTs });
        ref.set({ log, startTs }).catch(() => setSync("Ошибка синхронизации"));
    }
}
function setSync(t) { if ($("sync")) $("sync").textContent = t; }

async function initSync() {
    try {
        if (typeof claude === "undefined") { setSync("Только это устройство"); return; }
        const db = await claude.use("db"), user = await claude.use("user");
        if (!db || !user) { setSync("Только это устройство"); return; }
        const id = await user.id();
        if (!id) { setSync("Только это устройство"); return; }
        ref = db.doc("data/users/" + id + "/tracker");
        let first = true;
        ref.onSnapshot(snap => {
            const r = snap.exists ? snap.data() : null;
            if (first) {
                first = false;
                if (r) {
                    const m = new Map();
                    (log || []).forEach(x => m.set(x.id || (x.start+"_"+x.end), x));
                    (r.log || []).forEach(x => m.set(x.id || (x.start+"_"+x.end), x));
                    log = [...m.values()].sort((a,b) => a.start - b.start);
                    startTs = r.startTs !== undefined && r.startTs !== null ? r.startTs : startTs;
                }
                save(); render();
            } else if (r && JSON.stringify({ log: r.log || [], startTs: r.startTs ?? null }) !== lastJson) {
                log = r.log || [];
                startTs = r.startTs ?? null;
                lastJson = JSON.stringify({ log, startTs });
                local(); render();
            }
            setSync("Синхронизировано");
        }, () => setSync("Только это устройство"));
    } catch(e) { setSync("Только это устройство"); }
}

/* ============================ CALC ============================ */
function calc() {
    const out = {}, acc = {};
    const T1 = normMs(), T2 = norm125Ms();
    log.slice().sort((a,b) => a.start - b.start).forEach(r => {
        const k = dayKey(r.start);
        let d = r.end - r.start;
        if (noWork(r)) d = 0;
        const before = acc[k] || 0, after = before + d;
        const a = Math.max(0, Math.min(after, T1) - Math.min(before, T1));
        const b = Math.max(0, Math.min(after, T2) - Math.max(before, T1));
        const c = d - a - b;
        out[r.id] = { d, a, b, c };
        acc[k] = after;
    });
    return out;
}

function monthBounds(y, m) {
    return {
        start: new Date(y, m, 1, 0, 0, 0, 0).getTime(),
        end: new Date(y, m + 1, 0, 23, 59, 59, 999).getTime()
    };
}
function perDayMap(year, month) {
    const perDay = {};
    log.forEach(r => {
        if (noWork(r)) return;
        const d = new Date(r.start);
        if (d.getFullYear() === year && d.getMonth() === month) {
            const key = d.getDate();
            perDay[key] = (perDay[key] || 0) + (r.end - r.start);
        }
    });
    return perDay;
}

/* ============================ RING & LIVE PROGRESS ============================ */
function ring(cur) {
    const T1 = normMs(), T2 = norm125Ms();
    const g = Math.min(cur, T1) / T2 * 100;
    const y = Math.max(0, Math.min(cur, T2) - T1) / T2 * 100;
    const r = Math.min(1, Math.max(0, cur - T2) / (3 * HOUR)) * 100;
    if ($("rg")) $("rg").style.strokeDasharray = g + " " + (100 - g);
    if ($("ry")) {
        $("ry").style.strokeDasharray = y + " " + (100 - y);
        $("ry").style.strokeDashoffset = -(T1 / T2 * 100);
    }
    if ($("rr")) $("rr").style.strokeDasharray = r + " " + (100 - r);
}

function paintProgress(cur) {
    const T1 = normMs(), T2 = norm125Ms(), S = T2 + 3 * HOUR;
    const set = (id, left, width) => {
        const el = $(id); if (!el) return;
        el.style.left = left + "%"; el.style.width = width + "%";
    };
    set("dp-g", 0, Math.min(cur, T1) / S * 100);
    set("dp-y", T1 / S * 100, Math.max(0, Math.min(cur, T2) - T1) / S * 100);
    set("dp-r", T2 / S * 100, Math.min(3 * HOUR, Math.max(0, cur - T2)) / S * 100);
    if ($("mk1")) $("mk1").style.left = (T1 / S * 100) + "%";
    if ($("mk2")) $("mk2").style.left = (T2 / S * 100) + "%";
    if ($("dp-val")) $("dp-val").textContent = durHM(cur) + " / " + durHM(T1);
    const pct = $("dp-pct");
    if (pct) {
        pct.textContent = Math.round(cur / T1 * 100) + "%";
        pct.classList.toggle("l2", cur >= T1 && cur < T2);
        pct.classList.toggle("l3", cur >= T2);
    }
}
function paintLegend() {
    const el = $("dp-legend"); if (!el) return;
    el.innerHTML =
        `<span style="--c:var(--go2)">100% · ${durHM(normMs())}</span>` +
        `<span style="--c:var(--acc)">125% · ${durHM(norm125Ms())}</span>` +
        `<span style="--c:var(--stop)">150% · ${durHM(norm125Ms() + 3 * HOUR)}</span>`;
}
function paintLive(cur) { ring(cur); paintProgress(cur); }

/* секундная стрелка + плавное обновление каждую секунду */
function frame() {
    if (startTs === null) { raf = null; return; }
    const elapsed = Math.max(0, Date.now() - startTs);
    const f = (elapsed % 60000) / 60000;
    const sw = $("sw");
    if (sw) sw.style.strokeDasharray = (f * 100) + " " + (100 - f * 100);
    const dot = $("dot");
    if (dot) {
        const a = f * Math.PI * 2;
        dot.setAttribute("cx", (100 + 98 * Math.cos(a)).toFixed(2));
        dot.setAttribute("cy", (100 + 98 * Math.sin(a)).toFixed(2));
    }
    const sec = Math.floor(elapsed / 1000);
    if (sec !== lastSec) {
        lastSec = sec;
        if ($("clock")) $("clock").textContent = dur(elapsed);
        if (fx()) { tickClock(); paintTimelineLive(); }
        const cur = tsumLog + elapsed;
        paintLive(cur);
        checkMilestones(cur);
    }
    raf = requestAnimationFrame(frame);
}
function syncLoop() {
    if (startTs !== null) {
        if (!raf && !document.hidden) { lastSec = -1; raf = requestAnimationFrame(frame); }
    } else {
        if (raf) { cancelAnimationFrame(raf); raf = null; }
        if ($("sw")) $("sw").style.strokeDasharray = "0 100";
    }
}

/* ============================ CONFETTI ============================ */
function confetti(power = 1) {
    if (reduceMotion() || !fx()) return;
    const cv = $("confetti");
    if (!cv) return;
    const ctx = cv.getContext("2d");
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = window.innerWidth, H = window.innerHeight;
    cv.width = W * dpr; cv.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const colors = ["#00ffcc", "#2fa36a", "#e0a526", "#ff6b5e", "#ffffff"];
    const ps = [];
    for (let i = 0; i < 80 * power; i++) {
        ps.push({
            x: W / 2, y: H * 0.42,
            vx: (Math.random() - .5) * 15, vy: -Math.random() * 14 - 3,
            s: 4 + Math.random() * 6, r: Math.random() * 6, vr: (Math.random() - .5) * .45,
            c: colors[(Math.random() * colors.length) | 0]
        });
    }
    let n = 0;
    (function step() {
        ctx.clearRect(0, 0, W, H);
        ps.forEach(p => {
            p.vy += .36; p.vx *= .99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
            ctx.save();
            ctx.translate(p.x, p.y); ctx.rotate(p.r);
            ctx.globalAlpha = Math.max(0, 1 - n / 120);
            ctx.fillStyle = p.c;
            ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
            ctx.restore();
        });
        if (++n < 120) requestAnimationFrame(step); else ctx.clearRect(0, 0, W, H);
    })();
}

/* ============================ NOTIFICATIONS ============================ */
function playAudioSignal() {
    try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(587.33, ctx.currentTime);
        osc.frequency.setValueAtTime(880, ctx.currentTime + 0.15);
        gain.gain.setValueAtTime(0.3, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.5);
        osc.connect(gain); gain.connect(ctx.destination);
        osc.start(); osc.stop(ctx.currentTime + 0.5);
    } catch(e) {}
}
function triggerNotification(title, body) {
    playAudioSignal();
    buzz();
    if ("Notification" in window && Notification.permission === "granted") {
        try { new Notification(title, { body }); } catch(e) {}
    }
}
function syncMilestones(cur) {
    notifiedMilestones = {
        date: dt(Date.now()),
        m100: cur >= normMs(),
        m125: cur >= norm125Ms(),
        m150: cur >= norm125Ms() + 3 * HOUR
    };
}
function fireMilestone(level) {
    const info = [
        null,
        ["Норма выполнена 🎉", "Отработана дневная норма 100%."],
        ["125% достигнуто", "Отработано больше 125% дневной нормы."],
        ["150% достигнуто", "Отработано больше 150% дневной нормы."]
    ][level];
    toast(info[0]);
    confetti(level === 1 ? 1 : .6);
    const w = $("ringwrap");
    if (w) { w.classList.remove("burst"); void w.offsetWidth; w.classList.add("burst"); }
    if (settings.notifyEnable) triggerNotification(info[0], info[1]);
}
function checkMilestones(cur) {
    const today = dt(Date.now());
    if (notifiedMilestones.date !== today) {
        notifiedMilestones = { date: today, m100: false, m125: false, m150: false };
    }
    let level = 0;
    if (cur >= normMs() && !notifiedMilestones.m100) { notifiedMilestones.m100 = true; level = 1; }
    if (cur >= norm125Ms() && !notifiedMilestones.m125) { notifiedMilestones.m125 = true; level = 2; }
    if (cur >= norm125Ms() + 3 * HOUR && !notifiedMilestones.m150) { notifiedMilestones.m150 = true; level = 3; }
    if (level) fireMilestone(level);
}

/* ============================ COUNT-UP ============================ */
function countUp(el) {
    const target = +el.dataset.v || 0, fmt = el.dataset.fmt;
    const f = v => fmt === "hm" ? durHM(v) : Math.round(v) + (fmt === "pct" ? "%" : "");
    if (reduceMotion() || !target) { el.textContent = f(target); return; }
    const t0 = performance.now(), D = 1000;
    (function s(t) {
        const k = Math.min(1, (t - t0) / D), e = 1 - Math.pow(1 - k, 3);
        el.textContent = f(target * e);
        if (k < 1) requestAnimationFrame(s);
    })(t0);
}
function runCountUps(root) { root.querySelectorAll("[data-v]").forEach(countUp); }

/* ============================ RENDER ============================ */
function render() {
    const run = startTs !== null;
    document.body.classList.toggle("running", run);
    const toggleBtn = $("toggle");
    if (toggleBtn) {
        toggleBtn.textContent = run ? "Стоп" : "Старт";
        toggleBtn.classList.toggle("run", run);
    }
    const clockEl = $("clock");
    if (clockEl) clockEl.classList.toggle("hidden-timer", !run);
    if ($("since")) $("since").textContent = run ? "Начато в " + tm(startTs) : "Нажмите, чтобы начать";
    if ($("clock")) $("clock").textContent = dur(run ? Date.now() - startTs : 0);
    if ($("stl")) $("stl").textContent = run ? "Начало" : "Начать с";
    const stInput = $("st");
    if (stInput && document.activeElement !== stInput) {
        stInput.value = run ? tmv(startTs) : (stInput.value || "");
    }
    if ($("clr")) $("clr").hidden = run || !stInput?.value;

    const today = dt(Date.now());
    tsumLog = log.filter(r => dayKey(r.start) === today).reduce((a, r) => noWork(r) ? a : a + (r.end - r.start), 0);
    const cur = tsumLog + (run ? Date.now() - startTs : 0);
    paintLive(cur);
    paintLegend();
    paintRingMarker();
    renderTimeline();
    renderWeekStrip();
    if (run) {
        if (milestoneFor !== startTs) { syncMilestones(cur); milestoneFor = startTs; }
    } else {
        milestoneFor = undefined;
    }
    syncLoop();

    const y = calCurrentDate.getFullYear(), m = calCurrentDate.getMonth();
    if ($("hist-month-label")) $("hist-month-label").textContent = MONTH_NAMES[m] + " " + y;

    const { start: mStart, end: mEnd } = monthBounds(y, m);
    const monthLog = log.filter(r => r.start >= mStart && r.start <= mEnd);

    const mMs = monthLog.reduce((a, r) => noWork(r) ? a : a + (r.end - r.start), 0);
    const mNormMs = settings.monthlyNorm * HOUR;
    const pct = Math.min(100, Math.round(mMs / mNormMs * 100));
    if ($("month-sum")) {
        $("month-sum").innerHTML =
            `Месяц (${MONTH_NAMES[m]}): <b><span data-v="${mMs}" data-fmt="hm">${durHM(mMs)}</span> ч</b> из <b>${settings.monthlyNorm} ч</b> ` +
            (mMs < mNormMs ? `— осталось <b>${durHours(mNormMs - mMs)}</b>` : `— норма выполнена 🎉`) +
            `<div class="mbar"><i style="width:${pct}%"></i></div>`;
    }

    const list = monthLog.slice().sort((a, b) => a.start - b.start);
    const totalMs = list.reduce((a, r) => noWork(r) ? a : a + (r.end - r.start), 0);
    if ($("cnt")) $("cnt").textContent = list.length ? "Записей за месяц: " + list.length : "";
    if ($("total")) $("total").textContent = list.length ? "Итого за месяц: " + dur(totalMs) : "";
    if ($("clear")) $("clear").hidden = !log.length;
    if ($("empty")) $("empty").innerHTML = list.length ? "" : '<div class="empty-ico">🗓️</div>За выбранный месяц записей нет.';

    renderDayChart(y, m, list.length > 0);

    const rows = $("rows");
    if (rows) {
        rows.innerHTML = "";
        const cc = calc();
        const T = { d: 0, a: 0, b: 0, c: 0 };
        list.forEach((r, i) => {
            const c = cc[r.id] || { d: r.end - r.start, a: 0, b: 0, c: 0 };
            T.d += c.d; T.a += c.a; T.b += c.b; T.c += c.c;
            const tr = document.createElement("tr");
            tr.className = "row-" + (r.type || "work");
            tr.style.setProperty("--i", Math.min(i, 18));
            let startText = tm(r.start);
            let endText = tm(r.end);
            if (r.type === "off") { startText = "🌴 Выходной"; endText = "—"; }
            else if (r.type === "sick") { startText = "🏥 Больничный"; endText = "—"; }
            else if (r.type === "holiday") { startText = "🎉 Праздник"; endText = durHM(r.end - r.start); }
            const vals = [i + 1, dt(r.start), startText, endText, dur(c.d), z(c.a), z(c.b), z(c.c)];
            vals.forEach((v, k) => {
                const td = document.createElement("td");
                td.textContent = v;
                if (k === 4) td.className = "du";
                if (k === 5) td.className = "c100";
                if (k === 6) td.className = "c125";
                if (k === 7) td.className = "c150";
                tr.appendChild(td);
            });
            const td = document.createElement("td");
            td.className = "row-btns";
            const bEdit = document.createElement("button");
            bEdit.className = "edit"; bEdit.textContent = "✎"; bEdit.title = "Редактировать";
            bEdit.onclick = () => openEdit(r.id);
            const bDel = document.createElement("button");
            bDel.className = "del"; bDel.textContent = "×"; bDel.title = "Удалить";
            bDel.onclick = () => {
                if (!confirm("Удалить запись " + dt(r.start) + " " + tm(r.start) + "—" + tm(r.end) + "?")) return;
                log = log.filter(x => x.id !== r.id);
                save(); render(); toast("Запись удалена");
            };
            td.appendChild(bEdit); td.appendChild(bDel);
            tr.appendChild(td);
            rows.appendChild(tr);
        });
        const ft = $("foot");
        if (ft) {
            ft.innerHTML = "";
            if (list.length) {
                const tr = document.createElement("tr");
                ["", "Итого", "", "", dur(T.d), z(T.a), z(T.b), z(T.c), ""].forEach(v => {
                    const td = document.createElement("td");
                    td.textContent = v;
                    tr.appendChild(td);
                });
                ft.appendChild(tr);
            }
        }
    }
    const a = $("a-screen");
    if (a && !a.hidden) renderActivityView();
    const hs = $("h-screen");
    if (hs && !hs.hidden && fx() && $("month-sum")) runCountUps($("month-sum"));
}

/* ============================ HISTORY CHART ============================ */
function renderDayChart(y, m, hasRecords) {
    const box = $("day-chart");
    if (!box) return;
    box.hidden = !hasRecords || !fx();
    if (!hasRecords || !fx()) { box.innerHTML = ""; return; }
    const lastDay = new Date(y, m + 1, 0).getDate();
    const perDay = perDayMap(y, m);
    const types = {};
    log.forEach(r => {
        const d = new Date(r.start);
        if (d.getFullYear() === y && d.getMonth() === m && (r.type === "off" || r.type === "sick" || r.type === "holiday")) {
            types[d.getDate()] = r.type;
        }
    });
    const T1 = normMs(), T2 = norm125Ms();
    const maxMs = Math.max(T2 * 1.1, ...Object.values(perDay));
    let bars = "", xs = "";
    for (let d = 1; d <= lastDay; d++) {
        const ms = perDay[d] || 0;
        const t = types[d];
        let cls = ms ? (ms >= T2 ? "r" : ms >= T1 ? "g" : "a") : "";
        if (t === "holiday") cls = "hol";
        const h = ms ? Math.max(4, ms / maxMs * 100) : 0;
        const ico = !ms && t === "off" ? "🌴" : !ms && t === "sick" ? "🏥" : "";
        bars += `<div class="bar-col" data-d="${d}" data-ms="${ms}">` +
            (ms ? `<div class="bar-fill ${cls}" style="--h:${h}%;--i:${d}"></div>` : "") +
            (ico ? `<span class="bar-ico">${ico}</span>` : "") + `</div>`;
        xs += `<span>${d === 1 || d % 5 === 0 ? d : ""}</span>`;
    }
    box.innerHTML =
        `<div class="chart-head"><span class="chart-title">Часы по дням</span>` +
        `<span class="chart-readout" id="chart-readout">Нажмите на столбец</span></div>` +
        `<div class="bars">${bars}<div class="norm-line" style="--norm:${T1 / maxMs * 100}%" data-l="норма ${settings.dailyNorm} ч"></div></div>` +
        `<div class="bar-xs">${xs}</div>`;
}

/* ============================ ACTIVITY VIEWS ============================ */
function renderActivityView() {
    const container = $("activity-view-container");
    if (!container || reorderBusy) return;
    container.innerHTML = '<div id="act-stats"></div><div id="act-main"></div><div id="act-trend"></div><div id="act-insights"></div>';
    applyOrder("activity-view-container");
    if (fx()) renderStats($("act-stats"));
    const main = $("act-main");
    const style = settings.activityStyle || "calendar";
    if (style === "heatmap") renderHeatmapView(main);
    else if (style === "cards") renderCardsView(main);
    else if (style === "donut") renderDonutView(main);
    else renderCalendarView(main);
    if (fx()) { renderTrend($("act-trend")); renderInsights($("act-insights")); }
    runCountUps(container);
}

function dayClass(ms) {
    const T1 = normMs(), T2 = norm125Ms();
    if (!ms) return "h0";
    if (ms >= T2) return "h4";
    if (ms >= T1) return "h3";
    return "h1";
}
function bindMonthNav(prev, next) {
    if ($(prev)) $(prev).onclick = () => { calCurrentDate.setDate(1); calCurrentDate.setMonth(calCurrentDate.getMonth() - 1); render(); };
    if ($(next)) $(next).onclick = () => { calCurrentDate.setDate(1); calCurrentDate.setMonth(calCurrentDate.getMonth() + 1); render(); };
}
function monthHead(prev, next, y, m) {
    return `<div class="act-head">
        <button class="icon-btn" id="${prev}" title="Предыдущий месяц">◄</button>
        <div class="act-title">${MONTH_NAMES[m]} ${y}</div>
        <button class="icon-btn" id="${next}" title="Следующий месяц">►</button>
      </div>`;
}

function streakDays() {
    const T1 = normMs(), per = {}, ts = {};
    log.forEach(r => {
        if (noWork(r)) return;
        const k = dayKey(r.start);
        per[k] = (per[k] || 0) + (r.end - r.start);
        ts[k] = new Date(r.start).setHours(0, 0, 0, 0);
    });
    const keys = Object.keys(per).sort((x, y) => ts[y] - ts[x]);
    const today = dt(Date.now());
    let n = 0;
    for (const k of keys) {
        if (k === today && per[k] < T1) continue;
        if (per[k] >= T1) n++; else break;
    }
    return n;
}

function renderStats(box) {
    const y = calCurrentDate.getFullYear(), m = calCurrentDate.getMonth();
    const { start, end } = monthBounds(y, m);
    const mLog = log.filter(r => r.start >= start && r.start <= end);
    const cc = calc();
    let tot = 0, over = 0;
    mLog.forEach(r => { const c = cc[r.id]; if (c) { tot += c.d; over += c.b + c.c; } });
    const perDay = perDayMap(y, m);
    const vals = Object.values(perDay).filter(v => v > 0);
    const days = vals.length;
    const avg = days ? tot / days : 0;
    const best = vals.length ? Math.max(...vals) : 0;
    const mNorm = settings.monthlyNorm * HOUR;
    const pct = Math.min(100, Math.round(tot / mNorm * 100));
    const streak = streakDays();
    box.innerHTML = `<div class="stat-grid">
      <div class="stat-tile wide" style="--i:0">
        <div class="st-main">
          <div class="st-lbl">Отработано за месяц</div>
          <div class="st-val" data-v="${tot}" data-fmt="hm">00:00</div>
          <div class="st-sub">из ${settings.monthlyNorm} ч</div>
        </div>
        <div class="st-ring">
          <svg viewBox="0 0 80 80"><circle cx="40" cy="40" r="33" pathLength="100" class="bg"/><circle cx="40" cy="40" r="33" pathLength="100" class="fg" stroke-dasharray="${pct} ${100 - pct}"/></svg>
          <span data-v="${pct}" data-fmt="pct">0%</span>
        </div>
      </div>
      <div class="stat-tile" style="--i:1"><div class="st-lbl">Рабочих дней</div><div class="st-val" data-v="${days}" data-fmt="int">0</div></div>
      <div class="stat-tile" style="--i:2"><div class="st-lbl">В среднем за день</div><div class="st-val" data-v="${avg}" data-fmt="hm">00:00</div></div>
      <div class="stat-tile" style="--i:3"><div class="st-lbl">Переработка</div><div class="st-val warn" data-v="${over}" data-fmt="hm">00:00</div><div class="st-sub">сверх нормы дня</div></div>
      <div class="stat-tile" style="--i:4"><div class="st-lbl">Самый длинный день</div><div class="st-val" data-v="${best}" data-fmt="hm">00:00</div></div>
      <div class="stat-tile wide streak" style="--i:5">
        <div class="st-main"><div class="st-lbl">Серия: дней с выполненной нормой подряд</div><div class="st-val" data-v="${streak}" data-fmt="int">0</div></div>
        <span class="flame">${streak > 0 ? "🔥" : "💤"}</span>
      </div>
    </div>`;
}

function renderTrend(box) {
    const y = calCurrentDate.getFullYear(), m = calCurrentDate.getMonth();
    const lastDay = new Date(y, m + 1, 0).getDate();
    const perDay = perDayMap(y, m);
    const now = new Date();
    const cur = now.getFullYear() === y && now.getMonth() === m;
    const future = y > now.getFullYear() || (y === now.getFullYear() && m > now.getMonth());
    const upto = future ? 0 : cur ? now.getDate() : lastDay;
    const normH = settings.monthlyNorm;
    const cum = [0];
    let s = 0;
    for (let d = 1; d <= upto; d++) { s += (perDay[d] || 0) / HOUR; cum.push(s); }
    const maxH = Math.max(normH, s) * 1.08 || 1;
    const W = 300, H = 140, pl = 30, pr = 12, pt = 12, pb = 22;
    const X = d => pl + d / lastDay * (W - pl - pr);
    const Y = h => H - pb - h / maxH * (H - pt - pb);
    const pts = cum.map((h, d) => [X(d), Y(h)]);
    const line = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
    const last = pts[pts.length - 1];
    const area = line + ` L${last[0].toFixed(1)} ${Y(0)} L${X(0)} ${Y(0)} Z`;
    const grid = [0, .5, 1].map(f => {
        const h = normH * f;
        return `<line class="tr-grid" x1="${pl}" x2="${W - pr}" y1="${Y(h)}" y2="${Y(h)}"/><text class="tr-txt" x="${pl - 5}" y="${Y(h) + 3}" text-anchor="end">${Math.round(h)}</text>`;
    }).join("");
    const xl = [1, 10, 20, lastDay].filter((v, i, a) => a.indexOf(v) === i)
        .map(d => `<text class="tr-txt" x="${X(d)}" y="${H - 6}" text-anchor="middle">${d}</text>`).join("");
    box.innerHTML = `<div class="act-card chart-like">
      <div class="chart-head"><span class="chart-title">Накопление часов</span>
      <span class="chart-readout"><b>${s.toFixed(1)}</b> из ${normH} ч</span></div>
      <svg class="trend-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="График накопления часов за месяц">
        <defs>
          <linearGradient id="trGrad" x1="0" x2="1"><stop offset="0" stop-color="#2fa36a"/><stop offset="1" stop-color="#00ffcc"/></linearGradient>
          <linearGradient id="trFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#00ffcc" stop-opacity=".30"/><stop offset="1" stop-color="#00ffcc" stop-opacity="0"/></linearGradient>
        </defs>
        ${grid}${xl}
        <line class="tr-pace" x1="${X(0)}" y1="${Y(0)}" x2="${X(lastDay)}" y2="${Y(normH)}"/>
        ${upto > 0 ? `<path class="tr-area" d="${area}"/><path class="tr-line" pathLength="1" d="${line}"/><circle class="tr-dot" cx="${last[0]}" cy="${last[1]}" r="4"/>` : ""}
      </svg>
      <div class="heat-legend" style="margin-top:6px"><span>━ накоплено</span><span>┅ ровный темп к норме месяца</span></div>
    </div>`;
}

function renderInsights(box) {
    const y = calCurrentDate.getFullYear(), m = calCurrentDate.getMonth();
    const { start, end } = monthBounds(y, m);
    const startSun = settings.firstDayOfWeek === 0;
    const order = startSun ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 0];
    const names = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
    const perDay = perDayMap(y, m);
    const sum = Array(7).fill(0), cnt = Array(7).fill(0);
    Object.keys(perDay).forEach(d => {
        const wd = new Date(y, m, +d).getDay();
        sum[wd] += perDay[d]; cnt[wd]++;
    });
    const avg = sum.map((v, i) => cnt[i] ? v / cnt[i] : 0);
    const maxAvg = Math.max(...avg);
    let html = "";
    if (maxAvg > 0) {
        const bestWd = avg.indexOf(maxAvg);
        html += `<div class="act-card insight-card"><div class="chart-head"><span class="chart-title">Среднее по дням недели</span><span class="chart-readout">дольше всего: <b>${names[bestWd]}</b></span></div>` +
            order.map((wd, i) => `<div class="wd-row${wd === bestWd ? " best" : ""}"><span class="wd-name">${names[wd]}</span><span class="wd-track"><i class="wd-fill" style="width:${avg[wd] / maxAvg * 100}%;--i:${i}"></i></span><span class="wd-val">${avg[wd] ? durHM(avg[wd]) : "–"}</span></div>`).join("") +
            `</div>`;
    }
    const byHour = Array(24).fill(0);
    log.forEach(r => {
        if (r.type && r.type !== "work") return;
        if (r.start < start || r.start > end) return;
        byHour[new Date(r.start).getHours()]++;
    });
    const total = byHour.reduce((a, v) => a + v, 0);
    if (total > 0) {
        const used = byHour.map((v, i) => v ? i : -1).filter(i => i >= 0);
        let lo = Math.min(...used), hi = Math.max(...used);
        while (hi - lo < 5 && (lo > 0 || hi < 23)) { if (lo > 0) lo--; if (hi - lo < 5 && hi < 23) hi++; }
        const mx = Math.max(...byHour), top = byHour.indexOf(mx);
        let bars = "", xs = "";
        for (let h = lo; h <= hi; h++) {
            const v = byHour[h];
            bars += `<div class="sh-col" title="${p2(h)}:00 — ${v}">${v ? `<i class="sh-bar${h === top ? " top" : ""}" style="--h:${Math.max(8, v / mx * 100)}%;--i:${h - lo}"></i>` : ""}</div>`;
            xs += `<span>${p2(h)}</span>`;
        }
        html += `<div class="act-card insight-card"><div class="chart-head"><span class="chart-title">Во сколько вы начинаете</span><span class="chart-readout">чаще всего в <b>${p2(top)}:00</b></span></div>` +
            `<div class="sh-bars">${bars}</div><div class="sh-xs">${xs}</div></div>`;
    }
    box.innerHTML = html;
}

function renderTimeline() {
    const box = $("dp-timeline");
    if (!box) return;
    if (!fx()) { box.innerHTML = ""; return; }
    const now = new Date();
    const d0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const d1 = d0 + 864e5;
    let segs = "";
    log.forEach(r => {
        if (noWork(r)) return;
        const s = Math.max(r.start, d0), e = Math.min(r.end, d1);
        if (e <= s) return;
        segs += `<i class="tl-seg" style="left:${(s - d0) / 864e5 * 100}%;width:${Math.max(.5, (e - s) / 864e5 * 100)}%"></i>`;
    });
    box.innerHTML = `<div class="tl-title">Сегодня по часам</div>` +
        `<div class="tl-track">${segs}<i class="tl-seg run" id="tl-run" hidden></i><b class="tl-now" id="tl-now"></b></div>` +
        `<div class="tl-labels"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>`;
    paintTimelineLive();
}
function paintTimelineLive() {
    const run = $("tl-run"), nowEl = $("tl-now");
    if (!nowEl || !run) return;
    const now = Date.now();
    const n = new Date(now);
    const d0 = new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime();
    nowEl.style.left = ((now - d0) / 864e5 * 100) + "%";
    if (startTs !== null) {
        const s = Math.max(startTs, d0);
        run.hidden = false;
        run.style.left = ((s - d0) / 864e5 * 100) + "%";
        run.style.width = Math.max(.5, (now - s) / 864e5 * 100) + "%";
    } else run.hidden = true;
}

function renderWeekStrip() {
    const box = $("week-strip");
    if (!box) return;
    if (!fx()) { box.innerHTML = ""; return; }
    const names = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
    const now = new Date();
    const days = [];
    for (let i = 6; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        const key = dt(d.getTime());
        let ms = log.filter(r => !noWork(r) && dayKey(r.start) === key).reduce((a, r) => a + (r.end - r.start), 0);
        if (i === 0 && startTs !== null) ms += Math.max(0, Date.now() - startTs);
        days.push({ d, ms, today: i === 0 });
    }
    const T1 = normMs();
    const max = Math.max(T1 * 1.15, ...days.map(x => x.ms));
    const total = days.reduce((a, x) => a + x.ms, 0);
    box.innerHTML = `<div class="chart-head"><span class="chart-title">Последние 7 дней</span><span class="chart-readout"><b>${durHM(total)}</b> всего</span></div>` +
        `<div class="ws-bars">` + days.map((x, i) => {
            const h = x.ms ? Math.max(5, x.ms / max * 100) : 0;
            const cls = x.ms >= norm125Ms() ? "r" : x.ms >= T1 ? "g" : "a";
            return `<div class="ws-col${x.today ? " today" : ""}"><div class="ws-plot">` +
                (x.ms ? `<i class="ws-bar ${cls}" style="--h:${h}%;--i:${i}"></i><span class="ws-val" style="--h:${h}%">${durHM(x.ms)}</span>` : "") +
                `</div><span class="ws-day">${names[x.d.getDay()]}</span></div>`;
        }).join("") + `</div>`;
}

function paintRingMarker() {
    const l = $("rm1");
    if (!l) return;
    const a = normMs() / norm125Ms() * Math.PI * 2;
    l.setAttribute("x1", (100 + 82 * Math.cos(a)).toFixed(2));
    l.setAttribute("y1", (100 + 82 * Math.sin(a)).toFixed(2));
    l.setAttribute("x2", (100 + 98 * Math.cos(a)).toFixed(2));
    l.setAttribute("y2", (100 + 98 * Math.sin(a)).toFixed(2));
}
function tickClock() {
    const c = $("clock");
    if (!c || reduceMotion()) return;
    c.classList.remove("tick"); void c.offsetWidth; c.classList.add("tick");
}
function setupFx() {
    const SPOT = ".stat-tile, .act-card, .chart-card, .day-progress, .week-card";
    const light = (e, lit) => {
        if (!fx()) return;
        const c = e.target.closest && e.target.closest(SPOT);
        if (!c) return;
        const r = c.getBoundingClientRect();
        c.style.setProperty("--mx", (e.clientX - r.left) + "px");
        c.style.setProperty("--my", (e.clientY - r.top) + "px");
        if (lit) { c.classList.add("lit"); setTimeout(() => c.classList.remove("lit"), 700); }
    };
    document.addEventListener("pointermove", e => light(e, false), { passive: true });
    document.addEventListener("pointerdown", e => light(e, true), { passive: true });

    const ts = $("t-screen"), rw = $("ringwrap");
    if (ts && rw) {
        ts.addEventListener("pointermove", e => {
            if (!fx() || e.pointerType !== "mouse" || reduceMotion() || reorderBusy) return;
            const r = rw.getBoundingClientRect();
            const dx = (e.clientX - (r.left + r.width / 2)) / (window.innerWidth / 2);
            const dy = (e.clientY - (r.top + r.height / 2)) / (window.innerHeight / 2);
            rw.style.transform = `perspective(700px) rotateY(${(dx * 9).toFixed(2)}deg) rotateX(${(-dy * 9).toFixed(2)}deg)`;
        });
        ts.addEventListener("pointerleave", () => { rw.style.transform = ""; });
    }
}

function renderCalendarView(container) {
    const year = calCurrentDate.getFullYear();
    const month = calCurrentDate.getMonth();
    const startSun = settings.firstDayOfWeek === 0;
    const weekdaysHtml = startSun
        ? `<span>Вс</span><span>Пн</span><span>Вт</span><span>Ср</span><span>Чт</span><span>Пт</span><span>Сб</span>`
        : `<span>Пн</span><span>Вт</span><span>Ср</span><span>Чт</span><span>Пт</span><span>Сб</span><span>Вс</span>`;

    container.innerHTML = `
    <div class="act-card">
      ${monthHead("cal-prev", "cal-next", year, month)}
      <div class="cal-weekdays">${weekdaysHtml}</div>
      <div class="cal-grid" id="cal-grid"></div>
      <div class="heat-legend">
        <span><i class="heat-cell h0"></i>0 ч</span>
        <span><i class="heat-cell h1"></i>Недоработка</span>
        <span><i class="heat-cell h3"></i>100% норма</span>
        <span><i class="heat-cell h4"></i>Переработка</span>
      </div>
    </div>`;
    bindMonthNav("cal-prev", "cal-next");

    const grid = $("cal-grid");
    const lastDay = new Date(year, month + 1, 0);
    const firstDow = startSun ? new Date(year, month, 1).getDay() : (new Date(year, month, 1).getDay() + 6) % 7;
    const perDay = perDayMap(year, month);
    const types = {};
    log.forEach(r => {
        const d = new Date(r.start);
        if (d.getFullYear() === year && d.getMonth() === month && r.type && r.type !== "work") types[d.getDate()] = r.type;
    });
    const todayStr = dt(Date.now());

    for (let i = 0; i < firstDow; i++) {
        const div = document.createElement("div");
        div.className = "cal-day empty";
        grid.appendChild(div);
    }
    for (let d = 1; d <= lastDay.getDate(); d++) {
        const ms = perDay[d] || 0;
        const t = types[d];
        const div = document.createElement("div");
        div.className = "cal-day " + (t === "holiday" ? "hol" : dayClass(ms));
        div.style.setProperty("--i", d);
        const ts = new Date(year, month, d).getTime();
        if (dt(ts) === todayStr) div.classList.add("today");
        const ico = t === "off" ? "🌴" : t === "sick" ? "🏥" : t === "holiday" ? "🎉" : "";
        div.innerHTML = `<span class="num">${d}</span>` +
            (ms ? `<span class="val">${durHM(ms)}</span><span class="cal-dot"></span>` : ico ? `<span class="ico">${ico}</span>` : "");
        div.title = dt(ts) + " · " + (ms ? durHM(ms) : t ? TYPE_LABEL[t] : "нет записей");
        grid.appendChild(div);
    }
}

function renderHeatmapView(container) {
    const year = calCurrentDate.getFullYear();
    const month = calCurrentDate.getMonth();
    const perDay = perDayMap(year, month);
    const lastDay = new Date(year, month + 1, 0).getDate();
    const startSun = settings.firstDayOfWeek === 0;
    const firstDow = startSun ? new Date(year, month, 1).getDay() : (new Date(year, month, 1).getDay() + 6) % 7;
    const weeks = Math.ceil((firstDow + lastDay) / 7);
    const todayStr = dt(Date.now());
    const T1 = normMs(), T2 = norm125Ms();
    const dayNames = startSun ? ["Вс","Пн","Вт","Ср","Чт","Пт","Сб"] : ["Пн","Вт","Ср","Чт","Пт","Сб","Вс"];

    const cells = [];
    for (let i = 0; i < firstDow; i++) cells.push({ empty: true });
    for (let d = 1; d <= lastDay; d++) cells.push({ day: d, ms: perDay[d] || 0 });
    while (cells.length < weeks * 7) cells.push({ empty: true });

    const cellClass = ms => {
        if (!ms) return "h0";
        if (ms >= T2 + 3 * HOUR) return "h5";
        if (ms >= T2) return "h4";
        if (ms >= T1) return "h3";
        if (ms >= T1 * 0.6) return "h2";
        return "h1";
    };

    let html = `<div class="act-card">${monthHead("hm-prev", "hm-next", year, month)}
    <div class="heat-wrap">
      <div class="heat-days">${dayNames.map(n => `<span>${n}</span>`).join("")}</div>
      <div class="heat-grid" style="--cols:${weeks}">`;
    cells.forEach((c, idx) => {
        if (c.empty) { html += `<div style="visibility:hidden"></div>`; return; }
        const ts = new Date(year, month, c.day).getTime();
        const isToday = dt(ts) === todayStr ? " today" : "";
        html += `<div class="heat-cell ${cellClass(c.ms)}${isToday}" style="--i:${idx}" title="${dt(ts)} · ${c.ms ? durHM(c.ms) : "0 ч"}">${c.day}</div>`;
    });
    html += `</div></div>
    <div class="heat-legend">
      <span><i class="heat-cell h0"></i>0</span>
      <span><i class="heat-cell h1"></i>&lt;60%</span>
      <span><i class="heat-cell h2"></i>60–99%</span>
      <span><i class="heat-cell h3"></i>100%</span>
      <span><i class="heat-cell h4"></i>125%</span>
      <span><i class="heat-cell h5"></i>&gt;150%</span>
    </div></div>`;
    container.innerHTML = html;
    bindMonthNav("hm-prev", "hm-next");
}

function renderCardsView(container) {
    const year = calCurrentDate.getFullYear();
    const month = calCurrentDate.getMonth();
    const perDay = perDayMap(year, month);
    const lastDay = new Date(year, month + 1, 0).getDate();
    const startSun = settings.firstDayOfWeek === 0;
    const dayNames = startSun ? ["Вс","Пн","Вт","Ср","Чт","Пт","Сб"] : ["Пн","Вт","Ср","Чт","Пт","Сб","Вс"];
    const T1 = normMs(), T2 = norm125Ms();
    const todayStr = dt(Date.now());

    const weeks = [];
    let curWeek = { days: [], sum: 0 };
    const firstDow = startSun ? new Date(year, month, 1).getDay() : (new Date(year, month, 1).getDay() + 6) % 7;
    for (let i = 0; i < firstDow; i++) curWeek.days.push({ empty: true });
    for (let d = 1; d <= lastDay; d++) {
        const ms = perDay[d] || 0;
        curWeek.days.push({ day: d, ms });
        curWeek.sum += ms;
        if (curWeek.days.length === 7) { weeks.push(curWeek); curWeek = { days: [], sum: 0 }; }
    }
    if (curWeek.days.length) {
        while (curWeek.days.length < 7) curWeek.days.push({ empty: true });
        weeks.push(curWeek);
    }

    let html = `<div class="act-card">${monthHead("cd-prev", "cd-next", year, month)}<div class="weeks-container">`;
    weeks.forEach((w, wi) => {
        const weekNorm = T1 * 5;
        const pct = Math.min(100, Math.round(w.sum / weekNorm * 100));
        html += `<div class="week-card" style="--i:${wi}">
      <div class="week-head"><span>Неделя ${wi + 1}</span><span>${durHM(w.sum)} / ${durHM(weekNorm)}</span></div>
      <div class="week-bar"><i style="width:${pct}%;--i:${wi}"></i></div>
      <div class="week-days-row">`;
        w.days.forEach((d, di) => {
            if (d.empty) {
                html += `<div class="week-day-item" style="opacity:.3"><span class="w-name">${dayNames[di]}</span><span class="w-val">–</span></div>`;
            } else {
                const ts = new Date(year, month, d.day).getTime();
                const cls = (d.ms ? "has-work" : "") + (dt(ts) === todayStr ? " today" : "");
                const h = Math.min(100, d.ms / T2 * 100);
                html += `<div class="week-day-item ${cls}" style="--h:${h}%" title="${dt(ts)}">
          <span class="w-name">${dayNames[di]}</span>
          <span class="w-val">${d.ms ? durHM(d.ms) : "–"}</span>
        </div>`;
            }
        });
        html += `</div></div>`;
    });
    html += `</div></div>`;
    container.innerHTML = html;
    bindMonthNav("cd-prev", "cd-next");
}

function renderDonutView(container) {
    const year = calCurrentDate.getFullYear();
    const month = calCurrentDate.getMonth();
    const { start, end } = monthBounds(year, month);
    const cc = calc();
    let a = 0, b = 0, c = 0, d = 0;
    log.filter(r => r.start >= start && r.start <= end).forEach(r => {
        const x = cc[r.id];
        if (x) { a += x.a; b += x.b; c += x.c; d += x.d; }
    });
    const total = a + b + c;
    const R = 70, circ = 2 * Math.PI * R;
    const seg = v => total ? circ * (v / total) : 0;
    const s1 = seg(a), s2 = seg(b), s3 = seg(c);
    const pc = v => total ? Math.round(v / total * 100) : 0;
    const arc = (cls, color, len, off) => len > 0
        ? `<circle class="dseg ${cls}" cx="85" cy="85" r="${R}" stroke="${color}" stroke-dasharray="${len} ${circ - len}" stroke-dashoffset="${-off}"/>` : "";

    container.innerHTML = `
    <div class="act-card">
      ${monthHead("dn-prev", "dn-next", year, month)}
      <div class="donut-wrap">
        <div class="donut-chart-box">
          <svg viewBox="0 0 170 170">
            <circle cx="85" cy="85" r="${R}" fill="none" stroke="var(--line)" stroke-width="18" opacity=".45"/>
            ${arc("s1", "var(--go2)", s1, 0)}${arc("s2", "var(--acc)", s2, s1)}${arc("s3", "var(--stop)", s3, s1 + s2)}
          </svg>
          <div class="donut-center">
            <div class="donut-center-val" data-v="${d}" data-fmt="hm">00:00</div>
            <div class="donut-center-lbl">за месяц</div>
          </div>
        </div>
        <div class="donut-stats-grid">
          <div class="donut-stat-item" style="--i:0;--c:var(--go2)"><div class="d-lbl">100%</div><div class="d-val" style="color:var(--go2)">${durHM(a)}</div><div class="d-pct">${pc(a)}%</div></div>
          <div class="donut-stat-item" style="--i:1;--c:var(--acc)"><div class="d-lbl">125%</div><div class="d-val" style="color:var(--acc)">${durHM(b)}</div><div class="d-pct">${pc(b)}%</div></div>
          <div class="donut-stat-item" style="--i:2;--c:var(--stop)"><div class="d-lbl">150%</div><div class="d-val" style="color:var(--stop)">${durHM(c)}</div><div class="d-pct">${pc(c)}%</div></div>
        </div>
      </div>
    </div>`;
    bindMonthNav("dn-prev", "dn-next");
}

/* ============================ EDIT ============================ */
function openEdit(id) {
    const r = log.find(x => x.id === id);
    if (!r) return;
    editingId = id;
    $("edit-type").value = r.type || "work";
    $("edit-start").value = tmv(r.start);
    $("edit-end").value = tmv(r.end);
    $("edit-modal").hidden = false;
}
function closeEdit() { $("edit-modal").hidden = true; editingId = null; }

function saveEdit() {
    const r = log.find(x => x.id === editingId);
    if (!r) return closeEdit();
    const t = $("edit-type").value;
    const sv = $("edit-start").value, ev = $("edit-end").value;
    const base = new Date(r.start);
    const y = base.getFullYear(), mo = base.getMonth(), da = base.getDate();
    let st, en;
    if (t === "work" || t === "holiday") {
        if (!sv || !ev) { alert("Введите начало и конец"); return; }
        st = new Date(y, mo, da, +sv.slice(0,2), +sv.slice(3,5)).getTime();
        en = new Date(y, mo, da, +ev.slice(0,2), +ev.slice(3,5)).getTime();
        if (en <= st) en += 864e5;
    } else {
        st = new Date(y, mo, da, 8, 0, 0).getTime();
        en = st;
    }
    r.type = t; r.start = st; r.end = en;
    log.sort((x, y2) => x.start - y2.start);
    save(); closeEdit(); render(); toast("Запись обновлена");
}

/* ============================ MANUAL ============================ */
function previewManual() {
    const d = $("md")?.value;
    const type = $("m-type")?.value || "work";
    if (!d) { $("add").disabled = true; return; }
    const [y, mo, da] = d.split("-").map(Number);
    if (type !== "work") {
        const durVal = type === "holiday" ? normMs() : 0;
        $("pv").innerHTML = `Тип: <b>${TYPE_LABEL[type]}</b><br>Длительность: <b>${durHM(durVal)}</b>`;
        $("add").disabled = false;
        return;
    }
    const a = $("ms")?.value, b = $("me")?.value;
    if (!a || !b) {
        $("pv").textContent = "Введите начало и конец";
        $("add").disabled = true;
        return;
    }
    const st = new Date(y, mo - 1, da, +a.slice(0,2), +a.slice(3,5)).getTime();
    let en = new Date(y, mo - 1, da, +b.slice(0,2), +b.slice(3,5)).getTime();
    if (en <= st) en += 864e5;
    const saved = log;
    log = log.concat([{ id: "__preview", start: st, end: en, type: "work" }]);
    const c = calc()["__preview"] || { a: 0, b: 0, c: 0 };
    log = saved;
    $("pv").innerHTML = `Длительность: <b>${dur(en - st)}</b><br>` +
        `<span style="font-size:12px">100%: ${z(c.a)} · 125%: ${z(c.b)} · 150%: ${z(c.c)}</span>`;
    $("add").disabled = false;
}

/* ============================ EXPORT / IMPORT ============================ */
function fillExportMonths() {
    const sel = $("exp-month-select");
    if (!sel) return;
    sel.innerHTML = "";
    const set = new Set();
    log.forEach(r => {
        const d = new Date(r.start);
        set.add(d.getFullYear() + "-" + (d.getMonth() + 1));
    });
    const now = new Date();
    set.add(now.getFullYear() + "-" + (now.getMonth() + 1));
    set.add(calCurrentDate.getFullYear() + "-" + (calCurrentDate.getMonth() + 1));
    const list = [...set].map(s => {
        const [y, m] = s.split("-").map(Number);
        return { y, m: m - 1 };
    }).sort((a, b) => (b.y - a.y) || (b.m - a.m));
    list.forEach(({ y, m }) => {
        const opt = document.createElement("option");
        opt.value = y + "-" + m;
        opt.textContent = MONTH_NAMES[m] + " " + y;
        if (y === calCurrentDate.getFullYear() && m === calCurrentDate.getMonth()) opt.selected = true;
        sel.appendChild(opt);
    });
}
function getExportRange() {
    const sel = $("exp-month-select");
    let y, m;
    if (sel && sel.value) {
        const parts = sel.value.split("-").map(Number);
        y = parts[0]; m = parts[1];
    } else {
        y = calCurrentDate.getFullYear(); m = calCurrentDate.getMonth();
    }
    return { y, m, ...monthBounds(y, m) };
}
function exportPDF() {
    const { y, m, start, end } = getExportRange();
    const list = log.filter(r => r.start >= start && r.start <= end).sort((a, b) => a.start - b.start);
    if (!list.length) { alert("Нет записей за выбранный период"); return; }
    const cc = calc();
    let totalD = 0, totalA = 0, totalB = 0, totalC = 0;
    const rowsHtml = list.map((r, i) => {
        const c = cc[r.id] || { d: 0, a: 0, b: 0, c: 0 };
        totalD += c.d; totalA += c.a; totalB += c.b; totalC += c.c;
        const special = r.type && r.type !== "work";
        return `<tr>
      <td>${i + 1}</td>
      <td>${dt(r.start)}</td>
      <td>${special ? TYPE_LABEL[r.type] : tm(r.start)}</td>
      <td>${special ? "—" : tm(r.end)}</td>
      <td>${dur(c.d)}</td>
      <td>${z(c.a)}</td>
      <td>${z(c.b)}</td>
      <td>${z(c.c)}</td>
    </tr>`;
    }).join("");
    const w = window.open("", "_blank");
    if (!w) { alert("Разрешите всплывающие окна"); return; }
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Отчёт ${MONTH_NAMES[m]} ${y}</title>
    <style>
      body{font-family:Arial,sans-serif;padding:20px;color:#111;}
      h1{font-size:20px;margin:0 0 12px;}
      table{width:100%;border-collapse:collapse;font-size:12px;}
      th,td{border:1px solid #bbb;padding:6px 8px;text-align:left;}
      th{background:#f0f4f1;}
      tfoot td{font-weight:bold;background:#eef5f0;}
    </style></head><body>
    <h1>Табель учёта времени — ${MONTH_NAMES[m]} ${y}</h1>
    <table>
      <thead><tr><th>№</th><th>Дата</th><th>Начало</th><th>Конец</th><th>За день</th><th>100%</th><th>125%</th><th>150%</th></tr></thead>
      <tbody>${rowsHtml}</tbody>
      <tfoot><tr><td colspan="4">Итого</td><td>${dur(totalD)}</td><td>${z(totalA)}</td><td>${z(totalB)}</td><td>${z(totalC)}</td></tr></tfoot>
    </table>
    <script>window.onload=function(){window.print();}<\/script>
    </body></html>`);
    w.document.close();
}
function exportXLSX() {
    if (typeof XLSX === "undefined") { alert("Библиотека Excel не загружена"); return; }
    const { y, m, start, end } = getExportRange();
    const list = log.filter(r => r.start >= start && r.start <= end).sort((a, b) => a.start - b.start);
    if (!list.length) { alert("Нет записей за выбранный период"); return; }
    const cc = calc();
    const data = list.map((r, i) => {
        const c = cc[r.id] || { d: 0, a: 0, b: 0, c: 0 };
        return {
            "№": i + 1,
            "Дата": dt(r.start),
            "Начало": tm(r.start),
            "Конец": tm(r.end),
            "Тип": TYPE_LABEL[r.type || "work"],
            "За день": durHM(c.d),
            "100%": durHM(c.a),
            "125%": durHM(c.b),
            "150%": durHM(c.c)
        };
    });
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Отчёт");
    XLSX.writeFile(wb, `time-report-${y}-${p2(m + 1)}.xlsx`);
}
function importJSON(file) {
    const reader = new FileReader();
    reader.onload = e => {
        try {
            const data = JSON.parse(e.target.result);
            let imported = [];
            if (Array.isArray(data)) imported = data;
            else if (Array.isArray(data.log)) imported = data.log;
            else throw new Error("Неверный формат");
            if (!imported.length) { alert("Файл пуст"); return; }
            const m = new Map();
            log.forEach(x => m.set(x.id || (x.start + "_" + x.end), x));
            let added = 0;
            imported.forEach(x => {
                if (x && x.start && x.end) {
                    const key = x.id || (x.start + "_" + x.end);
                    if (!m.has(key)) { m.set(key, x); added++; }
                }
            });
            log = [...m.values()].sort((a, b) => a.start - b.start);
            save(); render();
            toast("Импортировано записей: " + added);
        } catch(err) {
            alert("Ошибка импорта: " + err.message);
        }
    };
    reader.readAsText(file);
}

/* ============================ TABS / NAV ============================ */
function movePill() {
    const pill = $("nav-pill");
    const on = document.querySelector("nav button.on");
    if (!pill || !on) return;
    pill.style.width = on.offsetWidth + "px";
    pill.style.height = on.offsetHeight + "px";
    pill.style.transform = `translate(${on.offsetLeft}px, ${on.offsetTop}px)`;
}
function setupTabs() {
    const tabs = { t: "t-screen", h: "h-screen", a: "a-screen", m: "m-screen" };
    const navs = { t: "n-t", h: "n-h", a: "n-a", m: "n-m" };
    Object.keys(tabs).forEach(k => {
        const btn = $(navs[k]);
        if (!btn) return;
        btn.onclick = () => {
            Object.keys(tabs).forEach(tk => {
                const s = $(tabs[tk]);
                if (s) s.hidden = (tk !== k);
                const b = $(navs[tk]);
                if (b) b.classList.toggle("on", tk === k);
            });
            movePill();
            render();
        };
    });
    window.addEventListener("resize", movePill);
    requestAnimationFrame(movePill);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(movePill);
}

/* ============================ SETTINGS MODAL ============================ */
function openSettings() {
    $("set-daily").value = settings.dailyNorm;
    $("set-monthly").value = settings.monthlyNorm;
    $("set-ui-mode").value = settings.uiMode;
    $("set-theme").value = settings.theme;
    $("set-btn-style").value = settings.buttonStyle;
    $("set-border-style").value = settings.borderStyle;
    $("set-clock-style").value = settings.clockStyle;
    $("set-activity-style").value = settings.activityStyle;
    $("set-first-day").value = settings.firstDayOfWeek;
    $("set-notify").checked = settings.notifyEnable;
    $("settings-modal").hidden = false;
}
function closeSettings() { $("settings-modal").hidden = true; }
function saveSettingsFromModal() {
    const daily = parseFloat($("set-daily").value);
    const monthly = parseFloat($("set-monthly").value);
    settings.dailyNorm = daily > 0 ? daily : DEFAULT_SETTINGS.dailyNorm;
    settings.monthlyNorm = monthly > 0 ? monthly : DEFAULT_SETTINGS.monthlyNorm;
    settings.uiMode = $("set-ui-mode").value === "classic" ? "classic" : "new";
    settings.theme = $("set-theme").value;
    settings.buttonStyle = $("set-btn-style").value;
    settings.borderStyle = $("set-border-style").value;
    settings.clockStyle = $("set-clock-style").value;
    settings.activityStyle = $("set-activity-style").value;
    settings.firstDayOfWeek = Number($("set-first-day").value);
    settings.notifyEnable = $("set-notify").checked;
    if (settings.notifyEnable && "Notification" in window && Notification.permission === "default") {
        Notification.requestPermission();
    }
    saveSettings();
    closeSettings();
    milestoneFor = undefined;   // нормы могли измениться — пересчитать вехи без салюта
    render();
    toast("Настройки сохранены");
}

/* ============================ CLOCK ============================ */
function startClock() {
    const tick = () => {
        const d = new Date();
        if ($("real-clock")) $("real-clock").textContent = p2(d.getHours()) + ":" + p2(d.getMinutes()) + ":" + p2(d.getSeconds());
        if (startTs !== null && !raf && $("clock")) $("clock").textContent = dur(Date.now() - startTs);
    };
    tick();
    setInterval(tick, 500);
}

/* ============================ EFFECTS ============================ */
function setupRipples() {
    const sel = ".icon-btn, #toggle, .hist-act-btn, .export-opt-btn, #add, .modal-btn-save, .modal-btn-cancel, nav button";
    document.addEventListener("pointerdown", e => {
        const b = e.target.closest(sel);
        if (!b || b.disabled || reduceMotion() || !fx()) return;
        const r = b.getBoundingClientRect();
        const size = Math.max(r.width, r.height) * 2;
        const s = document.createElement("span");
        s.className = "ripple";
        s.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px`;
        b.appendChild(s);
        setTimeout(() => s.remove(), 650);
    }, { passive: true });
}


/* ============================ REORDER: удержание + перетаскивание блоков ============================ */
const KEY_ORDER = "timeTracker.order.v1";
const ORDER_CONTAINERS = { "t-screen": "t", "h-screen": "h", "activity-view-container": "a" };
const ORDER_DEFAULT = { a: ["act-stats", "act-main", "act-trend", "act-insights"] };
let reorderBusy = false;

function readOrder() { try { return JSON.parse(localStorage.getItem(KEY_ORDER) || "{}"); } catch(e) { return {}; } }
function writeOrder(o) { try { localStorage.setItem(KEY_ORDER, JSON.stringify(o)); } catch(e) {} }
function blockIds(c) { return [...c.children].filter(x => x.id).map(x => x.id); }

function applyOrder(cid, ids) {
    const c = $(cid);
    if (!c) return;
    const saved = ids || readOrder()[ORDER_CONTAINERS[cid]];
    if (!Array.isArray(saved)) return;
    const cur = [...c.children].filter(x => x.id);
    const byId = new Map(cur.map(x => [x.id, x]));
    const first = saved.map(id => byId.get(id)).filter(Boolean);
    const rest = cur.filter(x => !saved.includes(x.id));
    [...first, ...rest].forEach(x => c.appendChild(x));
}
function resetOrder() {
    try { localStorage.removeItem(KEY_ORDER); } catch(e) {}
    applyOrder("t-screen", ORDER_DEFAULT.t);
    applyOrder("h-screen", ORDER_DEFAULT.h);
    applyOrder("activity-view-container", ORDER_DEFAULT.a);
}

function setupReorder() {
    ORDER_DEFAULT.t = blockIds($("t-screen"));
    ORDER_DEFAULT.h = blockIds($("h-screen"));
    applyOrder("t-screen");
    applyOrder("h-screen");

    const HOLD = 420, TOL = 9;
    const SKIP = "button, input, select, textarea, a, label";
    let press = null, drag = null;

    function findItem(target) {
        if (!(target instanceof Element) || target.closest(SKIP)) return null;
        for (const cid of Object.keys(ORDER_CONTAINERS)) {
            const c = $(cid);
            if (!c || !c.contains(target)) continue;
            let el = target;
            while (el && el.parentElement !== c) el = el.parentElement;
            if (el && el.id) return { item: el, container: c };
        }
        return null;
    }
    const ty = el => {                       // текущий translateY (учитывает идущие анимации)
        const t = getComputedStyle(el).translate;
        return t && t !== "none" ? parseFloat(t.split(" ")[1]) || 0 : 0;
    };
    const visibleSibs = d => [...d.container.children].filter(c =>
        c !== d.item && c.id && c.getBoundingClientRect().height > 0);

    function cancelPress() {
        if (!press) return;
        clearTimeout(press.timer);
        press.item.classList.remove("pressing");
        press = null;
    }
    function place() {
        const d = drag, it = d.item;
        it.style.translate = "";
        const nat = it.getBoundingClientRect().top;
        it.style.translate = `0 ${d.y - d.grab - nat}px`;
    }
    function update() {
        const d = drag;
        place();
        const r = d.item.getBoundingClientRect();
        const center = r.top + r.height / 2;
        const sibs = visibleSibs(d);
        const natTop = s => s.getBoundingClientRect().top - ty(s);
        let target = null;
        for (const sb of sibs) {
            if (center < natTop(sb) + sb.getBoundingClientRect().height / 2) { target = sb; break; }
        }
        const after = sibs.find(sb => d.item.compareDocumentPosition(sb) & Node.DOCUMENT_POSITION_FOLLOWING) || null;
        if (target === after) return;
        const before = new Map(sibs.map(sb => [sb, sb.getBoundingClientRect().top]));
        d.container.insertBefore(d.item, target);
        sibs.forEach(sb => {
            const delta = before.get(sb) - sb.getBoundingClientRect().top;
            if (Math.abs(delta) > 1) sb.animate([{ translate: `0 ${delta}px` }, { translate: "0 0" }],
                { duration: 260, easing: "cubic-bezier(.2,.9,.3,1)" });
        });
        buzz();
        place();
    }
    function loop() {
        if (!drag) return;
        const sc = drag.scroller;
        if (sc) {
            const r = sc.getBoundingClientRect(), EDGE = 72;
            let v = 0;
            if (drag.y < r.top + EDGE) v = -(r.top + EDGE - drag.y) / EDGE * 15;
            else if (drag.y > r.bottom - EDGE) v = (drag.y - (r.bottom - EDGE)) / EDGE * 15;
            if (v) { const b = sc.scrollTop; sc.scrollTop += v; if (sc.scrollTop !== b) update(); }
        }
        drag.raf = requestAnimationFrame(loop);
    }
    function begin() {
        const p = press;
        if (!p) return;
        press = null;
        p.item.classList.remove("pressing");
        buzz();
        const rect = p.item.getBoundingClientRect();
        drag = { item: p.item, container: p.container, id: p.id, y: p.cy, grab: p.cy - rect.top,
            scroller: p.container.closest(".screen"), raf: 0 };
        reorderBusy = true;
        document.body.classList.add("dragging");
        p.container.classList.add("reordering");
        p.item.classList.add("drag-item");
        drag.lift = p.item.animate([{ scale: "1" }, { scale: "1.03" }], { duration: 200, easing: "cubic-bezier(.34,1.56,.64,1)", fill: "forwards" });
        place();
        loop();
    }
    function finish() {
        const d = drag;
        if (!d) return;
        drag = null;
        cancelAnimationFrame(d.raf);
        const it = d.item, cur = getComputedStyle(it).translate;
        it.style.translate = "";
        d.lift.cancel();
        it.animate([{ translate: cur === "none" ? "0 0" : cur, scale: "1.03" }, { translate: "0 0", scale: "1" }],
            { duration: 260, easing: "cubic-bezier(.2,.9,.3,1.15)" });
        it.classList.remove("drag-item");
        d.container.classList.remove("reordering");
        document.body.classList.remove("dragging");
        reorderBusy = false;
        const o = readOrder();
        o[ORDER_CONTAINERS[d.container.id]] = blockIds(d.container);
        writeOrder(o);
        const stop = ev => { ev.stopPropagation(); ev.preventDefault(); };
        window.addEventListener("click", stop, true);
        setTimeout(() => window.removeEventListener("click", stop, true), 350);
        toast("Порядок сохранён");
    }

    document.addEventListener("pointerdown", e => {
        if (press || drag || (e.pointerType === "mouse" && e.button > 0)) return;
        const f = findItem(e.target);
        if (!f) return;
        const p = { ...f, id: e.pointerId, x: e.clientX, y: e.clientY, cy: e.clientY };
        p.timer = setTimeout(begin, HOLD);
        press = p;
        f.item.classList.add("pressing");
    }, { passive: true });
    document.addEventListener("pointermove", e => {
        if (press && e.pointerId === press.id) {
            if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > TOL) cancelPress();
            else press.cy = e.clientY;
        } else if (drag && e.pointerId === drag.id) {
            drag.y = e.clientY;
            update();
        }
    }, { passive: true });
    const up = e => {
        if (press && e.pointerId === press.id) cancelPress();
        if (drag && e.pointerId === drag.id) finish();
    };
    document.addEventListener("pointerup", up, { passive: true });
    document.addEventListener("pointercancel", up, { passive: true });
    // пока блок перетаскивается — экран не должен прокручиваться пальцем
    document.addEventListener("touchmove", e => { if (drag) e.preventDefault(); }, { passive: false });
    document.addEventListener("contextmenu", e => { if (press || drag) e.preventDefault(); });
}

/* ============================ INIT ============================ */
function init() {
    loadSettings();
    load();
    setupReorder();
    setupTabs();
    render();
    startClock();
    setupRipples();
    setupFx();

    document.addEventListener("visibilitychange", () => { if (!document.hidden) render(); });

    if ($("day-chart")) {
        $("day-chart").addEventListener("click", e => {
            const col = e.target.closest(".bar-col");
            if (!col) return;
            $("day-chart").querySelectorAll(".bar-col.sel").forEach(x => x.classList.remove("sel"));
            col.classList.add("sel");
            const d = +col.dataset.d, ms = +col.dataset.ms;
            const ro = $("chart-readout");
            if (ro) ro.innerHTML = `<b>${p2(d)}.${p2(calCurrentDate.getMonth() + 1)}</b> · ` + (ms ? `${durHM(ms)} ч` : "нет часов");
        });
    }

    if ($("toggle")) {
        $("toggle").onclick = () => {
            buzz();
            if (startTs === null) {
                const v = $("st")?.value || "";
                let t = Date.now();
                if (v) {
                    const d = new Date();
                    d.setHours(+v.slice(0,2), +v.slice(3,5), 0, 0);
                    t = d.getTime();
                }
                startTs = t;
            } else {
                const end = Date.now();
                log.push({ id: Date.now(), start: startTs, end, type: "work" });
                toast("Смена записана · " + durHM(end - startTs));
                startTs = null;
            }
            save(); render();
        };
    }
    if ($("clr")) $("clr").onclick = () => { $("st").value = ""; $("clr").hidden = true; };
    if ($("st")) $("st").oninput = () => { if ($("clr")) $("clr").hidden = !$("st").value || startTs !== null; };

    bindMonthNav("hist-prev-month", "hist-next-month");

    if ($("md")) $("md").value = localDateValue();
    ["md", "ms", "me"].forEach(id => { if ($(id)) $(id).oninput = previewManual; });
    if ($("m-type")) $("m-type").onchange = () => {
        const t = $("m-type").value;
        if ($("m-time-row")) $("m-time-row").style.display = t === "work" ? "" : "none";
        previewManual();
    };
    previewManual();
    if ($("add")) {
        $("add").onclick = () => {
            const d = $("md").value;
            const type = $("m-type").value;
            if (!d) return;
            const [y, mo, da] = d.split("-").map(Number);
            let st, en;
            if (type !== "work") {
                st = new Date(y, mo - 1, da, 8, 0, 0).getTime();
                en = st + (type === "holiday" ? normMs() : 0);
            } else {
                const a = $("ms").value, b = $("me").value;
                if (!a || !b) return;
                st = new Date(y, mo - 1, da, +a.slice(0,2), +a.slice(3,5)).getTime();
                en = new Date(y, mo - 1, da, +b.slice(0,2), +b.slice(3,5)).getTime();
                if (en <= st) en += 864e5;
            }
            log.push({ id: Date.now(), start: st, end: en, type });
            log.sort((x, y2) => x.start - y2.start);
            calCurrentDate = new Date(y, mo - 1, 1);   // показать месяц новой записи
            save(); render();
            $("n-h").click();
            toast("Запись добавлена");
            confetti(.35);
        };
    }

    if ($("btn-export")) $("btn-export").onclick = () => { fillExportMonths(); $("export-modal").hidden = false; };
    const closeExp = () => { $("export-modal").hidden = true; };
    if ($("export-cancel")) $("export-cancel").onclick = closeExp;
    if ($("export-close")) $("export-close").onclick = closeExp;
    if ($("export-pdf-btn")) $("export-pdf-btn").onclick = exportPDF;
    if ($("export-xlsx-btn")) $("export-xlsx-btn").onclick = exportXLSX;

    if ($("btn-import")) $("btn-import").onclick = () => $("file-import").click();
    if ($("file-import")) $("file-import").onchange = e => {
        if (e.target.files && e.target.files[0]) {
            importJSON(e.target.files[0]);
            e.target.value = "";
        }
    };

    if ($("clear")) $("clear").onclick = () => {
        if (!confirm("Удалить ВСЕ записи без возможности восстановления?")) return;
        log = []; startTs = null; save(); render();
    };

    if ($("reset-order")) $("reset-order").onclick = () => { resetOrder(); closeSettings(); toast("Порядок блоков сброшен"); };
    if ($("btn-settings")) $("btn-settings").onclick = openSettings;
    if ($("settings-cancel")) $("settings-cancel").onclick = closeSettings;
    if ($("settings-close")) $("settings-close").onclick = closeSettings;
    if ($("settings-save")) $("settings-save").onclick = saveSettingsFromModal;

    if ($("edit-close")) $("edit-close").onclick = closeEdit;
    if ($("edit-cancel")) $("edit-cancel").onclick = closeEdit;
    if ($("edit-save")) $("edit-save").onclick = saveEdit;

    document.addEventListener("keydown", e => {
        if (e.key !== "Escape") return;
        closeSettings(); closeEdit();
        if ($("export-modal")) $("export-modal").hidden = true;
    });

    initSync();
}
document.addEventListener("DOMContentLoaded", init);