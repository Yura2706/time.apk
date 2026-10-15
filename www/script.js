/* ============================== CONSTANTS ============================== */
const KEY_LOG = "timeTracker.v1";
const KEY_SETTINGS = "timeTracker.settings.v1";
const KEY_BACKUP = "timeTracker.backup.v1";

const DEFAULT_SETTINGS = {
    dailyNorm: 8.5,
    monthlyNorm: 182,
    firstDayOfWeek: 1, // 1 = Пн, 0 = Вс
    activityStyle: "calendar",
    theme: "auto",
    notifyEnable: false
};
let settings = { ...DEFAULT_SETTINGS };

let log = [];
let startTs = null;
let tick = null;
let ref = null;
let lastJson = "";
let pendingImport = [];
let calCurrentDate = new Date();
let notifiedMilestones = { m100: false, m125: false, m150: false };

/* ============================== HELPERS ============================== */
const $ = id => document.getElementById(id);
const p2 = n => String(n).padStart(2, "0");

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
const dt = ts => { const d = new Date(ts); return p2(d.getDate()) + "." + p2(d.getMonth() + 1) + "." + d.getFullYear(); };
const tm = ts => { const d = new Date(ts); return p2(d.getHours()) + ":" + p2(d.getMinutes()) + ":" + p2(d.getSeconds()); };
const tmv = ts => { const d = new Date(ts); return p2(d.getHours()) + ":" + p2(d.getMinutes()); };
const buzz = () => { try { navigator.vibrate && navigator.vibrate(30); } catch (e) { } };
const dayKey = ts => dt(ts);

const HOUR = 3600000;
function normMs() { return settings.dailyNorm * HOUR; }
function norm125Ms() { return (settings.dailyNorm + 2) * HOUR; }

const MONTH_NAMES = ["Январь","Февраль","Март","Апрель","Май","Июнь",
    "Июль","Август","Сентябрь","Октябрь","Ноябрь","Декабрь"];

/* ============================== THEME & AUDIO ============================== */
function applyTheme(theme) {
    if (theme === "light" || theme === "dark") {
        document.documentElement.setAttribute("data-theme", theme);
    } else {
        document.documentElement.removeAttribute("data-theme");
    }
}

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
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.5);
    } catch (e) {}
}

function triggerNotification(title, body) {
    playAudioSignal();
    buzz();
    if (settings.notifyEnable && "Notification" in window && Notification.permission === "granted") {
        new Notification(title, { body, icon: "⏱" });
    }
}

/* ============================== SETTINGS ============================== */
function loadSettings() {
    try {
        const s = JSON.parse(localStorage.getItem(KEY_SETTINGS) || "{}");
        settings = {
            dailyNorm: parseFloat(s.dailyNorm) > 0 ? parseFloat(s.dailyNorm) : DEFAULT_SETTINGS.dailyNorm,
            monthlyNorm: parseFloat(s.monthlyNorm) > 0 ? parseFloat(s.monthlyNorm) : DEFAULT_SETTINGS.monthlyNorm,
            firstDayOfWeek: s.firstDayOfWeek !== undefined ? Number(s.firstDayOfWeek) : DEFAULT_SETTINGS.firstDayOfWeek,
            activityStyle: s.activityStyle || DEFAULT_SETTINGS.activityStyle,
            theme: s.theme || DEFAULT_SETTINGS.theme,
            notifyEnable: s.notifyEnable !== undefined ? !!s.notifyEnable : DEFAULT_SETTINGS.notifyEnable
        };
    } catch (e) { settings = { ...DEFAULT_SETTINGS }; }
    applyTheme(settings.theme);
}

function saveSettings() {
    try { localStorage.setItem(KEY_SETTINGS, JSON.stringify(settings)); } catch (e) { }
    applyTheme(settings.theme);
}

/* ============================== CALC ============================== */
function calc() {
    const out = {}, acc = {};
    const T1 = normMs(), T2 = norm125Ms();
    log.slice().sort((a, b) => a.start - b.start).forEach(r => {
        const k = dayKey(r.start);
        let d = r.end - r.start;

        if (r.type === "off" || r.type === "sick") {
            d = 0;
        }

        const before = acc[k] || 0, after = before + d;
        const a = Math.max(0, Math.min(after, T1) - Math.min(before, T1));
        const b = Math.max(0, Math.min(after, T2) - Math.max(before, T1));
        const c = d - a - b;
        out[r.id] = { d, a, b, c };
        acc[k] = after;
    });
    return out;
}
const z = v => v > 0 ? dur(v) : "–";

/* ============================== RING ============================== */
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

/* ============================== STORAGE ============================== */
let tsumLog = 0;
function load() {
    try {
        const d = JSON.parse(localStorage.getItem(KEY_LOG) || "{}");
        log = d.log || [];
        startTs = d.startTs || null;
    } catch (e) { log = []; startTs = null; }
}
function local() {
    try { localStorage.setItem(KEY_LOG, JSON.stringify({ log, startTs })); } catch (e) { }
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
        if (typeof claude === "undefined") {
            setSync("Только это устройство");
            return;
        }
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
                    (r.log || []).concat(log).forEach(x => m.set(x.id, x));
                    log = [...m.values()].sort((a, b) => a.start - b.start);
                    startTs = r.startTs !== undefined && r.startTs !== null ? r.startTs : startTs;
                }
                save(); render(); loop();
            } else if (r && JSON.stringify({ log: r.log || [], startTs: r.startTs ?? null }) !== lastJson) {
                log = r.log || [];
                startTs = r.startTs ?? null;
                lastJson = JSON.stringify({ log, startTs });
                local(); render(); loop();
            }
            setSync("Синхронизировано");
        }, () => setSync("Только это устройство"));
    } catch (e) { setSync("Только это устройство"); }
}

function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
function startOfMonth(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(1); return x; }
function endOfDay(d) { const x = new Date(d); x.setHours(23, 59, 59, 999); return x; }

function dateInputValue(d) {
    return d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate());
}

