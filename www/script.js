/* ============================ CONSTANTS ============================ */
const KEY_LOG = "timeTracker.v1";
const KEY_SETTINGS = "timeTracker.settings.v1";
const KEY_PLACES = "timeTracker.places.v1";
const DEFAULT_SETTINGS = {
    dailyNorm: 8.5, monthlyNorm: 182, firstDayOfWeek: 1,
    activityStyle: "calendar", theme: "auto",
    buttonStyle: "electric", borderStyle: "classic",
    clockStyle: "electric", notifyEnable: false,
    uiMode: "new", salaryEnabled: true,
    spaceStars: true, spaceFlow: true, spacePlanet: true,
    navApp: "waze"
};
let settings = { ...DEFAULT_SETTINGS };
let log = [];
let places = [];
let startTs = null;
let calCurrentDate = new Date();
let notifiedMilestones = { date: null, m100: false, m125: false, m150: false };
let editingId = null;
let editingPlaceId = null;
let activePlaceId = null;
let ref = null;
let lastJson = "";

/* live-состояние таймера */
let tsumLog = 0;          // уже записанное за сегодня
let raf = null;
let lastFrameTs = 0;
let lastSec = -1;
let milestoneFor;         // для какого startTs вехи уже синхронизированы
let lastTsumLog = 0;
let logVersion = 0;
let calcCache = null;

/* ============================ HELPERS ============================ */
const $ = id => document.getElementById(id);
const p2 = n => String(n).padStart(2, "0");
const HOUR = 3600000;
const MONTH_NAMES = ["Январь","Февраль","Март","Апрель","Май","Июнь",
    "Июль","Август","Сентябрь","Октябрь","Ноябрь","Декабрь"];
const TYPE_LABEL = { work: "Обычная смена", off: "Выходной", sick: "Больничный", holiday: "Праздник" };
const fx = () => settings.uiMode !== "classic";
const reduceMotion = () => window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
const escHtml = t => String(t)
    .replace(/\x26/g, "\x26amp;")
    .replace(/\x3c/g, "\x26lt;")
    .replace(/\x22/g, "\x26quot;");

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
const WD_SHORT = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
const wdShort = ts => WD_SHORT[new Date(ts).getDay()];
const tm = ts => { const d = new Date(ts); return p2(d.getHours()) + ":" + p2(d.getMinutes()) + ":" + p2(d.getSeconds()); };
const tmv = ts => { const d = new Date(ts); return p2(d.getHours()) + ":" + p2(d.getMinutes()); };
const dayKey = ts => dt(ts);
const z = v => v > 0 ? dur(v) : "–";
const buzz = () => { try { navigator.vibrate && navigator.vibrate(30); } catch(e) {} };
const normMin = () => Math.round(settings.dailyNorm * 60);
const normMs = () => normMin() * 60000;
const norm125Ms = () => (normMin() + 120) * 60000;
const monthNormMs = () => Math.round(settings.monthlyNorm * 60) * 60000;
const fmtNorm = h => { const m = Math.round(h * 60); return Math.floor(m / 60) + ":" + String(m % 60).padStart(2, "0"); };

function parseNorm(str, maxH, compact) {
    const t = String(str == null ? "" : str).trim().replace(/\s+/g, "");
    let min = null, m;
    if ((m = t.match(/^(\d{1,3}):(\d{1,2})$/))) {
        if (+m[2] > 59) return null;
        min = +m[1] * 60 + +m[2];
    } else if (/^\d+[.,]\d+$/.test(t)) {
        min = Math.round(parseFloat(t.replace(",", ".")) * 60);
    } else if (/^\d+$/.test(t)) {
        const n = +t;
        if (compact && t.length >= 3 && t.length <= 4 && n % 100 <= 59 && Math.floor(n / 100) <= maxH) min = Math.floor(n / 100) * 60 + n % 100;
        else min = n * 60;
    }
    return min !== null && min > 0 && min <= maxH * 60 ? min : null;
}
const noWork = r => r.type === "off" || r.type === "sick";
const localDateValue = (d = new Date()) => d.getFullYear() + "-" + p2(d.getMonth()+1) + "-" + p2(d.getDate());
const fmtIsoDate = iso => {
    const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return String(iso || "");
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return `${m[3]}.${m[2]}.${m[1]} (${WD_SHORT[d.getDay()]})`;
};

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
            dailyNorm: parseFloat(s.dailyNorm) > 0 ? Math.round(parseFloat(s.dailyNorm) * 60) / 60 : DEFAULT_SETTINGS.dailyNorm,
            monthlyNorm: parseFloat(s.monthlyNorm) > 0 ? Math.round(parseFloat(s.monthlyNorm) * 60) / 60 : DEFAULT_SETTINGS.monthlyNorm,
            firstDayOfWeek: s.firstDayOfWeek !== undefined ? Number(s.firstDayOfWeek) : DEFAULT_SETTINGS.firstDayOfWeek,
            activityStyle: s.activityStyle || DEFAULT_SETTINGS.activityStyle,
            theme: s.theme || DEFAULT_SETTINGS.theme,
            buttonStyle: s.buttonStyle || DEFAULT_SETTINGS.buttonStyle,
            borderStyle: s.borderStyle || DEFAULT_SETTINGS.borderStyle,
            clockStyle: s.clockStyle || DEFAULT_SETTINGS.clockStyle,
            notifyEnable: !!s.notifyEnable,
            uiMode: s.uiMode === "classic" ? "classic" : "new",
            salaryEnabled: s.salaryEnabled !== false,
            spaceStars: s.spaceStars !== false,
            spaceFlow: (s.spaceFlow !== undefined ? s.spaceFlow : s.spaceWarp) !== false,
            spacePlanet: s.spacePlanet !== false,
            navApp: s.navApp === "gmaps" ? "gmaps" : "waze"
        };
    } catch(e) { settings = { ...DEFAULT_SETTINGS }; }
    applyUIStyles();
}
function saveSettings() {
    try { localStorage.setItem(KEY_SETTINGS, JSON.stringify(settings)); } catch(e) {}
    applyUIStyles();
}
function applyUIStyles() {
    const theme = ["light", "dark", "space", "neon"].includes(settings.theme) ? settings.theme : "auto";
    if (theme === "auto") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
        meta.setAttribute(
            "content",
            theme === "neon" ? "#05020b" : theme === "space" ? "#05060f" : theme === "light" ? "#f1f5f1" : "#0f1a14"
        );
    }
    const cl = document.body.classList;
    cl.toggle("theme-neon", theme === "neon");
    cl.toggle("mode-classic", settings.uiMode === "classic");
    cl.toggle("no-salary", !settings.salaryEnabled);
    cl.toggle("btn-electric", settings.buttonStyle === "electric");
    cl.toggle("btn-cosmic", settings.buttonStyle === "cosmic");
    cl.toggle("border-electric", settings.borderStyle === "electric");
    cl.toggle("sp-stars", !!settings.spaceStars);
    cl.toggle("sp-flow", !!settings.spaceFlow);
    cl.toggle("sp-planet", !!settings.spacePlanet);
    const badge = $("real-clock-btn");
    if (badge) {
        badge.className = "real-clock-badge style-" + (settings.clockStyle || "electric");
        const iconWrap = badge.querySelector(".rc-icon-container");
        if (iconWrap) {
            if (settings.clockStyle === "classic") iconWrap.innerHTML = "🌐";
            else if (settings.clockStyle === "minimal") iconWrap.innerHTML = "⏱";
            else if (settings.clockStyle === "cosmic") iconWrap.innerHTML = '<span class="orbit-ico"></span>';
            else iconWrap.innerHTML = '<span class="live-dot"></span>';
        }
    }
    if ($("place-nav-app")) $("place-nav-app").value = settings.navApp;
    spaceFxSync();
}


/* ============================ КОСМОС: звёздное небо ============================ */
const SPACE = { raf: 0, stars: [], meteors: [], w: 0, h: 0, flow: 0, last: 0, drawn: 0, nextMeteor: 0 };
const STAR_COLORS = ["#ffffff", "#bfe9ff", "#d9c9ff", "#ffe3b0"];
const spaceActive = () => settings.theme === "space" && settings.uiMode !== "classic" && settings.spaceStars && !reduceMotion();
const newStar = init => ({ x: Math.random() * SPACE.w, y: init ? Math.random() * SPACE.h : -4, z: .2 + Math.random() * .8,
    tw: Math.random() * 6.28, c: STAR_COLORS[(Math.random() * STAR_COLORS.length) | 0] });
function spaceResize() {
    const cv = $("space-canvas");
    if (!cv) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    SPACE.w = window.innerWidth; SPACE.h = window.innerHeight;
    cv.width = SPACE.w * dpr; cv.height = SPACE.h * dpr;
    cv.getContext("2d").setTransform(dpr, 0, 0, dpr, 0, 0);
    SPACE.stars = Array.from({ length: Math.round(Math.min(190, SPACE.w * SPACE.h / 4300)) }, () => newStar(true));
}
function spaceFrame(t) {
    const cv = $("space-canvas");
    if (!cv || !SPACE.raf) return;
    if (t - (SPACE.drawn || 0) < 30) { SPACE.raf = requestAnimationFrame(spaceFrame); return; }
    SPACE.drawn = t;
    const g = cv.getContext("2d");
    const dt = Math.min(.05, (t - (SPACE.last || t)) / 1000);
    SPACE.last = t;
    const ts = $("t-screen");
    const running = document.body.classList.contains("running") && settings.spaceFlow && ts && !ts.hidden;
    SPACE.flow += ((running ? 1 : 0) - SPACE.flow) * .02;
    const W = SPACE.w, H = SPACE.h, fl = SPACE.flow;
    g.clearRect(0, 0, W, H);
    SPACE.stars.forEach(st => {
        st.y += (5 + 14 * st.z) * dt * (1 + .7 * fl);
        st.x -= 2 * st.z * dt * (1 + 2.2 * fl);
        if (st.y > H + 10) { st.x = Math.random() * W; st.y = -4; }
        else if (st.x < -10) { st.x = W + 6; st.y = Math.random() * H; }
        const tw = .45 + .55 * (.5 + .5 * Math.sin(t * .0016 * (1 + st.z * 2) + st.tw));
        g.globalAlpha = Math.min(1, tw * (.5 + st.z * .6) * (1 + .3 * fl));
        g.fillStyle = st.c;
        g.beginPath(); g.arc(st.x, st.y, (.5 + st.z * 1.4) * (1 + .15 * fl), 0, 6.2832); g.fill();
    });
    if (t > SPACE.nextMeteor) {
        SPACE.nextMeteor = t + 4500 + Math.random() * 6000;
        const ang = .5 + Math.random() * .5;
        SPACE.meteors.push({ x: Math.random() * W * .8, y: Math.random() * H * .35, vx: Math.cos(ang) * 520, vy: Math.sin(ang) * 520, life: 0 });
    }
    SPACE.meteors = SPACE.meteors.filter(m => (m.life += dt) < .9);
    SPACE.meteors.forEach(m => {
        m.x += m.vx * dt; m.y += m.vy * dt;
        const k = 1 - m.life / .9, tx = m.x - m.vx * .12, ty = m.y - m.vy * .12;
        const gr = g.createLinearGradient(tx, ty, m.x, m.y);
        gr.addColorStop(0, "rgba(160,210,255,0)"); gr.addColorStop(1, `rgba(255,255,255,${k})`);
        g.globalAlpha = 1; g.strokeStyle = gr; g.lineWidth = 1.8; g.beginPath(); g.moveTo(tx, ty); g.lineTo(m.x, m.y); g.stroke();
    });
    g.globalAlpha = 1;
    SPACE.raf = requestAnimationFrame(spaceFrame);
}
function spaceFxSync() {
    const cv = $("space-canvas");
    if (!cv) return;
    if (spaceActive()) {
        if (!SPACE.raf) { spaceResize(); SPACE.last = 0; SPACE.raf = requestAnimationFrame(spaceFrame); }
    } else if (SPACE.raf) {
        cancelAnimationFrame(SPACE.raf); SPACE.raf = 0;
        cv.getContext("2d").clearRect(0, 0, cv.width, cv.height);
    }
}
window.addEventListener("resize", () => { if (SPACE.raf) spaceResize(); });

