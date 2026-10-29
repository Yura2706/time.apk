/* ============================ CONSTANTS ============================ */
const KEY_LOG = "timeTracker.v1";
const KEY_SETTINGS = "timeTracker.settings.v1";
const DEFAULT_SETTINGS = {
    dailyNorm: 8.5, monthlyNorm: 182, firstDayOfWeek: 1,
    activityStyle: "calendar", theme: "auto",
    buttonStyle: "electric", borderStyle: "classic",
    clockStyle: "electric", clockFormat: "24", notifyEnable: false
};
let settings = { ...DEFAULT_SETTINGS };
let log = [];
let startTs = null;
let calCurrentDate = new Date();
let notifiedMilestones = { date: null, m100: false, m125: false, m150: false };
let editingId = null;
let ref = null;
let lastJson = "";
let confettiPlayedToday = null;

/* ============================ HELPERS ============================ */
const $ = id => document.getElementById(id);
const p2 = n => String(n).padStart(2, "0");
const HOUR = 3600000;
const MONTH_NAMES = ["Январь","Февраль","Март","Апрель","Май","Июнь",
    "Июль","Август","Сентябрь","Октябрь","Ноябрь","Декабрь"];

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

/* ============================ CAPACITOR DETECT ============================ */
function isNative() {
    return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
}
function capPlugin(name) {
    return (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins[name]) || null;
}

/* ============================ UI EFFECTS ============================ */
let toastTimer = null;
function toast(msg) {
    const el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2200);
}

function ripple(e) {
    const el = e.currentTarget;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height);
    const x = (e.clientX || (rect.left + rect.width / 2)) - rect.left - size / 2;
    const y = (e.clientY || (rect.top + rect.height / 2)) - rect.top - size / 2;
    const span = document.createElement("span");
    span.className = "ripple";
    span.style.width = span.style.height = size + "px";
    span.style.left = x + "px";
    span.style.top = y + "px";
    el.appendChild(span);
    setTimeout(() => span.remove(), 650);
}

function burst() {
    const ring = $("ringwrap");
    if (!ring) return;
    ring.classList.remove("burst");
    void ring.offsetWidth;
    ring.classList.add("burst");
    setTimeout(() => ring.classList.remove("burst"), 950);
}

function confetti() {
    const canvas = $("confetti");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const colors = ["#2fa36a", "#00ffcc", "#e0a526", "#ffffff"];
    const parts = [];
    for (let i = 0; i < 140; i++) {
        parts.push({
            x: canvas.width / 2 + (Math.random() - 0.5) * 200,
            y: canvas.height * 0.35,
            vx: (Math.random() - 0.5) * 14,
            vy: -Math.random() * 12 - 4,
            size: 4 + Math.random() * 6,
            color: colors[Math.floor(Math.random() * colors.length)],
            rot: Math.random() * Math.PI,
            vr: (Math.random() - 0.5) * 0.4,
            life: 1
        });
    }
    let frames = 0;
    function tick() {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        parts.forEach(p => {
            p.vy += 0.45;
            p.x += p.vx;
            p.y += p.vy;
            p.rot += p.vr;
            p.life -= 0.008;
            if (p.life <= 0) return;
            ctx.save();
            ctx.globalAlpha = Math.max(0, p.life);
            ctx.translate(p.x, p.y);
            ctx.rotate(p.rot);
            ctx.fillStyle = p.color;
            ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
            ctx.restore();
        });
        frames++;
        if (frames < 140) requestAnimationFrame(tick);
        else ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    tick();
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
            notifyEnable: !!s.notifyEnable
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
        if (r.type === "off" || r.type === "sick") d = 0;
        const before = acc[k] || 0, after = before + d;
        const a = Math.max(0, Math.min(after, T1) - Math.min(before, T1));
        const b = Math.max(0, Math.min(after, T2) - Math.max(before, T1));
        const c = d - a - b;
        out[r.id] = { d, a, b, c };
        acc[k] = after;
    });
    return out;
}