/* ============================== RENDER ============================== */
function render() {
    const run = startTs !== null;
    const toggleBtn = $("toggle");
    if (toggleBtn) {
        toggleBtn.textContent = run ? "Стоп" : "Старт";
        toggleBtn.classList.toggle("run", run);
    }

    const clockEl = $("clock");
    if (clockEl) {
        if (run) {
            clockEl.classList.remove("hidden-timer");
        } else {
            clockEl.classList.add("hidden-timer");
        }
    }

    if ($("since")) $("since").textContent = run ? "Начато в " + tm(startTs) : "Нажмите, чтобы начать";
    if ($("clock")) $("clock").textContent = dur(run ? Date.now() - startTs : 0);
    if ($("stl")) $("stl").textContent = run ? "Начало" : "Начать с";

    const stInput = $("st");
    if (stInput && document.activeElement !== stInput) {
        stInput.value = run ? tmv(startTs) : (stInput.value || "");
    }
    if ($("clr")) $("clr").hidden = run || !stInput?.value;

    const today = dt(Date.now());
    const tsum = log.filter(r => dayKey(r.start) === today).reduce((a, r) => {
        if (r.type === "off" || r.type === "sick") return a;
        return a + (r.end - r.start);
    }, 0);
    const cur = tsum + (run ? Date.now() - startTs : 0);
    tsumLog = tsum;
    ring(cur);

    const mStart = startOfMonth(new Date()).getTime();
    const mEnd = endOfDay(new Date()).getTime();
    const mMs = log.filter(r => r.start >= mStart && r.start <= mEnd).reduce((a, r) => {
        if (r.type === "off" || r.type === "sick") return a;
        return a + (r.end - r.start);
    }, 0);
    const mNormMs = settings.monthlyNorm * HOUR;
    const pct = Math.min(100, Math.round(mMs / mNormMs * 100));
    if ($("month-sum")) {
        $("month-sum").innerHTML =
            `Месяц: <b>${durHours(mMs)}</b> из <b>${settings.monthlyNorm} ч</b> ` +
            (mMs < mNormMs ? `— осталось <b>${durHours(mNormMs - mMs)}</b>` : `— норма выполнена 🎉`) +
            `<div class="mbar"><i style="width:${pct}%"></i></div>`;
    }

    const list = log.slice().sort((a, b) => a.start - b.start);
    const totalMs = list.reduce((a, r) => {
        if (r.type === "off" || r.type === "sick") return a;
        return a + (r.end - r.start);
    }, 0);
    if ($("cnt")) $("cnt").textContent = list.length ? "Записей: " + list.length : "";
    if ($("total")) $("total").textContent = list.length ? "Всего: " + dur(totalMs) : "";
    if ($("clear")) $("clear").hidden = !log.length;
    if ($("empty")) $("empty").textContent = log.length ? "" : "Записей пока нет. Запустите таймер или нажмите «Импорт».";

    const rows = $("rows");
    if (rows) {
        rows.innerHTML = "";
        const cc = calc();
        const T = { d: 0, a: 0, b: 0, c: 0 };
        list.forEach((r, i) => {
            const c = cc[r.id] || { d: r.end - r.start, a: 0, b: 0, c: 0 };
            T.d += c.d; T.a += c.a; T.b += c.b; T.c += c.c;
            const tr = document.createElement("tr");

            let startText = tm(r.start);
            let endText = tm(r.end);

            if (r.type === "off") {
                startText = "🌴 Выходной";
                endText = "—";
            } else if (r.type === "sick") {
                startText = "🏥 Больничный";
                endText = "—";
            } else if (r.type === "holiday") {
                startText = "🎉 Праздник";
                endText = "8.5 ч";
            }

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
                log = log.filter(x => x.id !== r.id); save(); render();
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

    drawBarChart();
    renderActivityView();
}

/* ============================== BAR CHART & ACTIVITY VIEWS ============================== */
function drawBarChart() {
    const container = $("chart-container");
    if (!container) return;
    container.innerHTML = "";

    const daysCount = 14;
    const days = [];
    const now = startOfDay(new Date());

    for (let i = daysCount - 1; i >= 0; i--) {
        const d = new Date(now);
        d.setDate(d.getDate() - i);
        days.push(d);
    }

    const perDay = {};
    log.forEach(r => {
        if (r.type === "off" || r.type === "sick") return;
        const k = dayKey(r.start);
        perDay[k] = (perDay[k] || 0) + (r.end - r.start);
    });

    const maxVal = Math.max(...days.map(d => perDay[dt(d.getTime())] || 0), settings.dailyNorm * HOUR);

    const width = container.clientWidth || 320;
    const height = 180;
    const paddingBottom = 25;
    const paddingTop = 20;
    const chartHeight = height - paddingBottom - paddingTop;

    const barWidth = Math.floor((width - 20) / daysCount) - 4;

    let svg = `<svg class="chart-svg" viewBox="0 0 ${width} ${height}">`;

    const normY = paddingTop + chartHeight - (settings.dailyNorm * HOUR / maxVal) * chartHeight;
    svg += `<line x1="0" y1="${normY}" x2="${width}" y2="${normY}" stroke="var(--go2)" stroke-dasharray="4 4" stroke-opacity="0.6" stroke-width="1.5"/>`;

    days.forEach((d, i) => {
        const k = dt(d.getTime());
        const ms = perDay[k] || 0;
        const hours = durHM(ms);
        const h = (ms / maxVal) * chartHeight;
        const x = 10 + i * (barWidth + 4);
        const y = paddingTop + chartHeight - h;

        let fill = "var(--line)";
        if (ms > 0) {
            if (ms >= settings.dailyNorm * HOUR) fill = "var(--go2)";
            else fill = "var(--acc)";
        }

        svg += `<rect class="chart-bar" x="${x}" y="${y}" width="${barWidth}" height="${Math.max(h, 2)}" rx="3" fill="${fill}"/>`;

        if (ms > 0) {
            svg += `<text x="${x + barWidth/2}" y="${y - 4}" fill="var(--ink)" font-size="8.5" font-weight="700" text-anchor="middle">${hours}</text>`;
        }

        const dayLabel = p2(d.getDate());
        svg += `<text x="${x + barWidth/2}" y="${height - 6}" fill="var(--mute)" font-size="10" text-anchor="middle">${dayLabel}</text>`;
    });

    svg += `</svg>`;
    container.innerHTML = svg;
}

function renderActivityView() {
    const container = $("activity-view-container");
    if (!container) return;
    const style = settings.activityStyle || "calendar";

    if (style === "heatmap") {
        renderHeatmapView(container);
    } else if (style === "cards") {
        renderCardsView(container);
    } else if (style === "donut") {
        renderDonutView(container);
    } else {
        renderCalendarView(container);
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
    </div>
  `;

    if ($("cal-prev")) $("cal-prev").onclick = () => { calCurrentDate.setMonth(calCurrentDate.getMonth() - 1); renderActivityView(); };
    if ($("cal-next")) $("cal-next").onclick = () => { calCurrentDate.setMonth(calCurrentDate.getMonth() + 1); renderActivityView(); };

    const grid = $("cal-grid");
    if (!grid) return;
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);

    let dayOfWeek = startSun ? firstDay.getDay() : (firstDay.getDay() + 6) % 7;

    const perDay = {};
    log.forEach(r => {
        if (r.type === "off" || r.type === "sick") return;
        const k = dayKey(r.start);
        perDay[k] = (perDay[k] || 0) + (r.end - r.start);
    });

    const todayKey = dt(Date.now());
    const frag = document.createDocumentFragment();

    for (let i = 0; i < dayOfWeek; i++) {
        const emptyCell = document.createElement("div");
        emptyCell.className = "cal-day empty";
        frag.appendChild(emptyCell);
    }

    for (let d = 1; d <= lastDay.getDate(); d++) {
        const dateObj = new Date(year, month, d);
        const k = dt(dateObj.getTime());
        const ms = perDay[k] || 0;
        const hours = durHM(ms);

        const cell = document.createElement("div");
        cell.className = "cal-day";
        let lvl = "h0";
        if (ms > 0) {
            if (ms < normMs()) lvl = "h1";
            else if (ms === normMs()) lvl = "h3";
            else lvl = "h4";
        }
        cell.classList.add(lvl);
        if (k === todayKey) cell.classList.add("today");

        cell.innerHTML = `<span class="num">${d}</span><span class="val">${ms > 0 ? hours : '—'}</span>${ms > 0 ? '<span class="cal-dot"></span>' : ''}`;
        frag.appendChild(cell);
    }
    grid.appendChild(frag);
}

function renderHeatmapView(container) {
    container.innerHTML = `
    <div class="act-card">
      <div class="act-head">
        <div>
          <div class="act-title">🔥 Активность по дням</div>
          <div style="font-size:11px;color:var(--mute);margin-top:2px" id="heat-range-txt">26 недель</div>
        </div>
      </div>
      <div class="heat-grid" id="heat-grid"></div>
      <div class="heat-legend">
        <span><i class="heat-cell h0"></i>нет</span>
        <span><i class="heat-cell h1"></i>мало</span>
        <span><i class="heat-cell h2"></i>полдня</span>
        <span><i class="heat-cell h3"></i>норма</span>
        <span><i class="heat-cell h4"></i>переработка</span>
      </div>
    </div>
  `;

    const grid = $("heat-grid");
    if (!grid) return;
    const weeks = 26;
    const today = startOfDay(new Date());
    const end = new Date(today);
    const dayEnd = end.getDay();
    end.setDate(end.getDate() + (6 - dayEnd));
    const start = new Date(end);
    start.setDate(start.getDate() - (weeks * 7 - 1));

    const perDay = {};
    log.forEach(r => {
        if (r.type === "off" || r.type === "sick") return;
        const k = dayKey(r.start);
        perDay[k] = (perDay[k] || 0) + (r.end - r.start);
    });

    const T1 = normMs(), T2 = norm125Ms();
    const todayKey = dt(today.getTime());
    const frag = document.createDocumentFragment();

    for (let i = 0; i < weeks * 7; i++) {
        const d = new Date(start);
        d.setDate(d.getDate() + i);
        const cell = document.createElement("div");
        cell.className = "heat-cell";
        const k = dt(d.getTime());
        const ms = perDay[k] || 0;
        let lvl = 0;
        if (ms > 0) {
            if (ms < T1 * 0.5) lvl = 1;
            else if (ms < T1) lvl = 2;
            else if (ms < T2) lvl = 3;
            else lvl = 4;
        }
        cell.classList.add("h" + lvl);
        if (k === todayKey) cell.classList.add("today");
        cell.title = k + ": " + durHours(ms);
        frag.appendChild(cell);
    }
    grid.appendChild(frag);
    if ($("heat-range-txt")) $("heat-range-txt").textContent = dt(start.getTime()) + " — " + dt(end.getTime());
}

function renderCardsView(container) {
    const year = calCurrentDate.getFullYear();
    const month = calCurrentDate.getMonth();
    const startSun = settings.firstDayOfWeek === 0;

    container.innerHTML = `
    <div class="act-card">
      <div class="act-head">
        <button class="icon-btn" id="cards-prev">◄</button>
        <div class="act-title">Недели: ${MONTH_NAMES[month]} ${year}</div>
        <button class="icon-btn" id="cards-next">►</button>
      </div>
      <div class="weeks-container" id="weeks-list"></div>
    </div>
  `;

    if ($("cards-prev")) $("cards-prev").onclick = () => { calCurrentDate.setMonth(calCurrentDate.getMonth() - 1); renderActivityView(); };
    if ($("cards-next")) $("cards-next").onclick = () => { calCurrentDate.setMonth(calCurrentDate.getMonth() + 1); renderActivityView(); };

    const list = $("weeks-list");
    if (!list) return;
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);

    const perDay = {};
    log.forEach(r => {
        if (r.type === "off" || r.type === "sick") return;
        const k = dayKey(r.start);
        perDay[k] = (perDay[k] || 0) + (r.end - r.start);
    });

    const weekNames = startSun
        ? ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"]
        : ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

    let curr = new Date(firstDay);
    let weekNum = 1;

    while (curr <= lastDay) {
        const weekDays = [];
        for (let i = 0; i < 7; i++) {
            if (curr.getMonth() === month) {
                weekDays.push(new Date(curr));
            }
            curr.setDate(curr.getDate() + 1);
            const dayIndex = curr.getDay();
            if ((startSun && dayIndex === 0) || (!startSun && dayIndex === 1)) break;
        }

        let weekTotalMs = 0;
        weekDays.forEach(d => { weekTotalMs += perDay[dt(d.getTime())] || 0; });

        const normWeekMs = 5 * settings.dailyNorm * HOUR;
        const pct = Math.min(100, Math.round((weekTotalMs / normWeekMs) * 100));

        const card = document.createElement("div");
        card.className = "week-card";

        let daysHtml = "";
        weekDays.forEach(d => {
            const ms = perDay[dt(d.getTime())] || 0;
            const dayIdx = startSun ? d.getDay() : (d.getDay() + 6) % 7;
            daysHtml += `
        <div class="week-day-item ${ms > 0 ? 'has-work' : ''}">
          <span class="w-name">${weekNames[dayIdx]} ${d.getDate()}</span>
          <span class="w-val">${ms > 0 ? durHM(ms) : '—'}</span>
        </div>
      `;
        });

        card.innerHTML = `
      <div class="week-head">
        <span>Неделя ${weekNum++}</span>
        <span>${durHours(weekTotalMs)}</span>
      </div>
      <div class="week-bar"><i style="width:${pct}%"></i></div>
      <div class="week-days-row">${daysHtml}</div>
    `;
        list.appendChild(card);
    }
}

function renderDonutView(container) {
    const year = calCurrentDate.getFullYear();
    const month = calCurrentDate.getMonth();

    container.innerHTML = `
    <div class="act-card">
      <div class="act-head">
        <button class="icon-btn" id="donut-prev">◄</button>
        <div class="act-title">${MONTH_NAMES[month]} ${year}</div>
        <button class="icon-btn" id="donut-next">►</button>
      </div>
      <div class="donut-wrap">
        <div class="donut-chart-box" id="donut-box"></div>
        <div class="donut-stats-grid" id="donut-stats"></div>
      </div>
    </div>
  `;

    if ($("donut-prev")) $("donut-prev").onclick = () => { calCurrentDate.setMonth(calCurrentDate.getMonth() - 1); renderActivityView(); };
    if ($("donut-next")) $("donut-next").onclick = () => { calCurrentDate.setMonth(calCurrentDate.getMonth() + 1); renderActivityView(); };

    const mStart = new Date(year, month, 1, 0, 0, 0, 0).getTime();
    const mEnd = new Date(year, month + 1, 0, 23, 59, 59, 999).getTime();

    const monthLog = log.filter(r => r.start >= mStart && r.start <= mEnd);
    const cc = calc();

    let t100 = 0, t125 = 0, t150 = 0, totalMs = 0;
    monthLog.forEach(r => {
        const c = cc[r.id] || { d: r.end - r.start, a: 0, b: 0, c: 0 };
        totalMs += c.d;
        t100 += c.a;
        t125 += c.b;
        t150 += c.c;
    });

    const box = $("donut-box");
    const stats = $("donut-stats");
    if (!box || !stats) return;

    const r = 65, circ = 2 * Math.PI * r;
    let p100 = totalMs ? (t100 / totalMs) * circ : 0;
    let p125 = totalMs ? (t125 / totalMs) * circ : 0;
    let p150 = totalMs ? (t150 / totalMs) * circ : 0;

    box.innerHTML = `
    <svg viewBox="0 0 160 160">
      <circle cx="80" cy="80" r="${r}" fill="none" stroke="var(--line)" stroke-width="16"/>
      <circle cx="80" cy="80" r="${r}" fill="none" stroke="var(--go2)" stroke-width="16"
              stroke-dasharray="${p100} ${circ - p100}" stroke-dashoffset="0"/>
      <circle cx="80" cy="80" r="${r}" fill="none" stroke="var(--acc)" stroke-width="16"
              stroke-dasharray="${p125} ${circ - p125}" stroke-dashoffset="-${p100}"/>
      <circle cx="80" cy="80" r="${r}" fill="none" stroke="var(--stop)" stroke-width="16"
              stroke-dasharray="${p150} ${circ - p150}" stroke-dashoffset="-${p100 + p125}"/>
    </svg>
    <div class="donut-center">
      <span class="donut-center-val">${durHM(totalMs)}</span>
      <span class="donut-center-lbl">всего</span>
    </div>
  `;

    stats.innerHTML = `
    <div class="donut-stat-item">
      <div class="d-lbl" style="color:var(--go2)">100%</div>
      <div class="d-val">${durHM(t100)}</div>
    </div>
    <div class="donut-stat-item">
      <div class="d-lbl" style="color:var(--acc)">125%</div>
      <div class="d-val">${durHM(t125)}</div>
    </div>
    <div class="donut-stat-item">
      <div class="d-lbl" style="color:var(--stop)">150%</div>
      <div class="d-val">${durHM(t150)}</div>
    </div>
  `;
}

/* ============================== TIMER & REAL CLOCK LOOP ============================== */
let raf = null;

function checkNotifications(elapsed) {
    if (!settings.notifyEnable) return;
    const totalMs = tsumLog + elapsed;
    const T1 = normMs();
    const T2 = norm125Ms();

    if (totalMs >= T1 && !notifiedMilestones.m100) {
        notifiedMilestones.m100 = true;
        triggerNotification("Норма выполнена! 🎉", "Вы отработали дневную норму " + settings.dailyNorm + " ч.");
    }
    if (totalMs >= T2 && !notifiedMilestones.m125) {
        notifiedMilestones.m125 = true;
        triggerNotification("Пошла переработка 125%! ⚡", "Превышена норма первого уровня.");
    }
    if (totalMs >= T2 + (3 * HOUR) && !notifiedMilestones.m150) {
        notifiedMilestones.m150 = true;
        triggerNotification("Максимальная переработка 150%! 🔥", "Рекомендуется завершить смену.");
    }
}

function frame() {
    if (startTs === null) { raf = null; return; }
    const elapsed = Date.now() - startTs;
    const f = (elapsed % 60000) / 60000, a = f * 2 * Math.PI;
    if ($("sw")) $("sw").style.strokeDasharray = (f * 100) + " " + (100 - f * 100);
    const d = $("dot");
    if (d) {
        d.setAttribute("cx", (100 + 98 * Math.cos(a)).toFixed(2));
        d.setAttribute("cy", (100 + 98 * Math.sin(a)).toFixed(2));
        d.setAttribute("opacity", "1");
    }
    if ($("clock")) $("clock").textContent = dur(elapsed);
    ring(tsumLog + elapsed);
    checkNotifications(elapsed);
    raf = requestAnimationFrame(frame);
}

function updateRealClock() {
    const rc = $("real-clock");
    if (rc) rc.textContent = tm(Date.now());
}

function loop() {
    document.body.classList.toggle("running", startTs !== null);
    if (startTs === null) {
        if ($("sw")) $("sw").style.strokeDasharray = "0 100";
        if ($("dot")) $("dot").setAttribute("opacity", "0");
        if ($("clock")) $("clock").textContent = "00:00:00";
        ring(tsumLog);
    } else if (!raf) {
        raf = requestAnimationFrame(frame);
    }

    if (tick) clearInterval(tick);
    updateRealClock();
    tick = setInterval(() => {
        updateRealClock();
    }, 500);
}

/* ============================== TABS ============================== */
function tab(n) {
    const screens = { t: $("t-screen"), h: $("h-screen"), a: $("a-screen"), m: $("m-screen") };
    const buttons = { t: $("n-t"), h: $("n-h"), a: $("n-a"), m: $("n-m") };

    ["t", "h", "a", "m"].forEach(k => {
        if (screens[k]) {
            if (k === n) {
                screens[k].removeAttribute("hidden");
                screens[k].scrollTop = 0;
            } else {
                screens[k].setAttribute("hidden", "");
            }
        }
        if (buttons[k]) {
            buttons[k].classList.toggle("on", k === n);
        }
    });

    if (n === "a") {
        setTimeout(() => {
            drawBarChart();
            renderActivityView();
        }, 50);
    }
}

/* ============================== MANUAL ============================== */
function manual() {
    const d = $("md") ? $("md").value : "";
    const type = $("m-type") ? $("m-type").value : "work";
    if (!d) return null;

    const [y, mo, da] = d.split("-").map(Number);

    if (type !== "work") {
        const st = new Date(y, mo - 1, da, 8, 0, 0, 0).getTime();
        let duration = 0;
        if (type === "holiday") {
            duration = 8.5 * HOUR;
        }
        return {
            id: Date.now() + Math.floor(Math.random() * 10000),
            start: st,
            end: st + duration,
            type: type
        };
    }

    const a = $("ms") ? $("ms").value : "", b = $("me") ? $("me").value : "";
    if (!a || !b) return null;

    const st = new Date(y, mo - 1, da, +a.slice(0, 2), +a.slice(3, 5), 0, 0).getTime();
    let en = new Date(y, mo - 1, da, +b.slice(0, 2), +b.slice(3, 5), 0, 0).getTime(), next = false;
    if (en <= st) { en += 864e5; next = true; }
    return { id: Date.now() + Math.floor(Math.random() * 10000), start: st, end: en, type: "work", next };
}

function preview() {
    const type = $("m-type") ? $("m-type").value : "work";
    const timeRow = $("m-time-row");
    if (timeRow) {
        timeRow.style.display = type === "work" ? "grid" : "none";
    }

    const r = manual();
    if (!r) {
        if ($("pv")) $("pv").textContent = type === "work" ? "Введите число, начало и конец" : "Выберите число";
        if ($("add")) $("add").disabled = true;
        return;
    }

    if ($("pv")) {
        if (r.type === "off") {
            $("pv").innerHTML = "Тип: <b>Выходной</b><br>Длительность: <b>0 ч</b>";
        } else if (r.type === "sick") {
            $("pv").innerHTML = "Тип: <b>Больничный</b><br>Длительность: <b>0 ч</b>";
        } else if (r.type === "holiday") {
            $("pv").innerHTML = "Тип: <b>Праздник</b><br>Длительность: <b>8.5 ч</b> (100%: 8.5 ч)";
        } else {
            const keep = log; log = log.concat([r]); const c = calc()[r.id]; log = keep;
            $("pv").innerHTML = "Длительность: <b>" + dur(c.d) + "</b>" + (r.next ? " (конец на следующий день)" : "") +
                "<br>100%: " + z(c.a) + " · 125%: " + z(c.b) + " · 150%: " + z(c.c);
        }
    }
    if ($("add")) $("add").disabled = false;
}

/* ============================== EDIT ============================== */
let editId = null;

function openEdit(id) {
    const r = log.find(x => x.id === id);
    if (!r) return;
    editId = id;
    if ($("ed-date")) $("ed-date").value = dateInputValue(new Date(r.start));
    if ($("ed-start")) $("ed-start").value = tmv(r.start);
    if ($("ed-end")) $("ed-end").value = tmv(r.end);
    if ($("edit-modal")) $("edit-modal").hidden = false;
}

function saveEdit() {
    const r = log.find(x => x.id === editId);
    if (!r) { if ($("edit-modal")) $("edit-modal").hidden = true; return; }
    const d = $("ed-date") ? $("ed-date").value : "", a = $("ed-start") ? $("ed-start").value : "", b = $("ed-end") ? $("ed-end").value : "";
    if (!d || !a || !b) { alert("Заполните дату, начало и конец"); return; }
    const [y, mo, da] = d.split("-").map(Number);
    const st = new Date(y, mo - 1, da, +a.slice(0, 2), +a.slice(3, 5), 0, 0).getTime();
    let en = new Date(y, mo - 1, da, +b.slice(0, 2), +b.slice(3, 5), 0, 0).getTime();
    if (en <= st) en += 864e5;
    r.start = st; r.end = en;
    log.sort((x, y) => x.start - y.start);
    save(); render();
    if ($("edit-modal")) $("edit-modal").hidden = true;
}

/* ============================== EXPORT (PDF, XLSX, CSV, JSON) ============================== */
function buildMonthList() {
    const set = new Set();
    log.forEach(r => {
        const d = new Date(r.start);
        set.add(d.getFullYear() + "-" + p2(d.getMonth() + 1));
    });
    const arr = [...set].sort().reverse();
    const sel = $("exp-month-select");
    if (!sel) return;
    sel.innerHTML = "";

    const allOpt = document.createElement("option");
    allOpt.value = "all";
    allOpt.textContent = "Вся история";
    sel.appendChild(allOpt);

    arr.forEach(key => {
        const [y, m] = key.split("-").map(Number);
        const opt = document.createElement("option");
        opt.value = key;
        opt.textContent = MONTH_NAMES[m - 1] + " " + y;
        sel.appendChild(opt);
    });
}

function openExportModal() {
    if (!log.length) { alert("Нет записей для экспорта"); return; }
    buildMonthList();
    if ($("export-modal")) $("export-modal").hidden = false;
}
function closeExportModal() { if ($("export-modal")) $("export-modal").hidden = true; }

function exportList() {
    const val = $("exp-month-select") ? $("exp-month-select").value : "all";
    if (!val || val === "all") return log.slice();

    const [y, m] = val.split("-").map(Number);
    const from = new Date(y, m - 1, 1, 0, 0, 0, 0).getTime();
    const to = new Date(y, m, 0, 23, 59, 59, 999).getTime();
    return log.filter(r => r.start >= from && r.start <= to);
}

function exportPdf() {
    const list = exportList();
    if (!list.length) { alert("В выбранном периоде нет записей"); return; }
    const cc = calc();
    let tot = { d: 0, a: 0, b: 0, c: 0 };

    let rowsHtml = "";
    list.forEach((r, i) => {
        const c = cc[r.id] || { d: r.end - r.start, a: 0, b: 0, c: 0 };
        tot.d += c.d; tot.a += c.a; tot.b += c.b; tot.c += c.c;
        let stVal = tmv(r.start), enVal = tmv(r.end);
        if (r.type === "off") { stVal = "Выходной"; enVal = "-"; }
        else if (r.type === "sick") { stVal = "Больничный"; enVal = "-"; }
        else if (r.type === "holiday") { stVal = "Праздник"; enVal = "8.5 ч"; }

        rowsHtml += `<tr>
      <td>${i + 1}</td>
      <td>${dt(r.start)}</td>
      <td>${stVal}</td>
      <td>${enVal}</td>
      <td><b>${dur(c.d).slice(0, 5)}</b></td>
      <td>${z(c.a) !== "–" ? z(c.a).slice(0, 5) : "–"}</td>
      <td>${z(c.b) !== "–" ? z(c.b).slice(0, 5) : "–"}</td>
      <td>${z(c.c) !== "–" ? z(c.c).slice(0, 5) : "–"}</td>
    </tr>`;
    });

    const win = window.open("", "_blank");
    win.document.write(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>Учёт рабочего времени — Отчёт</title>
      <style>
        body { font-family: Arial, sans-serif; padding: 20px; color: #111; }
        h1 { margin-bottom: 4px; font-size: 22px; }
        .sub { color: #666; font-size: 13px; margin-bottom: 20px; }
        table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 13px; }
        th, td { border: 1px solid #ccc; padding: 8px 10px; text-align: left; }
        th { background: #f0f4f1; font-weight: bold; }
        tfoot td { font-weight: bold; background: #e6eee8; }
        @media print {
          body { padding: 0; }
        }
      </style>
    </head>
    <body>
      <h1>⏱ Табель учёта рабочего времени</h1>
      <div class="sub">Период: ${dt(list[0].start)} — ${dt(list[list.length - 1].start)} | Сформировано: ${new Date().toLocaleString("ru-RU")}</div>
      <table>
        <thead>
          <tr><th>№</th><th>Дата</th><th>Начало</th><th>Конец</th><th>Всего</th><th>100%</th><th>125%</th><th>150%</th></tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
        <tfoot>
          <tr>
            <td colspan="4">Итого</td>
            <td>${dur(tot.d)}</td>
            <td>${z(tot.a)}</td>
            <td>${z(tot.b)}</td>
            <td>${z(tot.c)}</td>
          </tr>
        </tfoot>
      </table>
      <script>window.onload = function() { window.print(); }</script>
    </body>
    </html>
  `);
    win.document.close();
    closeExportModal();
}

async function exportXlsx() {
    const list = exportList();
    if (!list.length) { alert("В выбранном периоде нет записей"); return; }
    if (typeof XLSX === "undefined") { alert("Не удалось загрузить Excel-модуль"); return; }

    const cc = calc();
    const tot = { d: 0, a: 0, b: 0, c: 0 };

    const aoa = [];
    aoa.push(["Учёт рабочего времени"]);
    aoa.push(["Период:", dt(list[0].start) + " — " + dt(list[list.length - 1].start)]);
    aoa.push(["Сформировано:", new Date().toLocaleString("ru-RU")]);
    aoa.push(["Норма дня, ч:", settings.dailyNorm]);
    aoa.push(["Норма месяца, ч:", settings.monthlyNorm]);
    aoa.push([]);
    aoa.push(["№", "Число", "Начало", "Конец", "За день", "100%", "125%", "150%"]);
    const headerRowIdx = aoa.length - 1;

    list.forEach((r, i) => {
        const c = cc[r.id] || { d: r.end - r.start, a: 0, b: 0, c: 0 };
        tot.d += c.d; tot.a += c.a; tot.b += c.b; tot.c += c.c;

        let stVal = tmv(r.start);
        let enVal = tmv(r.end);
        if (r.type === "off") { stVal = "Выходной"; enVal = "-"; }
        else if (r.type === "sick") { stVal = "Больничный"; enVal = "-"; }
        else if (r.type === "holiday") { stVal = "Праздник"; enVal = "8.5 ч"; }

        aoa.push([
            i + 1,
            dt(r.start),
            stVal,
            enVal,
            dur(c.d).slice(0, 5),
            z(c.a) !== "–" ? z(c.a).slice(0, 5) : "–",
            z(c.b) !== "–" ? z(c.b).slice(0, 5) : "–",
            z(c.c) !== "–" ? z(c.c).slice(0, 5) : "–"
        ]);
    });

    const totalRowIdx = aoa.length;
    aoa.push([
        "", "Итого", "", "",
        dur(tot.d),
        z(tot.a),
        z(tot.b),
        z(tot.c)
    ]);

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = [
        { wch: 5 }, { wch: 12 }, { wch: 12 }, { wch: 12 },
        { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 10 }
    ];
    ws["!rows"] = [];
    ws["!rows"][headerRowIdx] = { hpt: 22 };
    ws["!rows"][totalRowIdx] = { hpt: 22 };

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Время");

    const name = "uchet-vremeni.xlsx";
    const P = window.Capacitor && Capacitor.Plugins;
    if (P && P.Filesystem && P.Share) {
        const b64 = XLSX.write(wb, { bookType: "xlsx", type: "base64", cellStyles: true });
        await P.Filesystem.writeFile({ path: name, data: b64, directory: "CACHE" });
        const u = await P.Filesystem.getUri({ path: name, directory: "CACHE" });
        await P.Share.share({ title: "Учёт времени", url: u.uri });
    } else {
        XLSX.writeFile(wb, name, { cellStyles: true });
    }
    closeExportModal();
}

async function exportJson() {
    const list = exportList();
    if (!list.length) { alert("В выбранном периоде нет записей"); return; }
    const name = "uchet-vremeni-backup.json";
    const jsonStr = JSON.stringify({ version: 1, exportedAt: Date.now(), settings, log: list }, null, 2);
    const P = window.Capacitor && Capacitor.Plugins;
    if (P && P.Filesystem && P.Share) {
        const bytes = new TextEncoder().encode(jsonStr);
        let bin = ""; for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        const b64 = btoa(bin);
        await P.Filesystem.writeFile({ path: name, data: b64, directory: "CACHE" });
        const u = await P.Filesystem.getUri({ path: name, directory: "CACHE" });
        await P.Share.share({ title: "Резервная копия", url: u.uri });
    } else {
        const blob = new Blob([jsonStr], { type: "application/json" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
    closeExportModal();
}

async function exportCsv() {
    const list = exportList();
    if (!list.length) { alert("В выбранном периоде нет записей"); return; }
    const cc = calc();
    const escapeCsv = (val) => `"${String(val).replace(/"/g, '""')}"`;

    const lines = [["№", "Число", "Начало", "Конец", "За день", "100%", "125%", "150%"].map(escapeCsv).join(",")];
    list.forEach((r, i) => {
        const c = cc[r.id] || { d: r.end - r.start, a: 0, b: 0, c: 0 };
        let stVal = tmv(r.start);
        let enVal = tmv(r.end);
        if (r.type === "off") { stVal = "Выходной"; enVal = "-"; }
        else if (r.type === "sick") { stVal = "Больничный"; enVal = "-"; }
        else if (r.type === "holiday") { stVal = "Праздник"; enVal = "8.5 ч"; }

        lines.push([
            i + 1, dt(r.start), stVal, enVal,
            dur(c.d).slice(0, 5),
            z(c.a) !== "–" ? z(c.a).slice(0, 5) : "–",
            z(c.b) !== "–" ? z(c.b).slice(0, 5) : "–",
            z(c.c) !== "–" ? z(c.c).slice(0, 5) : "–"
        ].map(escapeCsv).join(","));
    });
    const text = lines.join("\n");
    try {
        await navigator.clipboard.writeText(text);
        alert("CSV скопирован. Открой Google Таблицы и вставь (Ctrl+V / ⌘V).");
    } catch (e) {
        alert("Не удалось скопировать. Вот данные:\n\n" + text);
    }
    closeExportModal();
}

/* ============================== IMPORT ============================== */
if ($("btn-import")) {
    $("btn-import").onclick = () => { if ($("file-import")) { $("file-import").value = ""; $("file-import").click(); buzz(); } };
}
if ($("file-import")) {
    $("file-import").onchange = e => { const f = e.target.files && e.target.files[0]; if (f) handleFileImport(f); };
}

function parseDateCell(val) {
    if (val === undefined || val === null || val === "") return null;
    if (val instanceof Date) return { y: val.getFullYear(), m: val.getMonth(), d: val.getDate() };
    if (typeof val === "number" && typeof XLSX !== "undefined" && XLSX.SSF) {
        const p = XLSX.SSF.parse_date_code(val);
        if (p && p.y >= 2000) return { y: p.y, m: p.m - 1, d: p.d };
    }
    const s = String(val).trim();
    const m1 = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
    if (m1) { const yr = +m1[3] < 100 ? 2000 + Number(m1[3]) : +m1[3]; return { y: yr, m: +m1[2] - 1, d: +m1[1] }; }
    const m2 = s.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/);
    if (m2) return { y: +m2[1], m: +m2[2] - 1, d: +m2[3] };
    return null;
}

function parseTimeCell(val) {
    if (val === undefined || val === null || val === "") return null;
    if (val instanceof Date) return { h: val.getHours(), m: val.getMinutes(), s: val.getSeconds() };
    if (typeof val === "number" && typeof XLSX !== "undefined" && XLSX.SSF) {
        const p = XLSX.SSF.parse_date_code(val);
        if (p) return { h: p.H, m: p.M, s: p.S };
    }
    const s = String(val).trim();
    const m = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (m) return { h: +m[1], m: +m[2], s: m[3] ? +m[3] : 0 };
    return null;
}

function parseExcelRows(rawRows) {
    if (!rawRows || !rawRows.length) return [];
    let dateCol = -1, startCol = -1, endCol = -1, startRow = 0;
    for (let r = 0; r < Math.min(10, rawRows.length); r++) {
        const row = rawRows[r] || [];
        for (let c = 0; c < row.length; c++) {
            const cell = String(row[c] || "").toLowerCase().trim();
            if (cell.includes("числ") || cell.includes("дат") || cell === "date") dateCol = c;
            if (cell.includes("нач") || cell.includes("старт") || cell === "start") startCol = c;
            if (cell.includes("кон") || cell.includes("стоп") || cell === "end") endCol = c;
        }
        if (dateCol !== -1 && startCol !== -1 && endCol !== -1) { startRow = r + 1; break; }
    }
    if (dateCol === -1) dateCol = 1;
    if (startCol === -1) startCol = 2;
    if (endCol === -1) endCol = 3;
    const result = [];
    for (let r = startRow; r < rawRows.length; r++) {
        const row = rawRows[r] || [];
        const rowText = row.join(" ").toLowerCase();
        if (rowText.includes("итого") || rowText.includes("всего") || rowText.includes("total")) continue;
        const dObj = parseDateCell(row[dateCol]);
        const sObj = parseTimeCell(row[startCol]);
        const eObj = parseTimeCell(row[endCol]);
        if (!dObj || !sObj || !eObj) continue;
        const startTs = new Date(dObj.y, dObj.m, dObj.d, sObj.h, sObj.m, sObj.s).getTime();
        let endTs = new Date(dObj.y, dObj.m, dObj.d, eObj.h, eObj.m, eObj.s).getTime();
        if (endTs <= startTs) endTs += 86400000;
        result.push({ id: startTs + Math.floor(Math.random() * 10000), start: startTs, end: endTs, type: "work" });
    }
    return result;
}

function handleFileImport(file) {
    if (!file) return;
    const isJson = file.name.toLowerCase().endsWith(".json");
    const reader = new FileReader();
    if (isJson) {
        reader.onload = e => {
            try {
                const parsed = JSON.parse(e.target.result);
                const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.log) ? parsed.log : []);
                const valid = list.filter(x => x && x.start && x.end !== undefined).map(x => ({
                    id: x.id || (x.start + Math.floor(Math.random() * 10000)),
                    start: +x.start,
                    end: +x.end,
                    type: x.type || "work"
                }));
                if (parsed && parsed.settings) {
                    const s = parsed.settings;
                    settings = {
                        dailyNorm: parseFloat(s.dailyNorm) > 0 ? parseFloat(s.dailyNorm) : DEFAULT_SETTINGS.dailyNorm,
                        monthlyNorm: parseFloat(s.monthlyNorm) > 0 ? parseFloat(s.monthlyNorm) : DEFAULT_SETTINGS.monthlyNorm,
                        firstDayOfWeek: s.firstDayOfWeek !== undefined ? Number(s.firstDayOfWeek) : DEFAULT_SETTINGS.firstDayOfWeek,
                        activityStyle: s.activityStyle || DEFAULT_SETTINGS.activityStyle,
                        theme: s.theme || DEFAULT_SETTINGS.theme,
                        notifyEnable: s.notifyEnable !== undefined ? !!s.notifyEnable : DEFAULT_SETTINGS.notifyEnable
                    };
                    saveSettings();
                }
                showImportModal(file.name, valid);
            } catch (err) { alert("Ошибка чтения JSON: " + err.message); }
        };
        reader.readAsText(file);
    } else {
        reader.onload = e => {
            try {
                if (typeof XLSX === "undefined") { alert("Модуль Excel не загружен"); return; }
                const data = new Uint8Array(e.target.result);
                const wb = XLSX.read(data, { type: "array" });
                const sheet = wb.Sheets[wb.SheetNames[0]];
                const rawRows = XLSX.utils.sheet_to_json(sheet, { header: 1 });
                const valid = parseExcelRows(rawRows);
                showImportModal(file.name, valid);
            } catch (err) { alert("Ошибка чтения Excel: " + err.message); }
        };
        reader.readAsArrayBuffer(file);
    }
}

function showImportModal(fileName, records) {
    if (!records.length) {
        alert("В файле «" + fileName + "» не найдено записей. Проверьте столбцы «Число», «Начало», «Конец».");
        return;
    }
    pendingImport = records.sort((a, b) => a.start - b.start);
    const totalMs = pendingImport.reduce((acc, r) => acc + (r.end - r.start), 0);
    const firstD = dt(pendingImport[0].start), lastD = dt(pendingImport[pendingImport.length - 1].start);
    if ($("import-summary")) {
        $("import-summary").innerHTML =
            `<b>Файл:</b> ${fileName}<br>` +
            `<b>Найдено смен:</b> ${pendingImport.length}<br>` +
            `<b>Период:</b> ${firstD} — ${lastD}<br>` +
            `<b>Суммарно:</b> ${dur(totalMs)}<br>` +
            `<span style="color:var(--mute)">Текущих записей: ${log.length}</span>`;
    }
    if ($("import-modal")) $("import-modal").hidden = false;
    buzz();
}

/* ============================== AUTOBACKUP ============================== */
async function tryAutoBackup() {
    if (!window.showDirectoryPicker) return;
    const last = +localStorage.getItem(KEY_BACKUP) || 0;
    const week = 7 * 24 * 60 * 60 * 1000;
    if (Date.now() - last < week) return;
    if (!log.length) return;

    const ok = confirm("Прошла неделя с последнего бэкапа. Сохранить резервную копию в папку?");
    if (!ok) { localStorage.setItem(KEY_BACKUP, String(Date.now())); return; }
    try {
        const dir = await window.showDirectoryPicker({ mode: "readwrite" });
        const name = "uchet-vremeni-" + new Date().toISOString().slice(0, 10) + ".json";
        const fh = await dir.getFileHandle(name, { create: true });
        const w = await fh.createWritable();
        await w.write(JSON.stringify({ version: 1, exportedAt: Date.now(), settings, log }, null, 2));
        await w.close();
        localStorage.setItem(KEY_BACKUP, String(Date.now()));
        alert("Бэкап сохранён: " + name);
    } catch (e) {}
}

/* ============================== EVENTS ============================== */
if ($("toggle")) {
    $("toggle").onclick = () => {
        buzz();
        if (startTs === null) {
            const v = $("st") ? $("st").value : "";
            let t = Date.now();
            if (v) {
                const d = new Date();
                d.setHours(+v.slice(0, 2), +v.slice(3, 5), 0, 0);
                t = d.getTime();
            }
            startTs = t;
            notifiedMilestones = { m100: false, m125: false, m150: false };
            if ($("st")) $("st").value = "";
        } else {
            const end = Date.now();
            log.push({ id: end + Math.floor(Math.random() * 10000), start: startTs, end, type: "work" });
            startTs = null;
        }
        save(); render(); loop();
    };
}

if ($("st")) {
    $("st").onchange = () => {
        const v = $("st").value;
        if (startTs === null) { render(); return; }
        if (!v) { render(); return; }
        const d = new Date(startTs);
        d.setHours(+v.slice(0, 2), +v.slice(3, 5), 0, 0);
        startTs = d.getTime(); save(); render(); loop();
    };
}

if ($("clr")) $("clr").onclick = () => { if ($("st")) $("st").value = ""; render(); };

if ($("n-t")) $("n-t").onclick = () => tab("t");
if ($("n-h")) $("n-h").onclick = () => tab("h");
if ($("n-a")) $("n-a").onclick = () => tab("a");
if ($("n-m")) $("n-m").onclick = () => {
    if ($("md") && !$("md").value) { const n = new Date(); $("md").value = dateInputValue(n); }
    tab("m"); preview();
};

["md", "ms", "me"].forEach(i => {
    if ($(i))$(i).oninput = preview;
});
if ($("m-type")) $("m-type").onchange = preview;

if ($("add")) {
    $("add").onclick = () => {
        const r = manual(); if (!r) return;
        log.push({ id: r.id, start: r.start, end: r.end, type: r.type });
        log.sort((x, y) => x.start - y.start);
        if ($("ms")) $("ms").value = "";
        if ($("me")) $("me").value = "";
        save(); render(); preview(); tab("h"); buzz();
    };
}

if ($("clear")) {
    $("clear").onclick = () => {
        if (confirm("Удалить все записи без возможности отмены?")) {
            log = []; save(); render();
        }
    };
}

if ($("btn-settings")) {
    $("btn-settings").onclick = () => {
        if ($("cfg-daily")) $("cfg-daily").value = settings.dailyNorm;
        if ($("cfg-monthly")) $("cfg-monthly").value = settings.monthlyNorm;
        if ($("cfg-first-day")) $("cfg-first-day").value = settings.firstDayOfWeek;
        if ($("cfg-activity-style")) $("cfg-activity-style").value = settings.activityStyle || "calendar";
        if ($("cfg-theme")) $("cfg-theme").value = settings.theme || "auto";
        if ($("cfg-notify-enable")) $("cfg-notify-enable").checked = !!settings.notifyEnable;
        if ($("settings-modal")) $("settings-modal").hidden = false;
    };
}

if ($("settings-close")) $("settings-close").onclick = () => { if ($("settings-modal")) $("settings-modal").hidden = true; };
if ($("settings-cancel")) $("settings-cancel").onclick = () => { if ($("settings-modal")) $("settings-modal").hidden = true; };

if ($("settings-save")) {
    $("settings-save").onclick = () => {
        const d = parseFloat($("cfg-daily")?.value);
        const m = parseFloat($("cfg-monthly")?.value);
        const firstDay = $("cfg-first-day") ? Number($("cfg-first-day").value) : 1;
        const style = $("cfg-activity-style") ? $("cfg-activity-style").value : "calendar";
        const theme = $("cfg-theme") ? $("cfg-theme").value : "auto";
        const notifyEnable = $("cfg-notify-enable") ? $("cfg-notify-enable").checked : false;

        if (!(d > 0 && d <= 24)) { alert("Норма дня должна быть 0–24 ч"); return; }
        if (!(m > 0 && m <= 1000)) { alert("Норма месяца должна быть 0–1000 ч"); return; }

        if (notifyEnable && "Notification" in window && Notification.permission !== "granted") {
            Notification.requestPermission();
        }

        settings.dailyNorm = d;
        settings.monthlyNorm = m;
        settings.firstDayOfWeek = firstDay;
        settings.activityStyle = style;
        settings.theme = theme;
        settings.notifyEnable = notifyEnable;

        saveSettings();
        if ($("settings-modal")) $("settings-modal").hidden = true;
        render();
    };
}

if ($("edit-close")) $("edit-close").onclick = () => { if ($("edit-modal")) $("edit-modal").hidden = true; };
if ($("edit-cancel")) $("edit-cancel").onclick = () => { if ($("edit-modal")) $("edit-modal").hidden = true; };
if ($("edit-save")) $("edit-save").onclick = saveEdit;

if ($("btn-export")) $("btn-export").onclick = openExportModal;
if ($("export-close")) $("export-close").onclick = closeExportModal;
if ($("export-cancel")) $("export-cancel").onclick = closeExportModal;

if ($("export-pdf-btn")) $("export-pdf-btn").onclick = exportPdf;
if ($("export-xlsx-btn")) $("export-xlsx-btn").onclick = exportXlsx;
if ($("export-json-btn")) $("export-json-btn").onclick = exportJson;
if ($("export-csv-btn")) $("export-csv-btn").onclick = exportCsv;

if ($("import-close")) $("import-close").onclick = () => { if ($("import-modal")) $("import-modal").hidden = true; pendingImport = []; };
if ($("import-cancel")) $("import-cancel").onclick = () => { if ($("import-modal")) $("import-modal").hidden = true; pendingImport = []; };

if ($("import-apply")) {
    $("import-apply").onclick = () => {
        if (!pendingImport || !pendingImport.length) return;
        const mode = document.querySelector('input[name="import-mode"]:checked')?.value || "merge";
        let count = 0;
        if (mode === "replace") { log = pendingImport.slice(); count = log.length; }
        else {
            const existing = new Set(log.map(r => r.start));
            const toAdd = pendingImport.filter(r => !existing.has(r.start));
            log = log.concat(toAdd).sort((a, b) => a.start - b.start);
            count = toAdd.length;
        }
        save(); render();
        if ($("import-modal")) $("import-modal").hidden = true;
        buzz();
        alert(`Импортировано смен: ${count} (всего: ${log.length})`);
        pendingImport = [];
    };
}

document.addEventListener("visibilitychange", () => { if (!document.hidden) render(); });

/* ============================== INIT ============================== */
loadSettings();
load();
render();
loop();
setSync("Хранится на телефоне");
initSync();
setTimeout(tryAutoBackup, 2000);