/* ============================ STORAGE ============================ */
function load() {
    try {
        const d = JSON.parse(localStorage.getItem(KEY_LOG) || "{}");
        log = d.log || [];
        startTs = d.startTs || null;
    } catch(e) { log = []; startTs = null; }
}
function local() {
    logVersion++;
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

/* ============================ PLACES / NAVIGATION & VISITS ============================ */
function normalizePlace(p) {
    if (!Array.isArray(p.visits)) {
        const initialDate = p.ts ? localDateValue(new Date(p.ts)) : localDateValue();
        p.visits = [{ id: p.ts || Date.now(), date: initialDate }];
    }
    p.visits.sort((a, b) => String(b.date).localeCompare(String(a.date)));
    return p;
}
function loadPlaces() {
    try {
        const raw = JSON.parse(localStorage.getItem(KEY_PLACES) || "[]");
        places = Array.isArray(raw) ? raw.map(normalizePlace) : [];
    } catch (e) { places = []; }
}
function savePlaces() {
    try { localStorage.setItem(KEY_PLACES, JSON.stringify(places)); } catch (e) {}
}
function addPlaceVisit(placeId, dateStr) {
    const place = places.find(p => p.id === placeId);
    if (!place) return false;
    normalizePlace(place);
    const date = dateStr || localDateValue();
    place.visits.unshift({ id: Date.now() + Math.floor(Math.random() * 1000), date });
    place.visits.sort((a, b) => String(b.date).localeCompare(String(a.date)));
    savePlaces();
    renderPlaces();
    if (activePlaceId === placeId && $("place-modal") && !$("place-modal").hidden) {
        renderPlaceModal();
    }
    return true;
}
function wazeUrl(lat, lon) {
    return `https://waze.com/ul?ll=${encodeURIComponent(lat)},${encodeURIComponent(lon)}&navigate=yes`;
}
function gmapsUrl(lat, lon) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(lat)},${encodeURIComponent(lon)}`;
}
function getNavUrl(place, appOverride) {
    const app = appOverride || ($("place-nav-app") && $("place-nav-app").value) || settings.navApp || "waze";
    return app === "gmaps" ? gmapsUrl(place.lat, place.lon) : wazeUrl(place.lat, place.lon);
}
function openExternalNav(url) {
    const cap = window.Capacitor;
    const native = !!(cap && cap.isNativePlatform && cap.isNativePlatform());
    if (native) {
        const B = cap.Plugins && cap.Plugins.Browser;
        if (B && B.open) { B.open({ url }).catch(() => window.open(url, "_system")); return; }
        window.open(url, "_system");
        return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
}
async function sharePlace(place) {
    if (!place) return;
    const navUrl = getNavUrl(place);
    const count = (place.visits || []).length;
    const text = `${place.title} (посещений: ${count})\n${place.lat}, ${place.lon}\n${navUrl}`;
    const cap = window.Capacitor;
    const native = !!(cap && cap.isNativePlatform && cap.isNativePlatform());
    const P = (cap && cap.Plugins) || {};
    if (native && P.Share && P.Share.share) {
        try {
            await P.Share.share({ title: place.title, text, url: navUrl, dialogTitle: "Поделиться местом" });
            return;
        } catch (e) {
            if (/cancel/i.test(String((e && e.message) || e))) return;
        }
    }
    try {
        if (navigator.share) {
            await navigator.share({ title: place.title, text, url: navUrl });
            return;
        }
    } catch (e) {
        if (e && e.name === "AbortError") return;
    }
    try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
            toast("Ссылка и координаты скопированы");
            return;
        }
    } catch (e) {}
    toast("Не удалось открыть меню отправки");
}
async function reverseGeocode(lat, lon) {
    try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 3500);
        const res = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&accept-language=ru`,
            { signal: ctrl.signal }
        );
        clearTimeout(timer);
        if (!res.ok) return "";
        const data = await res.json();
        return data.display_name ? String(data.display_name).split(",").slice(0, 3).join(", ") : "";
    } catch (e) { return ""; }
}
function captureCurrentLocation() {
    if (!navigator.geolocation) {
        toast("Геолокация не поддерживается на этом устройстве");
        return;
    }
    const btn = $("btn-save-loc");
    const titleInput = $("place-new-title");
    const manualTitle = (titleInput ? titleInput.value : "").trim();
    if (btn) btn.disabled = true;
    toast("Определяю координаты…");

    navigator.geolocation.getCurrentPosition(
        async pos => {
            if (btn) btn.disabled = false;
            const lat = Number(pos.coords.latitude.toFixed(6));
            const lon = Number(pos.coords.longitude.toFixed(6));
            const id = Date.now();
            const coordsLabel = `${lat}, ${lon}`;
            const item = {
                id,
                title: manualTitle || coordsLabel,
                address: "",
                lat,
                lon,
                ts: id,
                visits: [{ id, date: localDateValue(new Date(id)) }]
            };
            places.unshift(item);
            if (titleInput) titleInput.value = "";
            savePlaces();
            renderPlaces();
            toast("Точка сохранена");

            const address = await reverseGeocode(lat, lon);
            if (address) {
                const target = places.find(p => p.id === id);
                if (target) {
                    target.address = address;
                    if (!manualTitle && target.title === coordsLabel) {
                        target.title = address;
                    }
                    savePlaces();
                    renderPlaces();
                }
            }
        },
        err => {
            if (btn) btn.disabled = false;
            const msg = err.code === 1
                ? "Доступ к геолокации запрещён"
                : err.code === 3
                    ? "Время ожидания геолокации истекло"
                    : "Не удалось получить геопозицию";
            toast(msg);
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
    );
}
function openPlaceModal(id) {
    const place = places.find(p => p.id === id);
    if (!place) return;
    activePlaceId = id;
    if ($("pm-add-date")) $("pm-add-date").value = localDateValue();
    renderPlaceModal();
    if ($("place-modal")) $("place-modal").hidden = false;
}
function closePlaceModal() {
    if ($("place-modal")) $("place-modal").hidden = true;
    activePlaceId = null;
}
function renderPlaceModal() {
    const place = places.find(p => p.id === activePlaceId);
    if (!place) { closePlaceModal(); return; }
    normalizePlace(place);
    const visits = place.visits;
    const uniqueDays = new Set(visits.map(v => v.date)).size;

    if ($("pm-title")) $("pm-title").textContent = "📍 " + place.title;
    if ($("pm-sub")) $("pm-sub").textContent = `${place.lat}, ${place.lon}`;
    if ($("pm-stats")) {
        $("pm-stats").innerHTML = `
          <div class="pm-stat-box"><b>${visits.length}</b><span>всего раз</span></div>
          <div class="pm-stat-box"><b>${uniqueDays}</b><span>уникальных дней</span></div>
        `;
    }
    const listEl = $("pm-list");
    if (!listEl) return;
    if (!visits.length) {
        listEl.innerHTML = `<div class="places-empty">Посещений пока нет.<br>Нажмите «+1 Посещение», чтобы добавить дату.</div>`;
        return;
    }
    listEl.innerHTML = visits.map((v, idx) => `
      <div class="pm-visit-row" data-vid="${v.id}">
        <span class="pm-idx">${visits.length - idx}.</span>
        <input type="date" class="pm-date-edit" data-edit-visit="${v.id}" value="${escHtml(v.date)}">
        <span class="pm-wd">${escHtml(fmtIsoDate(v.date).slice(-4))}</span>
        <button type="button" class="place-del" data-del-visit="${v.id}" title="Удалить посещение" aria-label="Удалить посещение">×</button>
      </div>
    `).join("");
}
function renderPlaces() {
    const listEl = $("places-list");
    if (!listEl) return;
    const q = ($("place-search")?.value || "").trim().toLowerCase();
    const filtered = places.filter(p => {
        if (!q) return true;
        const visitDates = (p.visits || []).map(v => `${v.date} ${fmtIsoDate(v.date)}`).join(" ");
        const hay = `${p.title} ${p.address || ""} ${p.lat} ${p.lon} ${dt(p.ts)} ${visitDates}`.toLowerCase();
        return hay.includes(q);
    });
    if (!filtered.length) {
        listEl.innerHTML = `<div class="places-empty">${places.length ? "Ничего не найдено по запросу" : "Сохранённых точек пока нет.<br>Нажмите «Сохранить точку», чтобы запомнить текущее место."}</div>`;
        return;
    }
    const currentApp = ($("place-nav-app")?.value || settings.navApp || "waze");
    const altApp = currentApp === "waze" ? "gmaps" : "waze";
    const altLabel = altApp === "gmaps" ? "Maps" : "Waze";

    listEl.innerHTML = filtered.map(p => {
        normalizePlace(p);
        const href = getNavUrl(p, currentApp);
        const altHref = getNavUrl(p, altApp);
        const count = p.visits.length;
        const lastVisit = count ? fmtIsoDate(p.visits[0].date) : `${dt(p.ts)}`;
        const meta = `${lastVisit} · ${p.lat}, ${p.lon}`;
        if (editingPlaceId === p.id) {
            return `
              <div class="place-item editing" data-id="${p.id}">
                <input type="text" class="place-rename-input" data-rename-input="${p.id}" value="${escHtml(p.title)}" maxlength="120" autocomplete="off">
                <div class="place-btns">
                  <button type="button" class="place-save-btn" data-save-place="${p.id}" title="Сохранить название">✓</button>
                  <button type="button" class="place-del" data-cancel-place="${p.id}" title="Отмена">×</button>
                </div>
              </div>`;
        }
        return `
          <div class="place-item" data-id="${p.id}">
            <div class="place-main" data-open-place="${p.id}" role="button" tabindex="0" title="Открыть историю посещений">
              <div class="place-title-row">
                <span class="place-title">${escHtml(p.title)}</span>
                <span class="place-count-badge">×${count}</span>
              </div>
              <div class="place-meta">${escHtml(meta)}</div>
            </div>
            <div class="place-btns">
              <button type="button" class="place-plus1" data-plus-place="${p.id}" title="Добавить +1 посещение сегодня">+1</button>
              <a class="place-alt" href="${href}" data-nav-url="${href}" target="_blank" rel="noopener noreferrer" title="Открыть в ${currentApp === "waze" ? "Waze" : "Maps"}">🧭</a>
              <a class="place-alt" href="${altHref}" data-nav-url="${altHref}" target="_blank" rel="noopener noreferrer" title="Открыть в ${altLabel}">${altLabel}</a>
              <button type="button" class="place-edit" data-edit-place="${p.id}" title="Переименовать" aria-label="Переименовать">✎</button>
              <button type="button" class="place-share" data-share-place="${p.id}" title="Поделиться" aria-label="Поделиться">📤</button>
              <button type="button" class="place-del" data-del="${p.id}" title="Удалить точку" aria-label="Удалить точку">×</button>
            </div>
          </div>`;
    }).join("");

    if (editingPlaceId !== null) {
        const inp = listEl.querySelector(`[data-rename-input="${editingPlaceId}"]`);
        if (inp) { inp.focus(); inp.select(); }
    }
}
function commitPlaceRename(id) {
    const inp = document.querySelector(`[data-rename-input="${id}"]`);
    const target = places.find(p => p.id === id);
    if (inp && target) {
        const val = inp.value.trim();
        if (val) {
            target.title = val;
            savePlaces();
            toast("Название обновлено");
        }
    }
    editingPlaceId = null;
    renderPlaces();
}
function setupPlaces() {
    loadPlaces();
    if ($("place-nav-app")) {
        $("place-nav-app").value = settings.navApp;
        $("place-nav-app").onchange = () => {
            settings.navApp = $("place-nav-app").value === "gmaps" ? "gmaps" : "waze";
            saveSettings();
            renderPlaces();
        };
    }
    if ($("btn-save-loc")) $("btn-save-loc").onclick = captureCurrentLocation;
    if ($("place-new-title")) {
        $("place-new-title").onkeydown = e => {
            if (e.key === "Enter") { e.preventDefault(); captureCurrentLocation(); }
        };
    }
    if ($("place-search")) $("place-search").oninput = renderPlaces;
    if ($("places-list")) {
        $("places-list").addEventListener("click", e => {
            const navLink = e.target.closest("[data-nav-url]");
            if (navLink) {
                e.preventDefault();
                openExternalNav(navLink.dataset.navUrl);
                return;
            }
            const plusBtn = e.target.closest("[data-plus-place]");
            if (plusBtn) {
                buzz();
                const id = Number(plusBtn.dataset.plusPlace);
                if (addPlaceVisit(id, localDateValue())) {
                    toast("+1 посещение (" + dt(Date.now()) + ")");
                }
                return;
            }
            const openBtn = e.target.closest("[data-open-place]");
            if (openBtn) {
                openPlaceModal(Number(openBtn.dataset.openPlace));
                return;
            }
            const editBtn = e.target.closest("[data-edit-place]");
            if (editBtn) {
                editingPlaceId = Number(editBtn.dataset.editPlace);
                renderPlaces();
                return;
            }
            const shareBtn = e.target.closest("[data-share-place]");
            if (shareBtn) {
                const id = Number(shareBtn.dataset.sharePlace);
                const target = places.find(p => p.id === id);
                if (target) sharePlace(target);
                return;
            }
            const saveBtn = e.target.closest("[data-save-place]");
            if (saveBtn) {
                commitPlaceRename(Number(saveBtn.dataset.savePlace));
                return;
            }
            const cancelBtn = e.target.closest("[data-cancel-place]");
            if (cancelBtn) {
                editingPlaceId = null;
                renderPlaces();
                return;
            }
            const delBtn = e.target.closest("[data-del]");
            if (!delBtn) return;
            const id = Number(delBtn.dataset.del);
            places = places.filter(p => p.id !== id);
            if (editingPlaceId === id) editingPlaceId = null;
            if (activePlaceId === id) closePlaceModal();
            savePlaces();
            renderPlaces();
            toast("Точка удалена");
        });
        $("places-list").addEventListener("keydown", e => {
            if (editingPlaceId !== null) {
                if (e.key === "Enter") { e.preventDefault(); commitPlaceRename(editingPlaceId); }
                if (e.key === "Escape") { e.preventDefault(); editingPlaceId = null; renderPlaces(); }
                return;
            }
            const openBtn = e.target.closest("[data-open-place]");
            if (openBtn && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                openPlaceModal(Number(openBtn.dataset.openPlace));
            }
        });
    }

    if ($("pm-close")) $("pm-close").onclick = closePlaceModal;
    if ($("pm-done-btn")) $("pm-done-btn").onclick = closePlaceModal;
    if ($("pm-nav-btn")) $("pm-nav-btn").onclick = () => {
        const place = places.find(p => p.id === activePlaceId);
        if (place) openExternalNav(getNavUrl(place));
    };
    if ($("pm-add-btn")) $("pm-add-btn").onclick = () => {
        if (activePlaceId === null) return;
        const d = ($("pm-add-date")?.value || localDateValue());
        if (addPlaceVisit(activePlaceId, d)) {
            buzz();
            toast("Посещение добавлено");
        }
    };
    if ($("pm-list")) {
        $("pm-list").addEventListener("change", e => {
            const inp = e.target.closest("[data-edit-visit]");
            if (!inp || activePlaceId === null) return;
            const place = places.find(p => p.id === activePlaceId);
            if (!place) return;
            const vid = Number(inp.dataset.editVisit);
            const visit = (place.visits || []).find(v => v.id === vid);
            if (visit && inp.value) {
                visit.date = inp.value;
                place.visits.sort((a, b) => String(b.date).localeCompare(String(a.date)));
                savePlaces();
                renderPlaces();
                renderPlaceModal();
                toast("Дата обновлена");
            }
        });
        $("pm-list").addEventListener("click", e => {
            const delBtn = e.target.closest("[data-del-visit]");
            if (!delBtn || activePlaceId === null) return;
            const place = places.find(p => p.id === activePlaceId);
            if (!place) return;
            const vid = Number(delBtn.dataset.delVisit);
            place.visits = (place.visits || []).filter(v => v.id !== vid);
            savePlaces();
            renderPlaces();
            renderPlaceModal();
            toast("Запись посещения удалена");
        });
    }
    renderPlaces();
}

/* ============================ CALC ============================ */
function calc() {
    const n = normMin(), c = calcCache;
    if (c && c.log === log && c.v === logVersion && c.n === n) return c.out;
    const out = calcRaw();
    calcCache = { log, v: logVersion, n, out };
    return out;
}
function calcRaw() {
    const out = {}, acc = {};
    const T1 = normMs(), T2 = norm125Ms();
    log.slice().sort((a,b) => a.start - b.start).forEach(r => {
        const k = dayKey(r.start);
        if (r.split && !noWork(r)) {
            const a = Math.max(0, +r.split.a || 0), b = Math.max(0, +r.split.b || 0), c = Math.max(0, +r.split.c || 0);
            out[r.id] = { d: a + b + c, a, b, c, manual: true };
            acc[k] = (acc[k] || 0) + a + b + c;
            return;
        }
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

function frame(ts) {
    if (startTs === null) { raf = null; return; }
    if (ts - lastFrameTs < 30) { raf = requestAnimationFrame(frame); return; }
    lastFrameTs = ts;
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
    const colors = (settings.theme === "space" || settings.theme === "neon")
        ? ["#7ef4ff", "#8a5cff", "#ffb84d", "#ff4f8b", "#ffffff"]
        : ["#00ffcc", "#2fa36a", "#e0a526", "#ff6b5e", "#ffffff"];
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
    const f = v => fmt === "hm" ? durHM(v) : fmt === "money" ? money(v, el.dataset.cur) : Math.round(v) + (fmt === "pct" ? "%" : "");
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
        if (milestoneFor !== startTs || tsumLog !== lastTsumLog) { syncMilestones(cur); milestoneFor = startTs; }
        lastTsumLog = tsumLog;
    } else {
        milestoneFor = undefined;
    }
    syncLoop();

    const y = calCurrentDate.getFullYear(), m = calCurrentDate.getMonth();
    if ($("hist-month-label")) $("hist-month-label").textContent = MONTH_NAMES[m] + " " + y;

    const { start: mStart, end: mEnd } = monthBounds(y, m);
    const monthLog = log.filter(r => r.start >= mStart && r.start <= mEnd);

    const cc = calc();
    const mMs = monthLog.reduce((a, r) => a + ((cc[r.id] || {}).d || 0), 0);
    const mNormMs = monthNormMs();
    const pct = Math.min(100, Math.round(mMs / mNormMs * 100));
    if ($("month-sum")) {
        $("month-sum").innerHTML =
            `Месяц (${MONTH_NAMES[m]}): <b><span data-v="${mMs}" data-fmt="hm">${durHM(mMs)}</span> ч</b> из <b>${fmtNorm(settings.monthlyNorm)} ч</b> ` +
            (mMs < mNormMs ? `— осталось <b>${durHours(mNormMs - mMs)}</b>` : `— норма выполнена 🎉`) +
            `<div class="mbar"><i style="width:${pct}%"></i></div>`;
    }

    const list = monthLog.slice().sort((a, b) => a.start - b.start);
    const totalMs = list.reduce((a, r) => a + ((cc[r.id] || {}).d || 0), 0);
    if ($("cnt")) $("cnt").textContent = list.length ? "Записей за месяц: " + list.length : "";
    if ($("total")) $("total").textContent = list.length ? "Итого за месяц: " + dur(totalMs) : "";
    if ($("clear")) $("clear").hidden = !log.length;
    if ($("empty")) $("empty").innerHTML = list.length ? "" : '<div class="empty-ico">🗓️</div>За выбранный месяц записей нет.';

    renderDayChart(y, m, list.length > 0);

    const rows = $("rows");
    if (rows) {
        rows.innerHTML = "";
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
            const vals = [i + 1, dt(r.start), wdShort(r.start), startText, endText, dur(c.d), z(c.a), z(c.b), z(c.c)];
            vals.forEach((v, k) => {
                const td = document.createElement("td");
                td.textContent = v;
                if (k === 2) td.className = "wd";
                if (k === 5) {
                    td.className = "du";
                    if (c.manual) {
                        td.title = "Часы распределены вручную";
                        const tag = document.createElement("span");
                        tag.className = "tag-manual"; tag.textContent = "✎";
                        td.appendChild(tag);
                    }
                }
                if (k === 6) td.className = "c100";
                if (k === 7) td.className = "c125";
                if (k === 8) td.className = "c150";
                tr.appendChild(td);
            });
            const td = document.createElement("td");
            td.className = "row-btns";
            const bEdit = document.createElement("button");
            bEdit.className = "edit"; bEdit.textContent = "✎"; bEdit.title = "Редактировать"; bEdit.setAttribute("aria-label", "Редактировать запись");
            bEdit.onclick = () => openEdit(r.id);
            const bDel = document.createElement("button");
            bDel.className = "del"; bDel.textContent = "×"; bDel.title = "Удалить"; bDel.setAttribute("aria-label", "Удалить запись");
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
                ["", "Итого", "", "", "", dur(T.d), z(T.a), z(T.b), z(T.c), ""].forEach(v => {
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
    const p = $("p-screen");
    if (p && !p.hidden) renderPlaces();
    const ss = $("s-screen");
    if (ss && !ss.hidden) renderSalary();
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
    const mb = monthBounds(y, m);
    log.forEach(r => {
        if (r.start < mb.start || r.start > mb.end) return;
        const d = new Date(r.start);
        if (r.type === "off" || r.type === "sick" || r.type === "holiday") {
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
        `<div class="bars">${bars}<div class="norm-line" style="--norm:${T1 / maxMs * 100}%" data-l="норма ${fmtNorm(settings.dailyNorm)} ч"></div></div>` +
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
    else if (style === "galaxy") renderGalaxyView(main);
    else if (style === "orbits") renderOrbitsView(main);
    else renderCalendarView(main);
    if (fx()) { renderTrend($("act-trend")); renderInsights($("act-insights")); }
    runCountUps(container);
}

function spaceDayInfo(y, m) {
    const types = {};
    const mb = monthBounds(y, m);
    log.forEach(r => {
        if (r.start < mb.start || r.start > mb.end || !r.type || r.type === "work") return;
        types[new Date(r.start).getDate()] = r.type;
    });
    return { perDay: perDayMap(y, m), types };
}
function starStyle(ms, type, base, extra) {
    const T1 = normMs(), T2 = norm125Ms();
    let cls = !ms ? "s0" : ms >= T2 ? "s4" : ms >= T1 ? "s3" : "s1";
    if (type === "holiday") cls = "sh";
    if (!ms && (type === "off" || type === "sick")) cls = "sx";
    return { cls, r: ms ? base + Math.min(extra, ms / HOUR * (extra / 9)) : (cls === "sx" ? base * .8 : base * .5) };
}
const spaceLabel = (y, m, d, ms, t) => p2(d) + "." + p2(m + 1) + "." + y + " · " + (ms ? durHM(ms) + " ч" : t ? TYPE_LABEL[t] : "нет записей");
function spaceLegend() {
    const dot = (c, t) => `<span style="--c:${c}">${t}</span>`;
    return `<div class="sal-leg" style="justify-content:center;margin:10px 0 0">${dot("var(--mute)", "нет часов")}${dot("var(--acc)", "недоработка")}${dot("var(--neon)", "норма")}${dot("var(--stop)", "переработка")}</div>
      <div class="sp-readout" id="sp-readout">Нажмите на звезду</div>`;
}
function bindSpaceClicks(container) {
    const svg = container.querySelector(".gx-svg");
    if (!svg) return;
    svg.addEventListener("click", e => {
        const g = e.target.closest("[data-d]");
        if (!g) return;
        svg.querySelectorAll("[data-d].sel").forEach(x => x.classList.remove("sel"));
        g.classList.add("sel");
        $("sp-readout").innerHTML = "<b>" + g.dataset.info + "</b>";
    });
}

function renderGalaxyView(container) {
    const y = calCurrentDate.getFullYear(), m = calCurrentDate.getMonth();
    const last = new Date(y, m + 1, 0).getDate();
    const { perDay, types } = spaceDayInfo(y, m);
    const total = Object.values(perDay).reduce((a, b) => a + b, 0);
    const cx = 160, cy = 165, todayStr = dt(Date.now());
    const pos = d => {
        const arm = d % 2, idx = Math.floor(d / 2), th = idx * .52 + arm * Math.PI - .6, r = 34 + idx * 6.6;
        return [cx + r * Math.cos(th), cy + r * Math.sin(th) * .93];
    };
    let dust = "";
    for (let i = 0; i < 80; i++) {
        const a = i * 2.39996, rr = 14 + (i * 37) % 138;
        dust += `<circle cx="${(cx + rr * Math.cos(a)).toFixed(1)}" cy="${(cy + rr * Math.sin(a) * .93).toFixed(1)}" r="${(.4 + (i % 3) * .3).toFixed(1)}" fill="#fff" opacity="${(.15 + (i % 5) * .07).toFixed(2)}"/>`;
    }
    const arms = [[], []], stars = [];
    for (let d = 1; d <= last; d++) {
        const ms = perDay[d] || 0, t = types[d], [x, yy] = pos(d), st = starStyle(ms, t, 3, 6);
        arms[d % 2].push([x, yy, !!ms]);
        const isToday = dt(new Date(y, m, d).getTime()) === todayStr;
        const info = spaceLabel(y, m, d, ms, t);
        stars.push(`<g class="gx-star ${st.cls}${isToday ? " today" : ""}" data-d="${d}" data-info="${info}" style="--i:${d}">
            <title>${info}</title><circle class="hit" cx="${x.toFixed(1)}" cy="${yy.toFixed(1)}" r="11" fill="transparent"/>
            <circle class="halo" cx="${x.toFixed(1)}" cy="${yy.toFixed(1)}" r="${(st.r + 4).toFixed(1)}"/>
            <circle class="core" cx="${x.toFixed(1)}" cy="${yy.toFixed(1)}" r="${st.r.toFixed(1)}"${ms ? ' filter="url(#gxGlow)"' : ""}/>
            ${ms ? `<text class="gx-num" x="${x.toFixed(1)}" y="${(yy + st.r + 7).toFixed(1)}">${d}</text>` : ""}</g>`);
    }
    const armPath = a => a.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
    container.innerHTML = `<div class="act-card">${monthHead("gx-prev", "gx-next", y, m)}
      <svg class="gx-svg" viewBox="0 0 320 330" role="img" aria-label="Галактика месяца">
        <defs>
          <radialGradient id="gxDust"><stop offset="0" stop-color="#8a5cff" stop-opacity=".28"/><stop offset=".6" stop-color="#27d3ff" stop-opacity=".08"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
          <radialGradient id="gxSun"><stop offset="0" stop-color="#fff6d6"/><stop offset=".5" stop-color="#ffb84d"/><stop offset="1" stop-color="#ff4f8b" stop-opacity="0"/></radialGradient>
          <filter id="gxGlow" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="2.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
        </defs>
        <ellipse cx="${cx}" cy="${cy}" rx="158" ry="148" fill="url(#gxDust)"/>
        ${dust}
        ${arms.map(a => a.length > 1 ? `<path class="gx-line" pathLength="1" d="${armPath(a)}"/>` : "").join("")}
        <g class="gx-sun"><circle cx="${cx}" cy="${cy}" r="27" fill="url(#gxSun)" opacity=".65"/><circle cx="${cx}" cy="${cy}" r="14" fill="url(#gxSun)"/>
          <text class="gx-sun-t" x="${cx}" y="${cy + 2.5}">${durHM(total)}</text><text class="gx-sun-s" x="${cx}" y="${cy + 9}">часов</text></g>
        ${stars.join("")}
      </svg>${spaceLegend()}</div>`;
    bindMonthNav("gx-prev", "gx-next");
    bindSpaceClicks(container);
}

function renderOrbitsView(container) {
    const y = calCurrentDate.getFullYear(), m = calCurrentDate.getMonth();
    const last = new Date(y, m + 1, 0).getDate();
    const { perDay, types } = spaceDayInfo(y, m);
    const total = Object.values(perDay).reduce((a, b) => a + b, 0);
    const startSun = settings.firstDayOfWeek === 0;
    const firstDow = startSun ? new Date(y, m, 1).getDay() : (new Date(y, m, 1).getDay() + 6) % 7;
    const weeks = Math.ceil((firstDow + last) / 7);
    const cx = 160, cy = 160, r0 = 42, dr = Math.min(21, (146 - r0) / Math.max(1, weeks - 1));
    const todayStr = dt(Date.now());
    let rings = "", planets = "";
    for (let w = 0; w < weeks; w++) {
        const r = r0 + w * dr;
        rings += `<circle class="orb-ring" cx="${cx}" cy="${cy}" r="${r}"/>` +
            `<g class="orb-sat" style="--p:${38 + w * 19}s;animation-direction:${w % 2 ? "reverse" : "normal"}"><circle cx="${cx}" cy="${cy - r}" r="1.4"/></g>` +
            `<text class="orb-lbl" x="${cx}" y="${cy - r - 2.5}">Н${w + 1}</text>`;
        for (let j = 0; j < 7; j++) {
            const d = w * 7 + j - firstDow + 1;
            if (d < 1 || d > last) continue;
            const ang = (-90 + (j + .5) * 360 / 7) * Math.PI / 180;
            const x = cx + r * Math.cos(ang), yy = cy + r * Math.sin(ang);
            const ms = perDay[d] || 0, t = types[d], st = starStyle(ms, t, 3, 4.2);
            const isToday = dt(new Date(y, m, d).getTime()) === todayStr;
            const info = spaceLabel(y, m, d, ms, t);
            planets += `<g class="orb-planet ${st.cls}${isToday ? " today" : ""}" data-d="${d}" data-info="${info}" style="--i:${d}">
                <title>${info}</title><circle cx="${x.toFixed(1)}" cy="${yy.toFixed(1)}" r="9" fill="transparent"/>
                <circle class="halo" cx="${x.toFixed(1)}" cy="${yy.toFixed(1)}" r="${(st.r + 3.5).toFixed(1)}"/>
                <circle class="core" cx="${x.toFixed(1)}" cy="${yy.toFixed(1)}" r="${st.r.toFixed(1)}"${ms ? ' filter="url(#orGlow)"' : ""}/>
                ${ms ? `<text class="gx-num" x="${x.toFixed(1)}" y="${(yy + 2.2).toFixed(1)}" style="font-size:5px;fill:#06081c">${d}</text>` : ""}</g>`;
        }
    }
    container.innerHTML = `<div class="act-card">${monthHead("or-prev", "or-next", y, m)}
      <svg class="gx-svg" viewBox="0 0 320 320" role="img" aria-label="Орбиты недель">
        <defs>
          <radialGradient id="orSun"><stop offset="0" stop-color="#fff6d6"/><stop offset=".5" stop-color="#ffb84d"/><stop offset="1" stop-color="#ff4f8b" stop-opacity="0"/></radialGradient>
          <filter id="orGlow" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="1.8" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
        </defs>
        ${rings}
        <g class="gx-sun"><circle cx="${cx}" cy="${cy}" r="30" fill="url(#orSun)" opacity=".6"/><circle cx="${cx}" cy="${cy}" r="15" fill="url(#orSun)"/>
          <text class="gx-sun-t" x="${cx}" y="${cy + 2.5}">${durHM(total)}</text><text class="gx-sun-s" x="${cx}" y="${cy + 9}">часов</text></g>
        ${planets}
      </svg>${spaceLegend().replace("Нажмите на звезду", "Нажмите на планету")}</div>`;
    bindMonthNav("or-prev", "or-next");
    bindSpaceClicks(container);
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
        <button class="icon-btn" id="${prev}" title="Предыдущий месяц" aria-label="Предыдущий месяц">◄</button>
        <div class="act-title">${MONTH_NAMES[m]} ${y}</div>
        <button class="icon-btn" id="${next}" title="Следующий месяц" aria-label="Следующий месяц">►</button>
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
    const mNorm = monthNormMs();
    const pct = Math.min(100, Math.round(tot / mNorm * 100));
    const streak = streakDays();
    box.innerHTML = `<div class="stat-grid">
      <div class="stat-tile wide" style="--i:0">
        <div class="st-main">
          <div class="st-lbl">Отработано за месяц</div>
          <div class="st-val" data-v="${tot}" data-fmt="hm">00:00</div>
          <div class="st-sub">из ${fmtNorm(settings.monthlyNorm)} ч</div>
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
          <linearGradient id="trGrad" x1="0" x2="1"><stop offset="0" style="stop-color:var(--go2)"/><stop offset="1" style="stop-color:var(--neon)"/></linearGradient>
          <linearGradient id="trFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" style="stop-color:var(--neon)" stop-opacity=".30"/><stop offset="1" style="stop-color:#00ffcc;stop-opacity="0"/></linearGradient>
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
        window.addEventListener("blur", () => { rw.style.transform = ""; });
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
    const mb = monthBounds(year, month);
    log.forEach(r => {
        if (r.start < mb.start || r.start > mb.end || !r.type || r.type === "work") return;
        types[new Date(r.start).getDate()] = r.type;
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
      <span><i class="heat-cell h1"></i><60%</span>
      <span><i class="heat-cell h2"></i>60–99%</span>
      <span><i class="heat-cell h3"></i>100%</span>
      <span><i class="heat-cell h4"></i>125%</span>
      <span><i class="heat-cell h5"></i>>150%</span>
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
const SPLIT_IDS = { a: "edit-p100", b: "edit-p125", c: "edit-p150" };

function parseHM0(str) {
    const t = String(str == null ? "" : str).trim();
    if (t === "" || /^0+([:.,]0*)?$/.test(t)) return 0;
    return parseNorm(t, 24, false);
}
function readEditTimes(r) {
    const dv = $("edit-date").value, old = new Date(r.start);
    let y = old.getFullYear(), mo = old.getMonth(), da = old.getDate();
    if (dv) { const p = dv.split("-").map(Number); if (p[0] && p[1] && p[2]) { y = p[0]; mo = p[1] - 1; da = p[2]; } }
    const shift = new Date(y, mo, da).getTime() - new Date(old.getFullYear(), old.getMonth(), old.getDate()).getTime();
    const t = $("edit-type").value;
    if (t !== "work" && t !== "holiday") { const st = new Date(y, mo, da, 8, 0, 0).getTime(); return { t, st, en: st }; }
    const sv = $("edit-start").value, ev = $("edit-end").value;
    if (!sv || !ev) return { t, st: null, en: null };
    const st = sv === tmv(r.start) ? r.start + shift : new Date(y, mo, da, +sv.slice(0, 2), +sv.slice(3, 5)).getTime();
    let en = ev === tmv(r.end) ? r.end + shift : new Date(y, mo, da, +ev.slice(0, 2), +ev.slice(3, 5)).getTime();
    if (en <= st) en += 864e5;
    return { t, st, en };
}
function autoSplitFor(rec) {
    const saved = log;
    log = log.map(x => x.id === rec.id ? { ...rec, split: undefined } : x);
    const c = calc()[rec.id];
    log = saved;
    return c || { a: 0, b: 0, c: 0, d: 0 };
}
function editSplitFill(v) {
    Object.keys(SPLIT_IDS).forEach(k => { const m = Math.round((v[k] || 0) / 60000); $(SPLIT_IDS[k]).value = Math.floor(m / 60) + ":" + p2(m % 60); });
}
function editSplitRead() {
    const out = {};
    for (const k of Object.keys(SPLIT_IDS)) { const m = parseHM0($(SPLIT_IDS[k]).value); if (m === null) return null; out[k] = m * 60000; }
    return out;
}
function editSplitInfo(T) {
    const el = $("edit-split-info");
    if (!el) return;
    if (!T || T.st === null) { el.className = "split-info"; el.textContent = ""; return; }
    const s = editSplitRead(), total = T.en - T.st;
    if (!s) { el.className = "split-info warn"; el.textContent = "Введите время в формате 5:00 (часы:минуты)"; return; }
    if (!$("edit-manual").checked) { el.className = "split-info"; el.textContent = `Смена ${durHM(total)} — так считает приложение`; return; }
    const sum = s.a + s.b + s.c, diff = sum - total;
    if (Math.abs(diff) < 60000) { el.className = "split-info ok"; el.textContent = `✓ Распределено всё: ${durHM(sum)} из ${durHM(total)}`; }
    else {
        el.className = "split-info warn";
        el.textContent = `Смена ${durHM(total)}, в разбивке ${durHM(sum)}. ` + (diff < 0 ? `Не распределено: ${durHM(-diff)}` : `Больше смены на ${durHM(diff)}`);
    }
}
function syncEditSplit() {
    const r = log.find(x => x.id === editingId);
    if (!r) return;
    const T = readEditTimes(r), isWork = T.t === "work" || T.t === "holiday";
    $("edit-split-box").hidden = !isWork;
    $("edit-time-row").hidden = !isWork;
    if (!isWork) return;
    const manual = $("edit-manual").checked;
    Object.values(SPLIT_IDS).forEach(id => { $(id).disabled = !manual; });
    $("edit-split-box").querySelectorAll(".colon-btn, .rest-btn, #edit-auto").forEach(b => { b.disabled = !manual; });
    if (!manual && T.st !== null) editSplitFill(autoSplitFor({ ...r, type: T.t, start: T.st, end: T.en }));
    editSplitInfo(T);
}
function openEdit(id) {
    const r = log.find(x => x.id === id);
    if (!r) return;
    editingId = id;
    $("edit-type").value = r.type || "work";
    $("edit-date").value = localDateValue(new Date(r.start));
    $("edit-start").value = tmv(r.start);
    $("edit-end").value = tmv(r.end);
    const manual = !!(r.split && !noWork(r));
    $("edit-manual").checked = manual;
    if (manual) editSplitFill(r.split);
    syncEditSplit();
    $("edit-modal").hidden = false;
}
function closeEdit() { $("edit-modal").hidden = true; editingId = null; }

function saveEdit() {
    const r = log.find(x => x.id === editingId);
    if (!r) return closeEdit();
    const T = readEditTimes(r), isWork = T.t === "work" || T.t === "holiday";
    if (isWork && T.st === null) { alert("Введите начало и конец"); return; }
    let split = null;
    if (isWork && $("edit-manual").checked) {
        split = editSplitRead();
        if (!split) { toast("Неверное время в разбивке. Пример: 5:00"); return; }
        if (split.a + split.b + split.c <= 0) { toast("Введите часы для 100%, 125% или 150%"); return; }
    }
    r.type = T.t; r.start = T.st; r.end = T.en;
    if (split) r.split = split; else delete r.split;
    logVersion++;
    log.sort((x, y2) => x.start - y2.start);
    save(); closeEdit(); render(); toast("Запись обновлена");
}
function setupEditSplit() {
    ["edit-type", "edit-date", "edit-start", "edit-end"].forEach(id => {
        const el = $(id);
        if (el) { el.addEventListener("change", syncEditSplit); el.addEventListener("input", syncEditSplit); }
    });
    if ($("edit-manual")) $("edit-manual").addEventListener("change", syncEditSplit);
    Object.values(SPLIT_IDS).forEach(id => $(id) && $(id).addEventListener("input", () => {
        const r = log.find(x => x.id === editingId);
        if (r) editSplitInfo(readEditTimes(r));
    }));
    document.querySelectorAll("#edit-modal .rest-btn").forEach(b => b.addEventListener("click", () => {
        const r = log.find(x => x.id === editingId);
        if (!r) return;
        const T = readEditTimes(r), cur = editSplitRead();
        if (T.st === null || !cur) return;
        const others = Object.keys(cur).filter(k => k !== b.dataset.rest).reduce((t, k) => t + cur[k], 0);
        cur[b.dataset.rest] = Math.max(0, (T.en - T.st) - others);
        editSplitFill(cur);
        editSplitInfo(T);
    }));
    if ($("edit-auto")) $("edit-auto").onclick = () => { $("edit-manual").checked = false; syncEditSplit(); };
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
function reportData() {
    const { y, m, start, end } = getExportRange();
    const list = log.filter(r => r.start >= start && r.start <= end).sort((a, b) => a.start - b.start);
    if (!list.length) { alert("Нет записей за выбранный период"); return null; }
    const cc = calc();
    const T = { d: 0, a: 0, b: 0, c: 0 };
    const rows = list.map((r, i) => {
        const c = cc[r.id] || { d: 0, a: 0, b: 0, c: 0 };
        T.d += c.d; T.a += c.a; T.b += c.b; T.c += c.c;
        const special = r.type && r.type !== "work";
        return [String(i + 1), dt(r.start), wdShort(r.start), special ? TYPE_LABEL[r.type] : tm(r.start), special ? "—" : tm(r.end),
            dur(c.d), z(c.a), z(c.b), z(c.c)];
    });
    return {
        y, m, list, rows, T,
        title: "Табель учёта времени — " + MONTH_NAMES[m] + " " + y,
        headers: ["№", "Дата", "День", "Начало", "Конец", "За день", "100%", "125%", "150%"],
        foot: ["", "Итого", "", "", "", dur(T.d), z(T.a), z(T.b), z(T.c)],
        file: "report-" + y + "-" + p2(m + 1)
    };
}

function buildReportPDF(d) {
    const W = 1240, H = 1754, M = 70, BOTTOM = 90, TOP = 215, HEAD0 = 60, GAP = 28;
    const FONT = "Arial, Helvetica, sans-serif";
    const base = [50, 150, 78, 166, 118, 130, 130, 130, 148];
    const n = d.rows.length;
    const plan = k => {
        const per = Math.ceil(n / k), head = k === 1 ? HEAD0 : 40, foot = k === 1 ? 1 : 1.3;
        return { k, per, head, foot, rowH: (H - BOTTOM - TOP - head) / (per + foot) };
    };
    let P = plan(1);
    for (let k = 1; k <= 3; k++) { P = plan(k); if (P.rowH >= (k === 1 ? 36 : 30)) break; }
    const k = P.k, compact = k > 1;
    const rowH = Math.max(12, Math.min(52, Math.floor(P.rowH)));
    const fs = Math.max(9, Math.min(24, Math.round(rowH * 0.46)));
    const cmp = v => /^\d+:\d\d:\d\d$/.test(v) ? v.slice(0, v.length - 3) : v;
    const rows = compact ? d.rows.map(r => [r[0], r[1].slice(0, 5), r[2], cmp(r[3]), cmp(r[4]), cmp(r[5]), cmp(r[6]), cmp(r[7]), cmp(r[8])]) : d.rows;
    const foot = compact ? d.foot.map(cmp) : d.foot;
    const bw = (W - 2 * M - GAP * (k - 1)) / k;
    const cbase = compact ? [40, 74, 48, 82, 76, 78, 76, 76, 76] : base;
    const cSum = cbase.reduce((a, b) => a + b, 0);
    const cols = cbase.map(c => c * bw / cSum);

    const cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    const g = cv.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, W, H);
    g.textBaseline = "alphabetic";
    g.fillStyle = "#111"; g.font = `700 46px ${FONT}`;
    g.fillText(d.title, M, M + 46);
    g.fillStyle = "#555"; g.font = `400 26px ${FONT}`;
    g.fillText(`Записей: ${d.list.length} · Всего: ${foot[5]} · Дневная норма: ${fmtNorm(settings.dailyNorm)} ч`, M, M + 96);

    const text = (str, x, y, maxW) => g.fillText(str, x, y, maxW);
    const pad = Math.max(5, Math.round(fs * 0.5));
    let bottomY = TOP;
    for (let j = 0; j < k; j++) {
        const chunk = rows.slice(j * P.per, (j + 1) * P.per);
        if (!chunk.length) break;
        const x0 = M + j * (bw + GAP);
        let y = TOP;
        g.fillStyle = "#1f7a4d"; g.fillRect(x0, y, bw, P.head);
        g.fillStyle = "#fff"; g.font = `700 ${fs}px ${FONT}`; g.textBaseline = "middle";
        let x = x0;
        d.headers.forEach((h, ci) => { text(compact && ci === 2 ? "Дн" : h, x + pad, y + P.head / 2, cols[ci] - pad * 1.4); x += cols[ci]; });
        y += P.head;
        const lastRow = k === 1 ? chunk.concat([foot]) : chunk;
        lastRow.forEach((row, ri) => {
            const isFoot = k === 1 && ri === lastRow.length - 1;
            g.fillStyle = isFoot ? "#e1eee5" : ri % 2 ? "#f4f8f5" : "#ffffff";
            g.fillRect(x0, y, bw, rowH);
            g.strokeStyle = "#cfd8d2"; g.lineWidth = 1;
            g.beginPath(); g.moveTo(x0, y + rowH); g.lineTo(x0 + bw, y + rowH); g.stroke();
            let cx = x0;
            row.forEach((cell, ci) => {
                g.font = `${isFoot || ci === 5 ? 700 : 400} ${fs}px ${FONT}`;
                g.fillStyle = cell === "–" ? "#aaa" : ci === 7 && !isFoot ? "#9a6200" : ci === 8 && !isFoot ? "#b3261e" : "#111";
                text(cell, cx + pad, y + rowH / 2 + 1, cols[ci] - pad * 1.4);
                cx += cols[ci];
            });
            y += rowH;
        });
        g.strokeStyle = "#9db3a6"; g.lineWidth = 2;
        g.strokeRect(x0, TOP, bw, y - TOP);
        bottomY = Math.max(bottomY, y);
    }
    if (compact) {
        const y = bottomY + 10, h = Math.round(rowH * 1.3);
        g.fillStyle = "#e1eee5"; g.fillRect(M, y, W - 2 * M, h);
        g.strokeStyle = "#9db3a6"; g.lineWidth = 2; g.strokeRect(M, y, W - 2 * M, h);
        g.fillStyle = "#111"; g.font = `700 ${Math.max(fs, 16)}px ${FONT}`; g.textBaseline = "middle";
        text(`Итого: ${foot[5]}   ·   100%: ${foot[6]}   ·   125%: ${foot[7]}   ·   150%: ${foot[8]}`, M + 16, y + h / 2 + 1, W - 2 * M - 32);
    }
    g.fillStyle = "#888"; g.font = `400 22px ${FONT}`; g.textBaseline = "alphabetic";
    g.fillText("Сформировано " + dt(Date.now()), W - M - 270, H - 40);

    const b64 = cv.toDataURL("image/jpeg", 0.92).split(",")[1];
    const bin = atob(b64), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return jpegsToPDF([{ bytes, w: W, h: H }]);
}
function jpegsToPDF(jpegs) {
    const PW = 595.28, PH = 841.89;
    const enc = new TextEncoder(), chunks = [], off = [];
    let len = 0;
    const push = x => { const b = typeof x === "string" ? enc.encode(x) : x; chunks.push(b); len += b.length; };
    const obj = (id, fn) => { off[id] = len; push(id + " 0 obj\n"); fn(); push("\nendobj\n"); };
    const n = jpegs.length;
    push("%PDF-1.4\n");
    obj(1, () => push("<< /Type /Catalog /Pages 2 0 R >>"));
    obj(2, () => push(`<< /Type /Pages /Kids [${jpegs.map((_, i) => (3 + 3 * i) + " 0 R").join(" ")}] /Count ${n} >>`));
    jpegs.forEach((j, i) => {
        const pid = 3 + 3 * i, cid = pid + 1, iid = pid + 2;
        const content = `q ${PW} 0 0 ${PH} 0 0 cm /Im0 Do Q`;
        obj(pid, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 ${iid} 0 R >> >> /Contents ${cid} 0 R >>`));
        obj(cid, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
        obj(iid, () => {
            push(`<< /Type /XObject /Subtype /Image /Width ${j.w} /Height ${j.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${j.bytes.length} >>\nstream\n`);
            push(j.bytes); push("\nendstream");
        });
    });
    const total = 3 + 3 * n, xref = len;
    push(`xref\n0 ${total}\n0000000000 65535 f \n`);
    for (let id = 1; id < total; id++) push(String(off[id]).padStart(10, "0") + " 00000 n \n");
    push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
    const out = new Uint8Array(len);
    let p = 0;
    chunks.forEach(c => { out.set(c, p); p += c.length; });
    return out;
}
function bytesToB64(bytes) {
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
}

async function shareFile(name, mime, base64, title) {
    const cap = window.Capacitor;
    const native = !!(cap && cap.isNativePlatform && cap.isNativePlatform());
    const P = (cap && cap.Plugins) || {};
    if (native) {
        if (!P.Filesystem || !P.Share) {
            alert("Для отправки файлов установите плагины и пересоберите приложение:\n\nnpm i @capacitor/share @capacitor/filesystem\nnpx cap sync android");
            return false;
        }
        try {
            const w = await P.Filesystem.writeFile({ path: name, data: base64, directory: "CACHE" });
            await P.Share.share({ title, text: title, url: w.uri, dialogTitle: "Отправить / сохранить отчёт" });
            return true;
        } catch (e) {
            if (/cancel/i.test(String((e && e.message) || e))) return false;
            alert("Не удалось открыть меню «Поделиться»: " + ((e && e.message) || e));
            return false;
        }
    }
    const bin = atob(base64), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const file = new File([bytes], name, { type: mime });
    try {
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({ files: [file], title });
            return true;
        }
    } catch (e) { if (e && e.name === "AbortError") return false; }
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
}
function closeExportModal() { if ($("export-modal")) $("export-modal").hidden = true; }

async function exportPDF() {
    const d = reportData();
    if (!d) return;
    toast("Готовлю PDF…");
    await new Promise(r => setTimeout(r, 30));
    try {
        const ok = await shareFile(d.file + ".pdf", "application/pdf", bytesToB64(buildReportPDF(d)), d.title);
        if (ok) { closeExportModal(); toast("PDF готов"); }
    } catch (e) { alert("Ошибка создания PDF: " + ((e && e.message) || e)); }
}

function printReport() {
    const d = reportData();
    if (!d) return;
    const html = reportHtml(d);
    const f = document.createElement("iframe");
    f.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
    f.onload = () => {
        try { f.contentWindow.focus(); f.contentWindow.print(); }
        catch (e) { alert("Печать недоступна. Нажмите «PDF» и распечатайте файл из программы просмотра."); }
        setTimeout(() => f.remove(), 60000);
    };
    document.body.appendChild(f);
    f.srcdoc = html;
}

/* ============================ ЭКСПОРТ: CSV / ODS / HTML / TXT / JSON ============================ */
function reportHtml(d) {
    const esc = t => String(t).replace(/\x26/g, "\x26amp;").replace(/\x3c/g, "\x26lt;");
    const rowsHtml = d.rows.map(r => "<tr>" + r.map(c => `<td>${esc(c)}</td>`).join("") + "</tr>").join("");
    return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(d.title)}</title>
    <style>body{font-family:Arial,sans-serif;padding:20px;color:#111}h1{font-size:20px;margin:0 0 12px}
    table{width:100%;border-collapse:collapse;font-size:13px}th,td{border:1px solid #bbb;padding:6px 8px;text-align:left}
    th{background:#1f7a4d;color:#fff}tbody tr:nth-child(even){background:#f4f8f5}tfoot td{font-weight:bold;background:#e1eee5}</style></head><body>
    <h1>${esc(d.title)}</h1><table><thead><tr>${d.headers.map(h => `<th>${esc(h)}</th>`).join("")}</tr></thead>
    <tbody>${rowsHtml}</tbody><tfoot><tr>${d.foot.map(c => `<td>${esc(c)}</td>`).join("")}</tr></tfoot></table></body></html>`;
}
function tableData(d) {
    const cc = calc();
    const header = ["№", "Дата", "День", "Начало", "Конец", "Тип", "За день", "100%", "125%", "150%"];
    const rows = d.list.map((r, i) => {
        const c = cc[r.id] || { d: 0, a: 0, b: 0, c: 0 };
        return [i + 1, dt(r.start), wdShort(r.start), tm(r.start), tm(r.end), TYPE_LABEL[r.type || "work"], durHM(c.d), durHM(c.a), durHM(c.b), durHM(c.c)];
    });
    return { header, rows };
}
const textB64 = str => bytesToB64(new TextEncoder().encode(str));
function csvCell(v) { const t = String(v); return /[;"\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; }
function reportTxt(d) {
    const all = [d.headers].concat(d.rows, [d.foot]);
    const w = d.headers.map((_, i) => Math.max(...all.map(r => String(r[i]).length)));
    const fmtRow = r => r.map((c, i) => String(c).padEnd(w[i])).join("  ").trimEnd();
    const line = "-".repeat(w.reduce((a, b) => a + b, 0) + 2 * (w.length - 1));
    return [d.title, "", fmtRow(d.headers), line].concat(d.rows.map(fmtRow), [line, fmtRow(d.foot)]).join("\r\n") + "\r\n";
}

let xlsxPromise = null;
function loadXLSX() {
    if (typeof XLSX !== "undefined") return Promise.resolve(true);
    if (xlsxPromise) return xlsxPromise;
    const load = src => new Promise(res => {
        const sc = document.createElement("script");
        sc.src = src;
        sc.onload = () => res(typeof XLSX !== "undefined");
        sc.onerror = () => { sc.remove(); res(false); };
        document.head.appendChild(sc);
    });
    toast("Загружаю модуль Excel…");
    xlsxPromise = load("xlsx.full.min.js")
        .then(ok => ok || load("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js"))
        .then(ok => { if (!ok) xlsxPromise = null; return ok; });
    return xlsxPromise;
}
const XLSX_MISSING = "Модуль Excel не загрузился (нужен интернет или файл xlsx.full.min.js рядом с приложением)";

async function exportAs(kind) {
    if (kind === "json") return exportBackup();
    if (kind === "ods" && !(await loadXLSX())) { alert(XLSX_MISSING); return; }
    const d = reportData();
    if (!d) return;
    let name = d.file, mime, b64;
    if (kind === "csv") {
        const T = tableData(d);
        const csv = "\uFEFF" + [T.header].concat(T.rows).map(r => r.map(csvCell).join(";")).join("\r\n") + "\r\n";
        name += ".csv"; mime = "text/csv"; b64 = textB64(csv);
    } else if (kind === "html") {
        name += ".html"; mime = "text/html"; b64 = textB64(reportHtml(d));
    } else if (kind === "txt") {
        name += ".txt"; mime = "text/plain"; b64 = textB64(reportTxt(d));
    } else if (kind === "ods") {
        const T = tableData(d);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([T.header].concat(T.rows)), "Отчёт");
        name += ".ods"; mime = "application/vnd.oasis.opendocument.spreadsheet";
        b64 = XLSX.write(wb, { bookType: "ods", type: "base64" });
    } else return;
    const ok = await shareFile(name, mime, b64, d.title);
    if (ok) { closeExportModal(); toast("Файл готов: " + name.split(".").pop().toUpperCase()); }
}
async function exportBackup() {
    const data = { app: "timeTracker", version: 2, exported: new Date().toISOString(), log, places, settings, salary: sal, order: readOrder() };
    const ok = await shareFile("time-backup-" + localDateValue() + ".json", "application/json", textB64(JSON.stringify(data, null, 1)), "Резервная копия «Учёт времени»");
    if (ok) { closeExportModal(); toast("Резервная копия готова"); }
}

async function exportXLSX() {
    if (!(await loadXLSX())) { alert(XLSX_MISSING); return; }
    const d = reportData();
    if (!d) return;
    const cc = calc();
    const data = d.list.map((r, i) => {
        const c = cc[r.id] || { d: 0, a: 0, b: 0, c: 0 };
        return {
            "№": i + 1, "Дата": dt(r.start), "День": wdShort(r.start), "Начало": tm(r.start), "Конец": tm(r.end),
            "Тип": TYPE_LABEL[r.type || "work"], "За день": durHM(c.d),
            "100%": durHM(c.a), "125%": durHM(c.b), "150%": durHM(c.c)
        };
    });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), "Отчёт");
    const b64 = XLSX.write(wb, { bookType: "xlsx", type: "base64" });
    const ok = await shareFile(d.file + ".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", b64, d.title);
    if (ok) { closeExportModal(); toast("Excel готов"); }
}

/* ============================ ИМПОРТ ============================ */
function parseDateCell(v) {
    if (typeof v === "number" && v >= 1) { const t = Math.round((v - 25569) * 864e5), d = new Date(t); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }; }
    if (v instanceof Date) return { y: v.getFullYear(), m: v.getMonth() + 1, d: v.getDate() };
    const t = String(v == null ? "" : v).trim();
    let m = t.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})/);
    if (m) return { y: +m[1], m: +m[2], d: +m[3] };
    m = t.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/);
    if (m) { let y = +m[3]; if (y < 100) y += y < 70 ? 2000 : 1900; return { y, m: +m[2], d: +m[1] }; }
    return null;
}
function parseTimeCell(v) {
    if (typeof v === "number") { const f = v - Math.floor(v); return v >= 0 && v < 2 ? Math.round(f * 86400) : null; }
    if (v instanceof Date) return v.getHours() * 3600 + v.getMinutes() * 60 + v.getSeconds();
    const m = String(v == null ? "" : v).trim().match(/^(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*(am|pm)?$/i);
    if (!m) return null;
    let h = +m[1];
    if (m[4]) { h %= 12; if (/pm/i.test(m[4])) h += 12; }
    return h > 24 || +m[2] > 59 ? null : h * 3600 + +m[2] * 60 + (+m[3] || 0);
}
function mapType(v) {
    const t = String(v == null ? "" : v).toLowerCase();
    if (/выход|off|day\s*off/.test(t)) return "off";
    if (/больн|sick/.test(t)) return "sick";
    if (/праздн|holiday/.test(t)) return "holiday";
    return "work";
}
function recordsFromTable(rows) {
    rows = rows.filter(r => Array.isArray(r) && r.some(c => String(c == null ? "" : c).trim() !== ""));
    if (!rows.length) return [];
    let hi = -1, di = -1, si = -1, ei = -1, ti = -1, gi = -1;
    for (let i = 0; i < Math.min(rows.length, 12); i++) {
        const hdr = rows[i].map(c => String(c == null ? "" : c).toLowerCase().trim());
        const find = re => hdr.findIndex(x => re.test(x));
        const d0 = find(/дат|date|числ/), s0 = find(/нач|start|from|приход|вход|^с$/), t0 = find(/^тип|type|вид|статус/);
        if (d0 >= 0 && (s0 >= 0 || t0 >= 0) && !rows[i].some(c => parseDateCell(c))) {
            hi = i; di = d0; si = s0; ti = t0;
            ei = find(/кон|end|^to$|уход|выход|^по$/); gi = find(/за\s*день|duration|длит/);
            break;
        }
    }
    let data;
    if (hi >= 0) data = rows.slice(hi + 1);
    else {
        data = rows;
        const r0 = rows.find(r => r.some(c => parseDateCell(c))) || [];
        di = r0.findIndex(c => parseDateCell(c));
        const times = [];
        r0.forEach((c, i) => { if (i !== di && typeof c !== "number" && parseTimeCell(c) !== null) times.push(i); });
        si = times.length ? times[0] : -1; ei = times.length > 1 ? times[1] : -1; ti = -1; gi = -1;
        if (di < 0) return [];
    }
    const out = [];
    data.forEach(r => {
        const d = parseDateCell(r[di]);
        if (!d) return;
        const base = new Date(d.y, d.m - 1, d.d).getTime();
        const ss = si >= 0 ? parseTimeCell(r[si]) : null, es = ei >= 0 ? parseTimeCell(r[ei]) : null;
        let type = ti >= 0 ? mapType(r[ti]) : "work";
        if (ti < 0 && si >= 0 && ss === null && /[a-zа-яё]/i.test(String(r[si] == null ? "" : r[si]))) type = mapType(r[si]);
        let st, en;
        if (type === "off" || type === "sick") { st = base + (ss !== null ? ss : 28800) * 1000; en = st; }
        else if (type === "holiday" && ss === null) {
            const gs = gi >= 0 ? parseTimeCell(r[gi]) : null;
            st = base + 28800000; en = st + (gs ? gs * 1000 : normMs());
        }
        else if (ss === null) return;
        else {
            st = base + ss * 1000;
            if (es === null) { if (type === "holiday") en = st + normMs(); else return; }
            else { en = base + es * 1000; if (en <= st && type === "work") en += 864e5; }
        }
        out.push({ start: st, end: en, type });
    });
    return out;
}
function parseDelimited(text) {
    text = text.replace(/^\uFEFF/, "");
    const first = text.split(/\r?\n/, 1)[0] || "";
    const cnt = ch => first.split(ch).length - 1;
    const delim = [";", "\t", ","].sort((a, b) => cnt(b) - cnt(a))[0];
    const rows = []; let row = [], cur = "", q = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
        else if (ch === '"') q = true;
        else if (ch === delim) { row.push(cur); cur = ""; }
        else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cur); rows.push(row); row = []; cur = ""; }
        else cur += ch;
    }
    if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
    return rows;
}
function tableFromHtml(text) {
    const doc = new DOMParser().parseFromString(text, "text/html");
    const rows = [];
    doc.querySelectorAll("tr").forEach(tr => rows.push([...tr.children].map(c => c.textContent.trim())));
    return rows;
}
function addRecords(recs) {
    const keyOf = r => r.start + "_" + r.end + "_" + (r.type || "work");
    const have = new Set(log.map(keyOf));
    const ids = new Set(log.map(r => r.id));
    let added = 0, dup = 0, n = 0;
    recs.forEach(r => {
        if (!(r && r.start && r.end >= r.start)) return;
        const rec = { id: r.id, start: +r.start, end: +r.end, type: r.type || "work" };
        if (r.split && isFinite(+r.split.a) && isFinite(+r.split.b) && isFinite(+r.split.c)) rec.split = { a: +r.split.a, b: +r.split.b, c: +r.split.c };
        const k = keyOf(rec);
        if (have.has(k)) { dup++; return; }
        if (rec.id === undefined || ids.has(rec.id)) rec.id = Date.now() * 1000 + (n++);
        ids.add(rec.id); have.add(k); log.push(rec); added++;
    });
    log.sort((a, b) => a.start - b.start);
    logVersion++;
    return { added, dup };
}
function decodeText(buf) {
    const u = new Uint8Array(buf);
    if (u[0] === 0xFF && u[1] === 0xFE) return new TextDecoder("utf-16le").decode(buf);
    if (u[0] === 0xFE && u[1] === 0xFF) return new TextDecoder("utf-16be").decode(buf);
    try { return new TextDecoder("utf-8", { fatal: true }).decode(buf); }
    catch (e) { try { return new TextDecoder("windows-1251").decode(buf); } catch (e2) { return new TextDecoder().decode(buf); } }
}
function tableFromText(text) {
    const rows = parseDelimited(text);
    if (rows.some(r => r.length > 1)) return rows;
    return text.replace(/^\uFEFF/, "").split(/\r?\n/).map(l => l.split(/\t|\s{2,}/).map(c => c.trim()).filter(Boolean));
}
async function readImportFile(file) {
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (["xlsx", "xlsm", "xls", "ods"].includes(ext)) {
        if (!(await loadXLSX())) throw new Error(XLSX_MISSING);
        const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
        let recs = [];
        wb.SheetNames.forEach(n => { recs = recs.concat(recordsFromTable(XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: "" }))); });
        return { records: recs };
    }
    const text = decodeText(await file.arrayBuffer());
    if (ext === "json" || /^\s*[\[{]/.test(text)) {
        const data = JSON.parse(text.replace(/^\uFEFF/, ""));
        const list = Array.isArray(data) ? data : Array.isArray(data.log) ? data.log : null;
        if (!list) throw new Error("В JSON не найден список записей");
        if (list.length && typeof list[0] === "object" && !("start" in list[0])) {
            const keys = Object.keys(list[0]);
            return { records: recordsFromTable([keys].concat(list.map(o => keys.map(k => o[k])))) };
        }
        return { records: list, extra: Array.isArray(data) ? null : data };
    }
    if (ext === "html" || ext === "htm" || /<table/i.test(text)) return { records: recordsFromTable(tableFromHtml(text)) };
    return { records: recordsFromTable(tableFromText(text)) };
}
async function importFile(file) {
    try {
        const { records, extra } = await readImportFile(file);
        if (!records.length && !(extra && Array.isArray(extra.places) && extra.places.length)) {
            alert("В файле «" + file.name + "» не найдено записей. Нужны колонки: Дата, Начало, Конец (и необязательно Тип).");
            return;
        }
        const r = addRecords(records);
        if (extra && Array.isArray(extra.places) && extra.places.length) {
            const seen = new Set(places.map(p => `${p.lat}_${p.lon}_${p.title}`));
            extra.places.forEach(p => {
                if (p && isFinite(+p.lat) && isFinite(+p.lon)) {
                    const k = `${p.lat}_${p.lon}_${p.title}`;
                    if (!seen.has(k)) { seen.add(k); places.push(normalizePlace(p)); }
                }
            });
            savePlaces();
            renderPlaces();
        }
        if (extra && (extra.settings || extra.salary) && confirm("В файле есть настройки и данные ЗП. Восстановить их тоже?")) {
            if (extra.settings) { settings = Object.assign({}, DEFAULT_SETTINGS, extra.settings); saveSettings(); }
            if (extra.salary) { sal = Object.assign({}, SAL_DEF, extra.salary); sal.byMonth = sal.byMonth || {}; saveSal(); salInputsFor = null; }
            if (extra.order) writeOrder(extra.order);
            applyOrder("t-screen"); applyOrder("h-screen"); applyOrder("p-screen"); applyOrder("s-screen");
        }
        save(); render();
        toast(`Импорт: добавлено ${r.added}` + (r.dup ? `, дубликатов пропущено ${r.dup}` : ""));
    } catch(err) {
        alert("Ошибка импорта «" + file.name + "»: " + ((err && err.message) || err));
    }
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
function activateTab(k) {
    const tabs = { t: "t-screen", h: "h-screen", a: "a-screen", p: "p-screen", m: "m-screen", s: "s-screen" };
    const navs = { t: "n-t", h: "n-h", a: "n-a", p: "n-p", m: "n-m", s: "n-s" };
    Object.keys(tabs).forEach(tk => {
        const sec = $(tabs[tk]);
        if (sec) sec.hidden = (tk !== k);
        const btn = $(navs[tk]);
        if (btn) btn.classList.toggle("on", tk === k);
    });
    movePill();
    requestAnimationFrame(movePill);
    render();
}
function setupTabs() {
    const navs = { t: "n-t", h: "n-h", a: "n-a", p: "n-p", m: "n-m", s: "n-s" };
    Object.keys(navs).forEach(k => {
        const btn = $(navs[k]);
        if (btn) btn.onclick = () => activateTab(k);
    });
    window.addEventListener("resize", movePill);
    requestAnimationFrame(movePill);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(movePill);
}

/* ============================ SETTINGS MODAL ============================ */
let settingsSnapshot = null;

function fillSettingsControls() {
    $("set-daily").value = fmtNorm(settings.dailyNorm);
    $("set-monthly").value = fmtNorm(settings.monthlyNorm);
    $("set-daily").classList.remove("bad"); $("set-monthly").classList.remove("bad");
    $("set-ui-mode").value = settings.uiMode;
    $("set-theme").value = settings.theme;
    $("set-btn-style").value = settings.buttonStyle;
    $("set-border-style").value = settings.borderStyle;
    $("set-clock-style").value = settings.clockStyle;
    $("set-activity-style").value = settings.activityStyle;
    $("set-first-day").value = settings.firstDayOfWeek;
    $("set-notify").checked = settings.notifyEnable;
    $("set-salary").checked = settings.salaryEnabled;
    $("set-stars").checked = settings.spaceStars;
    $("set-flow").checked = settings.spaceFlow;
    $("set-planet").checked = settings.spacePlanet;
    document.querySelectorAll("#settings-modal select[data-seg]").forEach(sel => sel._refresh && sel._refresh());
    refreshSpaceGroup();
}
function refreshSpaceGroup() { const g = $("set-space-fx"); if (g) g.hidden = $("set-theme").value !== "space"; }
function openSettings() {
    settingsSnapshot = { ...settings };
    fillSettingsControls();
    $("settings-modal").hidden = false;
    const body = $("set-body");
    if (body) { body.style.scrollBehavior = "auto"; body.scrollTop = 0; body.style.scrollBehavior = ""; }
    markSettingsChip();
}
function closeSettings(commit) {
    if (commit !== true && settingsSnapshot) { Object.assign(settings, settingsSnapshot); applyUIStyles(); }
    settingsSnapshot = null;
    $("settings-modal").hidden = true;
}
function previewSettings() {
    if (!settingsSnapshot) return;
    settings.theme = $("set-theme").value;
    settings.uiMode = $("set-ui-mode").value === "classic" ? "classic" : "new";
    settings.buttonStyle = $("set-btn-style").value;
    settings.borderStyle = $("set-border-style").value;
    settings.clockStyle = $("set-clock-style").value;
    settings.spaceStars = $("set-stars").checked;
    settings.spaceFlow = $("set-flow").checked;
    settings.spacePlanet = $("set-planet").checked;
    applyUIStyles();
}
function markSettingsChip() {
    const body = $("set-body"), nav = $("set-nav");
    if (!body || !nav) return;
    const secs = [...body.querySelectorAll(".set-sec")];
    const top = body.getBoundingClientRect().top;
    let cur = secs[0] && secs[0].id;
    secs.forEach(sec => { if (sec.getBoundingClientRect().top - top < 90) cur = sec.id; });
    if (body.scrollTop + body.clientHeight >= body.scrollHeight - 4 && secs.length) cur = secs[secs.length - 1].id;
    nav.querySelectorAll(".set-chip").forEach(ch => {
        const on = ch.dataset.go === cur;
        if (on && !ch.classList.contains("on")) {
            nav.scrollTo({ left: ch.offsetLeft - (nav.clientWidth - ch.offsetWidth) / 2, behavior: reduceMotion() ? "auto" : "smooth" });
        }
        ch.classList.toggle("on", on);
    });
}
function resetAllSettings() {
    if (!confirm("Сбросить все настройки к значениям по умолчанию?\nЗаписи, места и данные ЗП не затрагиваются.")) return;
    Object.assign(settings, DEFAULT_SETTINGS);
    saveSettings();
    settingsSnapshot = { ...settings };
    fillSettingsControls();
    applyUIStyles();
    movePill();
    milestoneFor = undefined;
    render();
    toast("Настройки сброшены");
}
function setupSettingsUI() {
    document.querySelectorAll("#settings-modal select[data-seg]").forEach(sel => {
        const box = document.createElement("div");
        box.className = "seg" + (sel.dataset.seg === "grid" ? " grid" : "");
        box.setAttribute("role", "radiogroup");
        [...sel.options].forEach(o => {
            const b = document.createElement("button");
            b.type = "button"; b.className = "seg-btn"; b.dataset.v = o.value; b.textContent = o.textContent;
            b.setAttribute("role", "radio");
            b.addEventListener("click", () => { if (sel.value !== o.value) { sel.value = o.value; sel.dispatchEvent(new Event("change")); } });
            box.appendChild(b);
        });
        sel.insertAdjacentElement("afterend", box);
        let help = null;
        if ([...sel.options].some(o => o.dataset.desc)) {
            help = document.createElement("div");
            help.className = "set-help";
            box.insertAdjacentElement("afterend", help);
        }
        sel._refresh = () => {
            box.querySelectorAll(".seg-btn").forEach(b => { const on = b.dataset.v === sel.value; b.classList.toggle("on", on); b.setAttribute("aria-checked", on); });
            if (help) { const o = sel.options[sel.selectedIndex]; help.textContent = (o && o.dataset.desc) || ""; }
        };
        sel.addEventListener("change", () => { sel._refresh(); previewSettings(); });
        sel._refresh();
    });
    ["set-stars", "set-flow", "set-planet"].forEach(id => $(id) && $(id).addEventListener("change", previewSettings));
    const themeSel = $("set-theme");
    if (themeSel) themeSel.addEventListener("change", () => {
        if (themeSel.value === "space") {
            [["set-btn-style", "cosmic"], ["set-clock-style", "cosmic"], ["set-border-style", "electric"]].forEach(([id, v]) => { $(id).value = v; $(id)._refresh(); });
        }
        refreshSpaceGroup();
        previewSettings();
    });
    const nav = $("set-nav"), body = $("set-body");
    if (nav) nav.querySelectorAll(".set-chip").forEach(ch => ch.addEventListener("click", () => {
        const t = $(ch.dataset.go);
        if (t && body) body.scrollTo({ top: t.offsetTop - body.offsetTop - 4, behavior: reduceMotion() ? "auto" : "smooth" });
    }));
    if (body) body.addEventListener("scroll", markSettingsChip, { passive: true });
    if ($("set-reset-all")) $("set-reset-all").onclick = resetAllSettings;
    if ($("set-open-export")) $("set-open-export").onclick = () => { closeSettings(); $("btn-export").click(); };
    if ($("set-open-import")) $("set-open-import").onclick = () => { closeSettings(); $("btn-import").click(); };
}
function saveSettingsFromModal() {
    const daily = parseNorm($("set-daily").value, 24, true);
    const monthly = parseNorm($("set-monthly").value, 744, false);
    $("set-daily").classList.toggle("bad", daily === null);
    $("set-monthly").classList.toggle("bad", monthly === null);
    if (daily === null || monthly === null) { toast("Неверная норма. Пример: 8:30"); return; }
    settings.dailyNorm = daily / 60;
    settings.monthlyNorm = monthly / 60;
    settings.uiMode = $("set-ui-mode").value === "classic" ? "classic" : "new";
    settings.theme = $("set-theme").value;
    settings.buttonStyle = $("set-btn-style").value;
    settings.borderStyle = $("set-border-style").value;
    settings.clockStyle = $("set-clock-style").value;
    settings.activityStyle = $("set-activity-style").value;
    settings.firstDayOfWeek = Number($("set-first-day").value);
    settings.notifyEnable = $("set-notify").checked;
    settings.salaryEnabled = $("set-salary").checked;
    settings.spaceStars = $("set-stars").checked;
    settings.spaceFlow = $("set-flow").checked;
    settings.spacePlanet = $("set-planet").checked;
    if (settings.notifyEnable && "Notification" in window && Notification.permission === "default") {
        Notification.requestPermission();
    }
    saveSettings();
    if (!settings.salaryEnabled && $("s-screen") && !$("s-screen").hidden) activateTab("t");
    closeSettings(true);
    movePill();
    milestoneFor = undefined;
    render();
    toast("Настройки сохранены");
}

/* ============================ CLOCK ============================ */
function startClock() {
    const tick = () => {
        if (document.hidden) return;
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

/* ============================ REORDER ============================ */
const KEY_ORDER = "timeTracker.order.v1";
const ORDER_CONTAINERS = { "t-screen": "t", "h-screen": "h", "p-screen": "p", "s-screen": "s", "activity-view-container": "a" };
const ORDER_DEFAULT = { a: ["act-stats", "act-main", "act-trend", "act-insights"] };
let reorderBusy = false;

function readOrder() { try { return JSON.parse(localStorage.getItem(KEY_ORDER) || "{}"); } catch(e) { return {}; } }
function writeOrder(o) { try { localStorage.setItem(KEY_ORDER, JSON.stringify(o)); } catch(e) {} }
function blockIds(c) {
    return c ? [...c.children].filter(x => x.id).map(x => x.id) : [];
}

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
    applyOrder("p-screen", ORDER_DEFAULT.p);
    applyOrder("s-screen", ORDER_DEFAULT.s);
    applyOrder("activity-view-container", ORDER_DEFAULT.a);
}

function setupReorder() {
    ORDER_DEFAULT.t = blockIds($("t-screen"));
    ORDER_DEFAULT.h = blockIds($("h-screen"));
    ORDER_DEFAULT.p = blockIds($("p-screen"));
    ORDER_DEFAULT.s = blockIds($("s-screen"));
    applyOrder("t-screen");
    applyOrder("h-screen");
    applyOrder("p-screen");
    applyOrder("s-screen");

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
    const ty = el => {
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
    document.addEventListener("touchmove", e => { if (drag) e.preventDefault(); }, { passive: false });
    document.addEventListener("contextmenu", e => { if (press || drag) e.preventDefault(); });
}

/* ============================ КАЛЬКУЛЯТОР ЗП ============================ */
const KEY_SAL = "timeTracker.salary.v1";
const SAL_DEF = { rate: 0, cur: "₪", m125: 125, m150: 150, perDay: 0, sickPct: 0, tax: 0, byMonth: {} };
let sal = JSON.parse(JSON.stringify(SAL_DEF));
let salInputsFor = null;
const SAL_COLORS = { p100: "var(--go2)", p125: "var(--acc)", p150: "var(--stop)", sick: "#7d6bff", allow: "#4ea1ff", bonus: "var(--neon)",
    net: "var(--go2)", tax: "var(--acc)", ded: "var(--stop)" };
const monthKey = (y, m) => y + "-" + p2(m + 1);

function loadSal() {
    try { Object.assign(sal, JSON.parse(localStorage.getItem(KEY_SAL) || "{}")); } catch(e) {}
    sal.byMonth = sal.byMonth || {};
}
function saveSal() { try { localStorage.setItem(KEY_SAL, JSON.stringify(sal)); } catch(e) {} }

const num = str => { const v = parseFloat(String(str == null ? "" : str).replace(/\s+/g, "").replace(",", ".")); return isFinite(v) && v >= 0 ? v : 0; };
function money(v, cur) {
    return (Math.round(v * 100) / 100).toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "\u00A0" + (cur || sal.cur);
}
const plain = v => (Math.round(v * 100) / 100).toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pctNum = v => (Math.round(v * 100) / 100).toLocaleString("ru-RU");

function fillSalInputs(mk) {
    const set = (id, v) => { $(id).value = v ? String(v).replace(".", ",") : ""; };
    set("sal-rate", sal.rate);
    $("sal-cur").value = sal.cur;
    set("sal-m125", sal.m125); set("sal-m150", sal.m150);
    set("sal-perday", sal.perDay); set("sal-sick", sal.sickPct); set("sal-tax", sal.tax);
    const bm = sal.byMonth[mk] || {};
    set("sal-bonus", bm.bonus); set("sal-deduct", bm.deduct);
    salInputsFor = mk;
}

function calcSalary(y, m) {
    const { start, end } = monthBounds(y, m);
    const mLog = log.filter(r => r.start >= start && r.start <= end);
    const cc = calc();
    let a = 0, b = 0, c = 0;
    const work = new Set(), sick = new Set(), off = new Set(), hol = new Set();
    mLog.forEach(r => {
        const x = cc[r.id];
        if (x) { a += x.a; b += x.b; c += x.c; }
        const k = dayKey(r.start);
        if (r.type === "sick") sick.add(k);
        else if (r.type === "off") off.add(k);
        else if (r.type === "holiday") hol.add(k);
        else if (x && x.d > 0) work.add(k);
    });
    const mk = monthKey(y, m), bm = sal.byMonth[mk] || {};
    const rate = sal.rate || 0;
    const m125 = (sal.m125 > 0 ? sal.m125 : 125) / 100, m150 = (sal.m150 > 0 ? sal.m150 : 150) / 100;
    const dayH = normMs() / HOUR;
    const lines = [];
    const add = (k, label, detail, amt) => lines.push({ k, label, detail, amt });
    add("p100", "Часы 100%", `${durHM(a)} ч × ${plain(rate)}`, a / HOUR * rate);
    if (b > 0) add("p125", "Часы 125%", `${durHM(b)} ч × ${plain(rate * m125)}`, b / HOUR * rate * m125);
    if (c > 0) add("p150", "Часы 150%", `${durHM(c)} ч × ${plain(rate * m150)}`, c / HOUR * rate * m150);
    if (sick.size && sal.sickPct > 0) add("sick", "Больничный", `${sick.size} дн. × ${durHM(normMs())} ч × ${pctNum(sal.sickPct)}%`, sick.size * dayH * rate * sal.sickPct / 100);
    if (work.size && sal.perDay > 0) add("allow", "Доплаты за дни (проезд, питание)", `${work.size} дн. × ${plain(sal.perDay)}`, work.size * sal.perDay);
    if (bm.bonus > 0) add("bonus", "Премия / прочие начисления", "", bm.bonus);
    const gross = lines.reduce((t, l) => t + l.amt, 0);
    const tax = gross * (sal.tax || 0) / 100;
    const ded = bm.deduct || 0;
    return { y, m, mk, rate, recs: mLog.length, a, b, c, workDays: work.size, sickDays: sick.size, offDays: off.size,
        holDays: hol.size, lines, gross, tax, ded, net: gross - tax - ded,
        title: "Расчётный листок — " + MONTH_NAMES[m] + " " + y };
}

function renderSheet(S, imported) {
    const box = $("blk-sal-sheet");
    if (!box) return;
    const cells = [
        ["c0", String(S.workDays), "рабочих дней"],
        ["c1", durHM(S.a), "часов 100%"],
        ["c2", durHM(S.b), "часов 125%"],
        ["c3", durHM(S.c), "часов 150%"],
        ["c0", String(S.sickDays), "больничных"],
        ["c0", String(S.holDays + S.offDays), "праздн. / выходн."]
    ];
    box.innerHTML = `<div class="sheet-head">
        <div class="chart-title">Табель из Истории<br><span style="font-weight:600;color:var(--mute);font-size:12px">${MONTH_NAMES[S.m]} ${S.y} · записей: ${S.recs}</span></div>
        <button class="sal-import${imported ? " spin" : ""}" id="sal-import" type="button"><span>↻</span> Импорт</button>
      </div>` + (S.recs
        ? `<div class="sheet-grid">${cells.map((c, i) => `<div class="sheet-cell ${c[0]}" style="--i:${i}"><b>${c[1]}</b><span>${c[2]}</span></div>`).join("")}</div>`
        : `<div class="sheet-empty">За этот месяц в Истории нет записей.<br>Добавьте смены на вкладке «Таймер» или «Вручную».</div>`);
}

function renderSalResult(S, silent) {
    const box = $("blk-sal-result");
    if (!box) return;
    if (!(S.rate > 0)) {
        box.innerHTML = `<div class="act-card sal-card"><div class="sal-need">Введите <b>ставку в час</b>, и здесь появится полный расчёт за месяц.</div></div>`;
        return;
    }
    let i = 0;
    const row = (cls, l, d, a, sign) => `<div class="sal-row ${cls}" style="--i:${i++}"><div class="l">${l}${d ? `<span class="d">${d}</span>` : ""}</div><div class="a">${sign || ""}${money(a)}</div></div>`;
    let html = `<div class="act-card sal-card"><div class="chart-title" style="margin-bottom:6px">Расчёт за ${MONTH_NAMES[S.m].toLowerCase()}</div>`;
    S.lines.forEach(l => { html += row("", l.label, l.detail, l.amt); });
    html += row("tot", "Начислено (брутто)", "", S.gross);
    if (S.tax > 0) html += row("minus", "Налоги и взносы", pctNum(sal.tax) + "% от начисленного", S.tax, "−");
    if (S.ded > 0) html += row("minus", "Прочие удержания", "", S.ded, "−");
    html += `<div class="sal-net"><div class="t">К выдаче<br>на руки</div><div class="v" id="sal-net-v" data-v="${S.net}" data-fmt="money" data-cur="${sal.cur}">${money(S.net)}</div></div>
      <div class="sal-note">Ориентировочный расчёт: часы берутся из Истории и делятся на 100% / 125% / 150% по дневной норме ${fmtNorm(settings.dailyNorm)} ч. Праздничные дни входят в часы 100%. Реальные налоги задайте процентом.</div></div>`;
    box.innerHTML = html;
    if (!silent) runCountUps(box);
}

function renderSalChart(S) {
    const box = $("blk-sal-chart");
    if (!box) return;
    if (!(S.rate > 0) || S.gross <= 0) { box.innerHTML = ""; return; }
    const bar = (parts, total) => {
        const live = parts.filter(p => p.v > 0);
        return `<div class="sal-bar">${live.map((p, i) => `<i style="flex:${p.v};background:${p.c};animation-delay:${i * 90}ms" title="${p.l}"></i>`).join("")}</div>` +
            `<div class="sal-leg">${live.map(p => `<span style="--c:${p.c}">${p.l} <b>${Math.round(p.v / total * 100)}%</b></span>`).join("")}</div>`;
    };
    const names = { p100: "100%", p125: "125%", p150: "150%", sick: "Больничный", allow: "Доплаты", bonus: "Премия" };
    const parts1 = S.lines.map(l => ({ l: names[l.k], v: l.amt, c: SAL_COLORS[l.k] }));
    const parts2 = [{ l: "На руки", v: Math.max(0, S.net), c: SAL_COLORS.net }, { l: "Налоги", v: S.tax, c: SAL_COLORS.tax }, { l: "Удержания", v: S.ded, c: SAL_COLORS.ded }];
    box.innerHTML = `<div class="act-card sal-card"><div class="chart-title">Из чего складывается начисление</div>${bar(parts1, S.gross)}` +
        `<div class="chart-title">Куда уходит начисленное</div>${bar(parts2, parts2.reduce((t, p) => t + p.v, 0) || 1)}</div>`;
}

function renderSalary(opts = {}) {
    const y = calCurrentDate.getFullYear(), m = calCurrentDate.getMonth(), mk = monthKey(y, m);
    if ($("sal-month-label")) $("sal-month-label").textContent = MONTH_NAMES[m] + " " + y;
    if (salInputsFor !== mk) fillSalInputs(mk);
    const S = calcSalary(y, m);
    const boxes = ["blk-sal-sheet", "blk-sal-result", "blk-sal-chart"].map($);
    boxes.forEach(b => b && b.classList.toggle("no-anim", !!opts.silent));
    renderSheet(S, opts.imported);
    renderSalResult(S, opts.silent);
    renderSalChart(S);
    return S;
}

function buildSlipPDF(S) {
    const W = 1240, H = 1754, M = 80, FONT = "Arial, Helvetica, sans-serif";
    const cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    const g = cv.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, W, H);
    g.textBaseline = "alphabetic"; g.textAlign = "left";
    g.fillStyle = "#111"; g.font = `700 46px ${FONT}`; g.fillText(S.title, M, M + 46);
    g.fillStyle = "#555"; g.font = `400 26px ${FONT}`;
    g.fillText(`Ставка: ${money(S.rate)} в час · дневная норма ${fmtNorm(settings.dailyNorm)} ч`, M, M + 96);
    g.fillText(`Табель: ${S.workDays} раб. дн. · 100%: ${durHM(S.a)} · 125%: ${durHM(S.b)} · 150%: ${durHM(S.c)}`, M, M + 136);
    let y = 270;
    const line = (label, detail, amt, o = {}) => {
        const h = detail ? 84 : 66;
        if (o.bg) { g.fillStyle = o.bg; g.fillRect(M, y, W - 2 * M, h); }
        g.textBaseline = "middle";
        g.textAlign = "left"; g.fillStyle = o.color || "#111"; g.font = `${o.bold ? 700 : 600} ${o.size || 30}px ${FONT}`;
        g.fillText(label, M + 20, y + (detail ? h * 0.36 : h / 2));
        if (detail) { g.fillStyle = "#777"; g.font = `400 23px ${FONT}`; g.fillText(detail, M + 20, y + h * 0.72); }
        g.textAlign = "right"; g.fillStyle = o.color || "#111"; g.font = `700 ${o.size || 30}px ${FONT}`;
        g.fillText(amt, W - M - 20, y + h / 2);
        g.strokeStyle = "#d5ddd8"; g.lineWidth = 1; g.beginPath(); g.moveTo(M, y + h); g.lineTo(W - M, y + h); g.stroke();
        y += h;
    };
    g.strokeStyle = "#1f7a4d"; g.lineWidth = 3; g.beginPath(); g.moveTo(M, 250); g.lineTo(W - M, 250); g.stroke();
    S.lines.forEach(l => line(l.label, l.detail, money(l.amt)));
    line("Начислено (брутто)", "", money(S.gross), { bold: true, bg: "#eef5f0" });
    if (S.tax > 0) line("Налоги и взносы", pctNum(sal.tax) + "% от начисленного", "− " + money(S.tax), { color: "#b3261e" });
    if (S.ded > 0) line("Прочие удержания", "", "− " + money(S.ded), { color: "#b3261e" });
    y += 24;
    g.fillStyle = "#1f7a4d"; g.fillRect(M, y, W - 2 * M, 110);
    g.textBaseline = "middle"; g.textAlign = "left"; g.fillStyle = "#fff"; g.font = `700 34px ${FONT}`;
    g.fillText("К выдаче на руки", M + 24, y + 55);
    g.textAlign = "right"; g.font = `800 44px ${FONT}`; g.fillText(money(S.net), W - M - 24, y + 55);
    g.textAlign = "left"; g.textBaseline = "alphabetic"; g.fillStyle = "#888"; g.font = `400 22px ${FONT}`;
    g.fillText("Ориентировочный расчёт · сформировано " + dt(Date.now()), M, H - 40);
    const b64 = cv.toDataURL("image/jpeg", 0.92).split(",")[1];
    const bin = atob(b64), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return jpegsToPDF([{ bytes, w: W, h: H }]);
}
async function shareSlip() {
    const S = calcSalary(calCurrentDate.getFullYear(), calCurrentDate.getMonth());
    if (!(S.rate > 0)) { toast("Сначала введите ставку в час"); return; }
    toast("Готовлю листок…");
    await new Promise(r => setTimeout(r, 30));
    try {
        const ok = await shareFile("salary-" + S.mk + ".pdf", "application/pdf", bytesToB64(buildSlipPDF(S)), S.title);
        if (ok) toast("Расчётный листок готов");
    } catch(e) { alert("Ошибка создания PDF: " + ((e && e.message) || e)); }
}

function setupSalary() {
    loadSal();
    bindMonthNav("sal-prev", "sal-next");
    const onInput = () => {
        sal.rate = num($("sal-rate").value);
        sal.cur = $("sal-cur").value;
        sal.m125 = num($("sal-m125").value) || 125;
        sal.m150 = num($("sal-m150").value) || 150;
        sal.perDay = num($("sal-perday").value);
        sal.sickPct = Math.min(100, num($("sal-sick").value));
        sal.tax = Math.min(100, num($("sal-tax").value));
        const mk = monthKey(calCurrentDate.getFullYear(), calCurrentDate.getMonth());
        sal.byMonth[mk] = { bonus: num($("sal-bonus").value), deduct: num($("sal-deduct").value) };
        saveSal();
        renderSalary({ silent: true });
    };
    ["sal-rate", "sal-cur", "sal-m125", "sal-m150", "sal-perday", "sal-sick", "sal-tax", "sal-bonus", "sal-deduct"].forEach(id => {
        const el = $(id);
        if (!el) return;
        el.addEventListener(id === "sal-cur" ? "change" : "input", onInput);
    });
    const sheet = $("blk-sal-sheet");
    if (sheet) sheet.addEventListener("click", e => {
        if (!e.target.closest("#sal-import")) return;
        const S = renderSalary({ imported: true });
        toast("Импортировано из Истории: " + S.recs + " " + (S.recs % 10 === 1 && S.recs % 100 !== 11 ? "запись" : "записей"));
    });
    if ($("sal-share")) $("sal-share").onclick = shareSlip;
}

/* ============================ INIT ============================ */
function init() {
    loadSettings();
    load();
    if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) document.body.classList.add("is-native");
    setupReorder();
    setupPlaces();
    setupSalary();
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
                logVersion++;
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
            logVersion++;
            log.sort((x, y2) => x.start - y2.start);
            calCurrentDate = new Date(y, mo - 1, 1);
            save(); render();
            activateTab("h");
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
    if ($("export-print-btn")) $("export-print-btn").onclick = printReport;
    [["ods", "export-ods-btn"], ["csv", "export-csv-btn"], ["html", "export-html-btn"], ["txt", "export-txt-btn"], ["json", "export-json-btn"]]
        .forEach(([k, id]) => { if ($(id)) $(id).onclick = () => exportAs(k); });

    if ($("btn-import")) $("btn-import").onclick = () => $("file-import").click();
    if ($("file-import")) $("file-import").onchange = e => {
        if (e.target.files && e.target.files.length) {
            const files = [...e.target.files];
            e.target.value = "";
            (async () => { for (const f of files) await importFile(f); })();
        }
    };

    if ($("clear")) $("clear").onclick = () => {
        if (!confirm("Удалить ВСЕ записи без возможности восстановления?")) return;
        log = []; startTs = null; logVersion++; save(); render();
    };

    if ($("reset-order")) $("reset-order").onclick = () => { resetOrder(); toast("Порядок блоков сброшен"); };
    [["set-daily", 24, true], ["set-monthly", 744, false]].forEach(([id, maxH, compact]) => {
        const el = $(id);
        if (!el) return;
        el.addEventListener("input", () => el.classList.remove("bad"));
        el.addEventListener("blur", () => {
            const v = parseNorm(el.value, maxH, compact);
            if (v === null) el.classList.add("bad");
            else { el.value = Math.floor(v / 60) + ":" + p2(v % 60); el.classList.remove("bad"); }
        });
    });
    document.querySelectorAll(".colon-btn").forEach(b => {
        b.addEventListener("pointerdown", e => e.preventDefault());
        b.addEventListener("click", () => {
            const el = $(b.dataset.for);
            if (!el) return;
            const a = el.selectionStart ?? el.value.length, z2 = el.selectionEnd ?? a;
            el.value = el.value.slice(0, a) + ":" + el.value.slice(z2);
            el.setSelectionRange(a + 1, a + 1);
            el.focus();
            el.dispatchEvent(new Event("input"));
        });
    });
    setupSettingsUI();
    if ($("btn-settings")) $("btn-settings").onclick = openSettings;
    if ($("settings-cancel")) $("settings-cancel").onclick = () => closeSettings();
    if ($("settings-close")) $("settings-close").onclick = () => closeSettings();
    if ($("settings-save")) $("settings-save").onclick = saveSettingsFromModal;

    setupEditSplit();
    if ($("edit-close")) $("edit-close").onclick = closeEdit;
    if ($("edit-cancel")) $("edit-cancel").onclick = closeEdit;
    if ($("edit-save")) $("edit-save").onclick = saveEdit;

    document.addEventListener("keydown", e => {
        if (e.key !== "Escape") return;
        closeSettings(); closeEdit(); closePlaceModal();
        if ($("export-modal")) $("export-modal").hidden = true;
    });

    initSync();
}
document.addEventListener("DOMContentLoaded", init);