/* ============================ RING ============================ */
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
    if (settings.notifyEnable && "Notification" in window && Notification.permission === "granted") {
        try { new Notification(title, { body, icon: "⏱" }); } catch(e) {}
    }
}
function checkMilestones(cur) {
    const today = dt(Date.now());
    if (notifiedMilestones.date !== today) {
        notifiedMilestones = { date: today, m100: false, m125: false, m150: false };
    }
    if (cur >= norm125Ms() + 3 * HOUR && !notifiedMilestones.m150) {
        notifiedMilestones.m150 = true;
        toast("🔥 150% достигнуто");
        triggerNotification("150% достигнуто", "Вы отработали больше 150% дневной нормы.");
    } else if (cur >= norm125Ms() && !notifiedMilestones.m125) {
        notifiedMilestones.m125 = true;
        toast("⚡ 125% достигнуто");
        triggerNotification("125% достигнуто", "Отработано больше 125% дневной нормы.");
    } else if (cur >= normMs() && !notifiedMilestones.m100) {
        notifiedMilestones.m100 = true;
        toast("🎉 Норма выполнена");
        triggerNotification("Норма выполнена", "Отработана дневная норма 100%.");
        if (confettiPlayedToday !== today) {
            confettiPlayedToday = today;
            confetti();
        }
    }
}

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
    const tsum = log.filter(r => dayKey(r.start) === today).reduce((a,r) => {
        if (r.type === "off" || r.type === "sick") return a;
        return a + (r.end - r.start);
    }, 0);
    const cur = tsum + (run ? Date.now() - startTs : 0);
    ring(cur);
    if (run) checkMilestones(cur);

    const y = calCurrentDate.getFullYear(), m = calCurrentDate.getMonth();
    if ($("hist-month-label")) $("hist-month-label").textContent = MONTH_NAMES[m] + " " + y;

    const mStart = new Date(y, m, 1, 0, 0, 0, 0).getTime();
    const mEnd = new Date(y, m + 1, 0, 23, 59, 59, 999).getTime();
    const monthLog = log.filter(r => r.start >= mStart && r.start <= mEnd);

    const mMs = monthLog.reduce((a,r) => {
        if (r.type === "off" || r.type === "sick") return a;
        return a + (r.end - r.start);
    }, 0);
    const mNormMs = settings.monthlyNorm * HOUR;
    const pct = Math.min(100, Math.round(mMs / mNormMs * 100));
    if ($("month-sum")) {
        $("month-sum").innerHTML =
            `Месяц (${MONTH_NAMES[m]}): <b>${durHours(mMs)}</b> из <b>${settings.monthlyNorm} ч</b> ` +
            (mMs < mNormMs ? `— осталось <b>${durHours(mNormMs - mMs)}</b>` : `— норма выполнена 🎉`) +
            `<div class="mbar"><i style="width:${pct}%"></i></div>`;
    }

    const list = monthLog.slice().sort((a,b) => a.start - b.start);
    const totalMs = list.reduce((a,r) => {
        if (r.type === "off" || r.type === "sick") return a;
        return a + (r.end - r.start);
    }, 0);
    if ($("cnt")) $("cnt").textContent = list.length ? "Записей за месяц: " + list.length : "";
    if ($("total")) $("total").textContent = list.length ? "Итого за месяц: " + dur(totalMs) : "";
    if ($("clear")) $("clear").hidden = !log.length;
    if ($("empty")) $("empty").textContent = list.length ? "" : "За выбранный месяц записей нет.";

    const rows = $("rows");
    if (rows) {
        rows.innerHTML = "";
        const cc = calc();
        const T = { d:0, a:0, b:0, c:0 };
        list.forEach((r,i) => {
            const c = cc[r.id] || { d: r.end - r.start, a:0, b:0, c:0 };
            T.d += c.d; T.a += c.a; T.b += c.b; T.c += c.c;
            const tr = document.createElement("tr");
            tr.style.setProperty("--i", i);
            let startText = tm(r.start);
            let endText = tm(r.end);
            if (r.type === "off") { startText = "🌴 Выходной"; endText = "—"; }
            else if (r.type === "sick") { startText = "🏥 Больничный"; endText = "—"; }
            else if (r.type === "holiday") { startText = "🎉 Праздник"; endText = durHM(r.end - r.start); }
            const vals = [i+1, dt(r.start), startText, endText, dur(c.d), z(c.a), z(c.b), z(c.c)];
            vals.forEach((v,k) => {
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
                save(); render();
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
    renderActivityView();
}

/* ============================ ACTIVITY VIEWS ============================ */
function renderActivityView() {
    const container = $("activity-view-container");
    if (!container) return;
    const style = settings.activityStyle || "calendar";
    if (style === "heatmap") renderHeatmapView(container);
    else if (style === "cards") renderCardsView(container);
    else if (style === "donut") renderDonutView(container);
    else renderCalendarView(container);
}

function perDayMap(year, month) {
    const perDay = {};
    log.forEach(r => {
        if (r.type === "off" || r.type === "sick") return;
        const d = new Date(r.start);
        if (d.getFullYear() === year && d.getMonth() === month) {
            const key = d.getDate();
            perDay[key] = (perDay[key] || 0) + (r.end - r.start);
        }
    });
    return perDay;
}
function dayClass(ms) {
    const T1 = normMs(), T2 = norm125Ms();
    if (!ms) return "h0";
    if (ms >= T2) return "h4";
    if (ms >= T1) return "h3";
    return "h1";
}

function renderCalendarView(container) {
    const year = calCurrentDate.getFullYear();
    const month = calCurrentDate.getMonth();
    const startSun = settings.firstDayOfWeek === 0;
    const weekdaysHtml = startSun
        ? `<span>Вс</span><span>Пн</span><span>Вт</span><span>Ср</span><span>Чт</span><span>Пт</span><span>Сб</span>`
        : `<span>Пн</span><span>Вт</span><span>Ср</span><span>Чт</span><span>Пт</span><span>Сб</span><span>Вс</span>`;

    container.innerHTML = `
    <div class="act-card" style="padding:14px;">
      <div class="act-head">
        <button class="icon-btn" id="cal-prev" title="Предыдущий месяц">◄</button>
        <div class="act-title">${MONTH_NAMES[month]} ${year}</div>
        <button class="icon-btn" id="cal-next" title="Следующий месяц">►</button>
      </div>
      <div class="cal-weekdays">${weekdaysHtml}</div>
      <div class="cal-grid" id="cal-grid"></div>
      <div class="heat-legend">
        <span><i class="heat-cell h0"></i>0 ч</span>
        <span><i class="heat-cell h1"></i>Недоработка</span>
        <span><i class="heat-cell h3"></i>100% Норма</span>
        <span><i class="heat-cell h4"></i>Переработка</span>
      </div>
    </div>`;

    if ($("cal-prev")) $("cal-prev").onclick = () => { calCurrentDate.setMonth(calCurrentDate.getMonth() - 1); render(); };
    if ($("cal-next")) $("cal-next").onclick = () => { calCurrentDate.setMonth(calCurrentDate.getMonth() + 1); render(); };

    const grid = $("cal-grid");
    if (!grid) return;
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    let dayOfWeek = startSun ? firstDay.getDay() : (firstDay.getDay() + 6) % 7;
    const perDay = perDayMap(year, month);
    const todayStr = dt(Date.now());

    for (let i = 0; i < dayOfWeek; i++) {
        const div = document.createElement("div");
        div.className = "cal-day empty";
        grid.appendChild(div);
    }
    for (let d = 1; d <= lastDay.getDate(); d++) {
        const ms = perDay[d] || 0;
        const div = document.createElement("div");
        div.className = "cal-day " + dayClass(ms);
        div.style.setProperty("--i", d);
        const dateObj = new Date(year, month, d);
        if (dt(dateObj.getTime()) === todayStr) div.classList.add("today");
        div.innerHTML = `<span class="num">${d}</span>` +
            (ms ? `<span class="val">${durHM(ms)}</span>` : "");
        div.title = dt(dateObj.getTime()) + " · " + (ms ? durHM(ms) : "нет записей");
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
    const totalCells = firstDow + lastDay;
    const weeks = Math.ceil(totalCells / 7);
    const todayStr = dt(Date.now());
    const T1 = normMs(), T2 = norm125Ms();

    const cells = [];
    for (let i = 0; i < firstDow; i++) cells.push({ empty: true });
    for (let d = 1; d <= lastDay; d++) cells.push({ day: d, ms: perDay[d] || 0 });
    while (cells.length < weeks * 7) cells.push({ empty: true });

    function cellClass(ms) {
        if (!ms) return "h0";
        if (ms >= T2 + 3*HOUR) return "h5";
        if (ms >= T2) return "h4";
        if (ms >= T1) return "h3";
        if (ms >= T1 * 0.6) return "h2";
        return "h1";
    }

    let html = `<div class="act-card" style="padding:14px;">
    <div class="act-head">
      <button class="icon-btn" id="hm-prev" title="Предыдущий месяц">◄</button>
      <div class="act-title">${MONTH_NAMES[month]} ${year}</div>
      <button class="icon-btn" id="hm-next" title="Следующий месяц">►</button>
    </div>
    <div class="heat-grid">`;
    cells.forEach(c => {
        if (c.empty) { html += `<div class="heat-cell" style="visibility:hidden;"></div>`; return; }
        const dateObj = new Date(year, month, c.day);
        const isToday = dt(dateObj.getTime()) === todayStr ? " today" : "";
        html += `<div class="heat-cell ${cellClass(c.ms)}${isToday}" title="${dt(dateObj.getTime())} · ${c.ms ? durHM(c.ms) : "0 ч"}"></div>`;
    });
    html += `</div>
    <div class="heat-legend">
      <span><i class="heat-cell h0"></i>0</span>
      <span><i class="heat-cell h1"></i>&lt;60%</span>
      <span><i class="heat-cell h2"></i>60–99%</span>
      <span><i class="heat-cell h3"></i>100%</span>
      <span><i class="heat-cell h4"></i>125%</span>
      <span><i class="heat-cell h5"></i>&gt;150%</span>
    </div>
  </div>`;
    container.innerHTML = html;
    if ($("hm-prev")) $("hm-prev").onclick = () => { calCurrentDate.setMonth(calCurrentDate.getMonth() - 1); render(); };
    if ($("hm-next")) $("hm-next").onclick = () => { calCurrentDate.setMonth(calCurrentDate.getMonth() + 1); render(); };
}

function renderCardsView(container) {
    const year = calCurrentDate.getFullYear();
    const month = calCurrentDate.getMonth();
    const perDay = perDayMap(year, month);
    const lastDay = new Date(year, month + 1, 0).getDate();
    const startSun = settings.firstDayOfWeek === 0;
    const dayNames = startSun ? ["Вс","Пн","Вт","Ср","Чт","Пт","Сб"] : ["Пн","Вт","Ср","Чт","Пт","Сб","Вс"];
    const T1 = normMs();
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

    let html = `<div class="act-card" style="padding:14px;">
    <div class="act-head">
      <button class="icon-btn" id="cd-prev" title="Предыдущий месяц">◄</button>
      <div class="act-title">${MONTH_NAMES[month]} ${year}</div>
      <button class="icon-btn" id="cd-next" title="Следующий месяц">►</button>
    </div>
    <div class="weeks-container">`;
    weeks.forEach((w, wi) => {
        const weekNorm = T1 * 5;
        const pct = Math.min(100, Math.round(w.sum / weekNorm * 100));
        html += `<div class="week-card" style="--i:${wi}">
      <div class="week-head"><span>Неделя ${wi+1}</span><span>${durHM(w.sum)} / ${durHM(weekNorm)}</span></div>
      <div class="week-bar"><i style="width:${pct}%"></i></div>
      <div class="week-days-row">`;
        w.days.forEach((d, di) => {
            if (d.empty) {
                html += `<div class="week-day-item" style="opacity:0.3;"><span class="w-name">${dayNames[di]}</span><span class="w-val">–</span></div>`;
            } else {
                const dateObj = new Date(year, month, d.day);
                const isToday = dt(dateObj.getTime()) === todayStr;
                const cls = (d.ms ? "has-work" : "") + (isToday ? " today" : "");
                html += `<div class="week-day-item ${cls}" title="${dt(dateObj.getTime())}">
          <span class="w-name">${dayNames[di]}</span>
          <span class="w-val">${d.ms ? durHM(d.ms) : "–"}</span>
        </div>`;
            }
        });
        html += `</div></div>`;
    });
    html += `</div></div>`;
    container.innerHTML = html;
    if ($("cd-prev")) $("cd-prev").onclick = () => { calCurrentDate.setMonth(calCurrentDate.getMonth() - 1); render(); };
    if ($("cd-next")) $("cd-next").onclick = () => { calCurrentDate.setMonth(calCurrentDate.getMonth() + 1); render(); };
}

function renderDonutView(container) {
    const year = calCurrentDate.getFullYear();
    const month = calCurrentDate.getMonth();
    const mStart = new Date(year, month, 1).getTime();
    const mEnd = new Date(year, month + 1, 0, 23, 59, 59).getTime();
    const mLog = log.filter(r => r.start >= mStart && r.start <= mEnd);
    const T1 = normMs(), T2 = norm125Ms();
    let a = 0, b = 0, c = 0, d = 0;
    mLog.forEach(r => {
        let ms = r.end - r.start;
        if (r.type === "off" || r.type === "sick") ms = 0;
        const before = a + b + c, after = before + ms;
        const aN = Math.max(0, Math.min(after, T1) - Math.min(before, T1));
        const bN = Math.max(0, Math.min(after, T2) - Math.max(before, T1));
        const cN = ms - aN - bN;
        a += aN; b += bN; c += cN; d += ms;
    });
    const total = a + b + c || 1;
    const p1 = (a / total) * 100;
    const p2v = (b / total) * 100;
    const p3 = (c / total) * 100;

    const r = 70, circ = 2 * Math.PI * r;
    const seg1 = circ * (p1 / 100);
    const seg2 = circ * (p2v / 100);
    const seg3 = circ * (p3 / 100);

    container.innerHTML = `
    <div class="act-card" style="padding:14px;">
      <div class="act-head">
        <button class="icon-btn" id="dn-prev" title="Предыдущий месяц">◄</button>
        <div class="act-title">${MONTH_NAMES[month]} ${year}</div>
        <button class="icon-btn" id="dn-next" title="Следующий месяц">►</button>
      </div>
      <div class="donut-wrap">
        <div class="donut-chart-box">
          <svg viewBox="0 0 170 170">
            <circle cx="85" cy="85" r="${r}" fill="none" stroke="var(--line)" stroke-width="18" opacity="0.4"/>
            <circle class="dseg s1" cx="85" cy="85" r="${r}" fill="none" stroke="var(--go2)" stroke-width="18"
              stroke-dasharray="${seg1} ${circ - seg1}" stroke-dashoffset="0"/>
            <circle class="dseg s2" cx="85" cy="85" r="${r}" fill="none" stroke="var(--acc)" stroke-width="18"
              stroke-dasharray="${seg2} ${circ - seg2}" stroke-dashoffset="${-seg1}"/>
            <circle class="dseg s3" cx="85" cy="85" r="${r}" fill="none" stroke="var(--stop)" stroke-width="18"
              stroke-dasharray="${seg3} ${circ - seg3}" stroke-dashoffset="${-(seg1 + seg2)}"/>
          </svg>
          <div class="donut-center">
            <div class="donut-center-val">${durHM(d)}</div>
            <div class="donut-center-lbl">за месяц</div>
          </div>
        </div>
        <div class="donut-stats-grid">
          <div class="donut-stat-item" style="--c:var(--go2); --i:0;">
            <div class="d-lbl">100%</div>
            <div class="d-val" style="color:var(--go2);">${durHM(a)}</div>
          </div>
          <div class="donut-stat-item" style="--c:var(--acc); --i:1;">
            <div class="d-lbl">125%</div>
            <div class="d-val" style="color:var(--acc);">${durHM(b)}</div>
          </div>
          <div class="donut-stat-item" style="--c:var(--stop); --i:2;">
            <div class="d-lbl">150%</div>
            <div class="d-val" style="color:var(--stop);">${durHM(c)}</div>
          </div>
        </div>
      </div>
    </div>`;
    if ($("dn-prev")) $("dn-prev").onclick = () => { calCurrentDate.setMonth(calCurrentDate.getMonth() - 1); render(); };
    if ($("dn-next")) $("dn-next").onclick = () => { calCurrentDate.setMonth(calCurrentDate.getMonth() + 1); render(); };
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
    save(); closeEdit(); render();
    toast("Запись обновлена");
}

/* ============================ MANUAL ============================ */
function previewManual() {
    const d = $("md")?.value;
    const type = $("m-type")?.value || "work";
    if (!d) { $("add").disabled = true; return; }
    const [y, mo, da] = d.split("-").map(Number);
    if (type !== "work") {
        const durVal = (type === "holiday") ? 8.5 * HOUR : 0;
        $("pv").innerHTML = `Тип: <b>${type}</b><br>Длительность: <b>${durHM(durVal)}</b>`;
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
    $("pv").innerHTML = `Длительность: <b>${dur(en - st)}</b>`;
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
        return { y, m: m - 1, key: s };
    }).sort((a,b) => (b.y - a.y) || (b.m - a.m));
    list.forEach(({y, m}) => {
        const opt = document.createElement("option");
        opt.value = y + "-" + m;
        opt.textContent = MONTH_NAMES[m] + " " + y;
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
    const start = new Date(y, m, 1, 0, 0, 0, 0).getTime();
    const end = new Date(y, m + 1, 0, 23, 59, 59, 999).getTime();
    return { y, m, start, end };
}

function buildReportHTML(y, m, list) {
    const cc = calc();
    let totalD = 0, totalA = 0, totalB = 0, totalC = 0;
    const rowsHtml = list.map((r, i) => {
        const c = cc[r.id] || { d:0, a:0, b:0, c:0 };
        totalD += c.d; totalA += c.a; totalB += c.b; totalC += c.c;
        return `<tr>
      <td>${i+1}</td>
      <td>${dt(r.start)}</td>
      <td>${tm(r.start).slice(0,5)}</td>
      <td>${tm(r.end).slice(0,5)}</td>
      <td>${dur(c.d)}</td>
      <td>${z(c.a)}</td>
      <td>${z(c.b)}</td>
      <td>${z(c.c)}</td>
    </tr>`;
    }).join("");

    return `<!doctype html><html lang="ru"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Отчёт ${MONTH_NAMES[m]} ${y}</title>
    <style>
      @page { size: A4 landscape; margin: 10mm; }
      * { box-sizing: border-box; }
      body { font-family: Arial, Helvetica, sans-serif; padding: 10px; color: #111; margin: 0; font-size: 12px; }
      h1 { font-size: 16px; margin: 0 0 10px; }
      table { width: 100%; border-collapse: collapse; font-size: 10px; table-layout: fixed; }
      th, td { border: 1px solid #bbb; padding: 4px 2px; text-align: center; word-break: break-word; }
      th { background: #f0f4f1; font-weight: bold; }
      td:nth-child(2) { text-align: left; }
      tfoot td { font-weight: bold; background: #eef5f0; }
      @media screen and (max-width: 600px) {
        body { padding: 8px; font-size: 13px; }
        table { font-size: 11px; }
        th, td { padding: 6px 2px; }
      }
    </style></head><body>
    <h1>Табель учёта времени — ${MONTH_NAMES[m]} ${y}</h1>
    <table>
      <thead><tr><th>№</th><th>Дата</th><th>Нач.</th><th>Кон.</th><th>За день</th><th>100%</th><th>125%</th><th>150%</th></tr></thead>
      <tbody>${rowsHtml}</tbody>
      <tfoot><tr><td colspan="4">Итого</td><td>${dur(totalD)}</td><td>${z(totalA)}</td><td>${z(totalB)}</td><td>${z(totalC)}</td></tr></tfoot>
    </table>
    </body></html>`;
}

async function exportPDF() {
    const { y, m, start, end } = getExportRange();
    const list = log.filter(r => r.start >= start && r.start <= end).sort((a,b) => a.start - b.start);
    if (!list.length) { alert("Нет записей за выбранный период"); return; }

    const html = buildReportHTML(y, m, list);
    const fileName = `time-report-${y}-${p2(m+1)}.html`;

    if (isNative()) {
        const Print = capPlugin("Print");
        if (Print) {
            try {
                await Print.print({ content: html, name: `Табель ${MONTH_NAMES[m]} ${y}` });
                toast("Открыто окно печати");
                return;
            } catch (e) {
                console.warn("Native print failed, falling back to Share", e);
            }
        }
        const Filesystem = capPlugin("Filesystem");
        const Share = capPlugin("Share");
        if (!Filesystem || !Share) {
            alert("Плагины Capacitor (Filesystem/Share) не найдены.");
            return;
        }
        try {
            const writeRes = await Filesystem.writeFile({
                path: fileName, data: html, directory: "CACHE", encoding: "utf8"
            });
            const uri = writeRes && writeRes.uri ? writeRes.uri : (await Filesystem.getUri({ path: fileName, directory: "CACHE" })).uri;
            await Share.share({
                title: "Табель учёта времени",
                text: `${MONTH_NAMES[m]} ${y}`,
                url: uri,
                dialogTitle: "Сохранить или отправить отчёт"
            });
        } catch (e) {
            console.error(e);
            alert("Ошибка экспорта: " + (e && e.message ? e.message : e));
        }
        return;
    }

    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    let opened = null;
    try { opened = window.open(url, "_blank"); } catch (e) { opened = null; }
    if (!opened || opened.closed) {
        const a = document.createElement("a");
        a.href = url; a.download = fileName;
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function exportXLSX() {
    if (typeof XLSX === "undefined") { alert("Библиотека Excel не загружена"); return; }
    const { y, m, start, end } = getExportRange();
    const list = log.filter(r => r.start >= start && r.start <= end).sort((a,b) => a.start - b.start);
    if (!list.length) { alert("Нет записей за выбранный период"); return; }
    const cc = calc();
    const data = list.map((r, i) => {
        const c = cc[r.id] || { d:0, a:0, b:0, c:0 };
        return {
            "№": i + 1,
            "Дата": dt(r.start),
            "Начало": tm(r.start),
            "Конец": tm(r.end),
            "Тип": r.type,
            "За день": durHM(c.d),
            "100%": durHM(c.a),
            "125%": durHM(c.b),
            "150%": durHM(c.c)
        };
    });
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Отчёт");

    if (isNative()) {
        const Filesystem = capPlugin("Filesystem");
        const Share = capPlugin("Share");
        if (Filesystem && Share) {
            try {
                const b64 = XLSX.write(wb, { bookType: "xlsx", type: "base64" });
                const fileName = `time-report-${y}-${p2(m+1)}.xlsx`;
                await Filesystem.writeFile({ path: fileName, data: b64, directory: "CACHE" });
                const { uri } = await Filesystem.getUri({ path: fileName, directory: "CACHE" });
                await Share.share({
                    title: "Табель учёта времени (Excel)",
                    url: uri,
                    dialogTitle: "Сохранить или отправить .xlsx"
                });
                return;
            } catch (e) {
                console.error(e);
                alert("Ошибка экспорта XLSX: " + (e && e.message ? e.message : e));
                return;
            }
        }
    }

    XLSX.writeFile(wb, `time-report-${y}-${p2(m+1)}.xlsx`);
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
            log.forEach(x => m.set(x.id || (x.start+"_"+x.end), x));
            let added = 0;
            imported.forEach(x => {
                if (x && x.start && x.end) {
                    const key = x.id || (x.start+"_"+x.end);
                    if (!m.has(key)) { m.set(key, x); added++; }
                }
            });
            log = [...m.values()].sort((a,b) => a.start - b.start);
            save(); render();
            toast("Импортировано: " + added);
        } catch(err) {
            alert("Ошибка импорта: " + err.message);
        }
    };
    reader.readAsText(file);
}

/* ============================ TABS / NAV ============================ */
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
            render();
        };
    });
}

/* ============================ SETTINGS MODAL ============================ */
function openSettings() {
    $("set-daily").value = settings.dailyNorm;
    $("set-monthly").value = settings.monthlyNorm;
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
    render();
    toast("Настройки сохранены");
}

/* ============================ CLOCK ============================ */
function startClock() {
    setInterval(() => {
        const d = new Date();
        if ($("real-clock")) $("real-clock").textContent = p2(d.getHours()) + ":" + p2(d.getMinutes()) + ":" + p2(d.getSeconds());
        if (startTs !== null && $("clock")) $("clock").textContent = dur(Date.now() - startTs);
    }, 500);
}

/* ============================ INIT ============================ */
function init() {
    loadSettings();
    load();
    setupTabs();
    render();
    startClock();

    if (isNative()) {
        console.log("[Capacitor] native:", true);
        console.log("[Capacitor] Filesystem:", !!capPlugin("Filesystem"));
        console.log("[Capacitor] Share:", !!capPlugin("Share"));
        console.log("[Capacitor] Print:", !!capPlugin("Print"));
    }

    // Ripple на всех кнопках
    document.querySelectorAll(".icon-btn, nav button, .hist-act-btn, .export-opt-btn, .modal-btn-save, .modal-btn-cancel, #toggle, #add").forEach(el => {
        el.addEventListener("pointerdown", ripple);
    });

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
                burst();
                toast("▶ Смена начата");
            } else {
                const end = Date.now();
                const added = end - startTs;
                log.push({ id: Date.now(), start: startTs, end, type: "work" });
                startTs = null;
                burst();
                toast("■ Смена сохранена: " + dur(added));
            }
            save(); render();
        };
    }
    if ($("clr")) {
        $("clr").onclick = () => { $("st").value = ""; $("clr").hidden = true; };
    }
    if ($("st")) {
        $("st").oninput = () => { if ($("clr")) $("clr").hidden = !$("st").value || startTs !== null; };
    }

    if ($("hist-prev-month")) $("hist-prev-month").onclick = () => { calCurrentDate.setMonth(calCurrentDate.getMonth() - 1); render(); };
    if ($("hist-next-month")) $("hist-next-month").onclick = () => { calCurrentDate.setMonth(calCurrentDate.getMonth() + 1); render(); };

    if ($("md")) $("md").value = new Date().toISOString().slice(0, 10);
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
                en = st + (type === "holiday" ? 8.5 * HOUR : 0);
            } else {
                const a = $("ms").value, b = $("me").value;
                if (!a || !b) return;
                st = new Date(y, mo - 1, da, +a.slice(0,2), +a.slice(3,5)).getTime();
                en = new Date(y, mo - 1, da, +b.slice(0,2), +b.slice(3,5)).getTime();
                if (en <= st) en += 864e5;
            }
            log.push({ id: Date.now(), start: st, end: en, type });
            log.sort((x, y2) => x.start - y2.start);
            save(); render();
            $("n-h").click();
            toast("Запись добавлена");
        };
    }

    if ($("btn-export")) {
        $("btn-export").onclick = () => { fillExportMonths(); $("export-modal").hidden = false; };
    }
    const closeExp = () => { $("export-modal").hidden = true; };
    if ($("export-cancel")) $("export-cancel").onclick = closeExp;
    if ($("export-close")) $("export-close").onclick = closeExp;
    if ($("export-pdf-btn")) $("export-pdf-btn").onclick = exportPDF;
    if ($("export-xlsx-btn")) $("export-xlsx-btn").onclick = exportXLSX;

    if ($("btn-import")) $("btn-import").onclick = () => $("file-import").click();
    if ($("file-import")) $("file-import").onchange = (e) => {
        if (e.target.files && e.target.files[0]) {
            importJSON(e.target.files[0]);
            e.target.value = "";
        }
    };

    if ($("clear")) $("clear").onclick = () => {
        if (!confirm("Удалить ВСЕ записи без возможности восстановления?")) return;
        log = []; startTs = null; save(); render();
        toast("Все записи удалены");
    };

    if ($("btn-settings")) $("btn-settings").onclick = openSettings;
    if ($("settings-cancel")) $("settings-cancel").onclick = closeSettings;
    if ($("settings-close")) $("settings-close").onclick = closeSettings;
    if ($("settings-save")) $("settings-save").onclick = saveSettingsFromModal;

    if ($("edit-close")) $("edit-close").onclick = closeEdit;
    if ($("edit-cancel")) $("edit-cancel").onclick = closeEdit;
    if ($("edit-save")) $("edit-save").onclick = saveEdit;

    initSync();
}
document.addEventListener("DOMContentLoaded", init);