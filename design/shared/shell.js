"use strict";

/* ==========================================================================
   벌컥 (Bulkuk) M1 — Shared Responsive Shell, Icons, UI Primitives & Sheets
   Synced with origin/main (6d9a798):
   - 4/5-tab Bottom/Sidebar IA including [매장] Hub (/store/*)
   - Open Manual Required Checklist inside openBlock
   - Quick Supply Request Sheet & Image Lightbox
   - Full GPS + Edge-Case Scenario Switcher
   ========================================================================== */

window.BKShell = (() => {
  const { e } = BK;

  const ASSETS = {
    logoStacked: "../../frontend/public/brand/bulkuk-logo-stacked-duotone.svg",
    wordmarkEn: "../../frontend/public/brand/bulkuk-wordmark-en-white.svg",
    wordmarkKo: "../../frontend/public/brand/bulkuk-wordmark-ko-amber.svg",
    menuGlass: "../../frontend/public/images/menu-glass.webp",
    storefront: "../../frontend/public/images/storefront.webp",
    pour: "../../frontend/public/images/pour.webp"
  };

  function resolveImg(key) {
    if (!key) return "";
    if (key.startsWith("data:") || key.startsWith("http") || key.startsWith("..")) return key;
    return ASSETS[key] || "";
  }

  const PAGE_MAP = {
    "/": "home.html",
    "/operations": "operations.html",
    "/operations/close": "operations-close.html",
    "/store/recipes": "store-recipes.html",
    "/store/recipes/detail": "store-recipe-detail.html",
    "/store/manuals": "store-manuals.html",
    "/store/supplies": "store-supplies.html",
    "/shifts": "shifts.html",
    "/payroll": "payroll.html",
    "/admin": "admin.html",
    "/support": "support.html",
    "/support/detail": "support-detail.html",
    "/auth": "auth.html",
    "/auth/inactive": "auth-inactive.html"
  };

  const TITLES = {
    "/": "운영 홈",
    "/operations": "오픈·마감",
    "/operations/close": "일일 마감",
    "/store/recipes": "매장 · 레시피",
    "/store/recipes/detail": "레시피 상세",
    "/store/manuals": "매장 · 매뉴얼",
    "/store/supplies": "매장 · 필요 물품",
    "/shifts": "근무표",
    "/payroll": "내 급여",
    "/admin": "매장 관리",
    "/support": "개발자 문의",
    "/support/detail": "문의 상세",
    "/auth": "계정 연결",
    "/auth/inactive": "접근 제한 안내"
  };

  const ART = {
    home: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    ops: '<path d="M3 10h18L19 4H5l-2 6Zm1 0v9a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-9M8 20v-6h5v6M3 10a3 3 0 0 0 5 2 3 3 0 0 0 4 0 3 3 0 0 0 4 0 3 3 0 0 0 5-2"/>',
    store: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/><path d="M8 7h8M8 11h5"/>',
    shifts: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18M7 14h2m4 0h2m-8 3h2"/>',
    payroll: '<rect x="3" y="5" width="18" height="15" rx="3"/><path d="M21 10h-6a3 3 0 0 0 0 6h6"/><circle cx="16" cy="13" r=".7"/>',
    admin: '<path d="M3 6h7m5 0h6M3 12h2m6 0h10M3 18h10m5 0h3"/><circle cx="12.5" cy="6" r="2.5"/><circle cx="8" cy="12" r="2.5"/><circle cx="15.5" cy="18" r="2.5"/>',
    support: '<path d="M21 12a9 9 0 1 1-3.2-6.9L21 4v8Z"/><path d="M9.5 10.5a2.5 2.5 0 0 1 4.8.8c0 1.4-2.3 1.7-2.3 3.2"/><path d="M12 17.5h.01"/>',
    bell: '<path d="M4 17h16c-2-2-2-4-2-7a6 6 0 0 0-12 0c0 3 0 5-2 7Zm6 3a2 2 0 0 0 4 0"/>',
    people: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20v-2a6.5 6.5 0 0 1 13 0v2m2-15a3.5 3.5 0 0 1 0 7m2 2a5 5 0 0 1 3 5"/>',
    checkUser: '<circle cx="8.5" cy="8" r="3.5"/><path d="M2 20v-2a6.5 6.5 0 0 1 11-4.5m2 2 2.4 2.4L22 13"/>',
    alert: '<path d="m10.5 4-8 14a1.5 1.5 0 0 0 1.3 2.3h16.4a1.5 1.5 0 0 0 1.3-2.3l-8-14a1.7 1.7 0 0 0-3 0Z"/><path d="M12 9v4m0 3h.01"/>',
    requests: '<rect x="5" y="5" width="14" height="16" rx="2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="m9 14 2 2 4-5"/>',
    pin: '<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 0 1 14 0Z"/><circle cx="12" cy="10" r="2"/>',
    gps: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/>',
    note: '<path d="M5 3h11l4 4v14H5zM15 3v5h5M8 12h8m-8 4h6"/>',
    cart: '<circle cx="9" cy="20" r="1.5"/><circle cx="17" cy="20" r="1.5"/><path d="M3 4h2l2.4 11.2a1 1 0 0 0 1 .8h9.8a1 1 0 0 0 1-.8L21 8H6"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14M10 11v6m4-6v6"/>',
    chevron: '<path d="m9 5 7 7-7 7"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    left: '<path d="m14 5-7 7 7 7"/>',
    switch: '<path d="M4 8h15l-4-4m5 12H5l4 4"/>',
    close: '<path d="m5 5 14 14M19 5 5 19"/>',
    check: '<path d="m4 12 5 5L20 6"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
    edit: '<path d="m14 6 4 4m-14 9 1-5L16 3l5 5L10 19z"/>',
    plus: '<path d="M12 4v16M4 12h16"/>',
    lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 8V4H4v12h4"/>',
    moon: '<path d="M20 15A9 9 0 0 1 9 3a9 9 0 1 0 11 12Z"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    login: '<path d="M13 4h7v16h-7M3 12h12m-5-5 5 5-5 5"/>',
    ban: '<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>',
    camera: '<path d="M4 7h3l2-2h6l2 2h3a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="3.2"/>'
  };

  function ic(name, size = 19) {
    return '<svg aria-hidden="true" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' + (ART[name] || "") + "</svg>";
  }
  function pill(txt, tone = "neutral", dot = false) {
    return '<span class="pill ' + tone + '">' + (dot ? "<i></i>" : "") + e(txt) + "</span>";
  }
  function avatar(p) {
    return '<span class="avatar ' + e(p?.tone || "ochre") + '">' + e((p?.name || "직원").slice(-2)) + "</span>";
  }
  function btn(label, action, cls = "btn", icon = "", disabled = false) {
    return '<button type="button" class="' + cls + '" data-act="' + e(action) + '" ' + (disabled ? "disabled" : "") + ">" + (icon ? ic(icon, 16) : "") + e(label) + "</button>";
  }
  function inputText(label, field, opts = "") {
    return '<label class="field">' + e(label) + '<input name="' + field + '" ' + opts + "></label>";
  }

  /* 근무 시간 슬라이더: 손잡이 2개로 출근·퇴근 시각을 고른다 (구현: ShiftTimeRangeSlider.tsx).
     값은 영업일 0시부터 지난 분이라 자정을 넘긴 퇴근도 숫자 하나로 표현된다 (익일 01:00 = 1500). */
  const RANGE_STEP = 30;
  const RANGE_KEYS = { ArrowLeft: -30, ArrowDown: -30, ArrowRight: 30, ArrowUp: 30, PageDown: -60, PageUp: 60 };
  const rangeText = (start, end) => BK.longTime(start) + " ~ " + BK.longTime(end);
  const rangeDuration = m => (m >= 60 ? Math.floor(m / 60) + "시간" : "") + (m % 60 ? (m >= 60 ? " " : "") + m % 60 + "분" : "");
  const rangeFill = (min, max, start, end) =>
    "left:" + ((start - min) / (max - min)) * 100 + "%;width:" + Math.max(((end - start) / (max - min)) * 100, 0) + "%";
  // 두 손잡이가 겹쳤을 때 오른쪽 절반에서는 출근 손잡이를 위에 둬야 왼쪽으로 끌어 풀 수 있다.
  const startOnTop = (min, max, start) => start - min > (max - min) / 2;

  function timeRange(o) {
    // 기본 축은 낮 12:00 ~ 익일 06:00. 축에 담기지 않는 기존 일정은 정시 단위로 넓혀 담는다.
    const min = Math.min(720, Math.floor(o.start / 60) * 60);
    const max = Math.max(1800, Math.ceil(o.end / 60) * 60);
    let ticks = "";
    for (let m = Math.ceil(min / 180) * 180; m <= max; m += 180) {
      ticks += '<span style="left:' + ((m - min) / (max - min)) * 100 + '%">' + String(Math.floor(m / 60) % 24).padStart(2, "0") + "</span>";
    }
    const top = startOnTop(min, max, o.start);
    // step 은 1분이다. 30분으로 두면 브라우저가 23:10 같은 기존 값을 손대지 않아도 바꿔 버린다.
    const thumb = (which, name, label, value, z) =>
      '<input type="range" data-thumb="' + which + '" name="' + e(name) + '" min="' + min + '" max="' + max + '" step="1" value="' + value +
      '" aria-label="' + e(label) + '" style="z-index:' + z + '">';
    return '<div class="timerange" role="group" aria-label="' + e(o.label) + '">' +
      '<div class="timerange-head"><span>' + e(o.label) + "</span><span><output>" + rangeText(o.start, o.end) + "</output><small>" + rangeDuration(o.end - o.start) + "</small></span></div>" +
      '<div class="dual-range"><div class="dual-range-track" aria-hidden="true"><i style="' + rangeFill(min, max, o.start, o.end) + '"></i></div>' +
      thumb("start", o.startName, o.startLabel, o.start, top ? 2 : 1) +
      thumb("end", o.endName, o.endLabel, o.end, top ? 1 : 2) + "</div>" +
      '<div class="timerange-ticks" aria-hidden="true">' + ticks + "</div></div>";
  }

  // 옮긴 손잡이만 30분 단위로 맞추고 반대쪽은 건드리지 않는다. 출근·퇴근 사이는 30분 이상 띄운다.
  function moveRangeThumb(input, raw) {
    const wrap = input.closest(".timerange");
    const startEl = wrap.querySelector('[data-thumb="start"]');
    const endEl = wrap.querySelector('[data-thumb="end"]');
    const min = Number(input.min);
    const max = Number(input.max);
    const snapped = Math.round(raw / RANGE_STEP) * RANGE_STEP;
    if (input === startEl) {
      const latest = Math.floor((Number(endEl.value) - RANGE_STEP) / RANGE_STEP) * RANGE_STEP;
      startEl.value = Math.max(min, Math.min(snapped, latest));
    } else {
      const earliest = Math.ceil((Number(startEl.value) + RANGE_STEP) / RANGE_STEP) * RANGE_STEP;
      endEl.value = Math.min(max, Math.max(snapped, earliest));
    }
    const start = Number(startEl.value);
    const end = Number(endEl.value);
    wrap.dataset.touched = "1";
    wrap.querySelector("output").textContent = rangeText(start, end);
    wrap.querySelector(".timerange-head small").textContent = rangeDuration(end - start);
    wrap.querySelector(".dual-range-track i").style.cssText = rangeFill(min, max, start, end);
    const top = startOnTop(min, max, start);
    startEl.style.zIndex = top ? 2 : 1;
    endEl.style.zIndex = top ? 1 : 2;
  }

  function heading(title, sub, controls = "") {
    return '<div class="pagehead"><div><h1>' + title + "</h1><p>" + sub + "</p></div>" + controls + "</div>";
  }
  function panel(title, body, extra = "", klass = "") {
    return '<section class="panel ' + klass + '"><header class="sectionhead"><h2>' + title + "</h2>" + extra + "</header>" + body + "</section>";
  }
  function empty(txt) {
    return '<p class="empty">' + e(txt) + "</p>";
  }
  function tabsBar(values, current, prefix) {
    return '<div class="segments">' + values.map(([id, label]) =>
      '<button type="button" data-act="' + prefix + ":" + id + '" class="' + (current === id ? "selected" : "") + '">' + e(label) + "</button>"
    ).join("") + "</div>";
  }
  function empName(st, id) { return BK.member(st, id)?.name || "직원"; }
  function dateLabel(d) { return BK.fmt(d, { month: "long", day: "numeric", weekday: "short" }); }

  function attStatus(st, r) {
    if (r.absent) return pill("미근무", "neutral");
    if (r.flag || (r.cin != null && r.cout == null && st.records[st.day]?.closed != null)) return pill("퇴근 미체크", "rose");
    if (r.cout != null) return pill(r.fixes.length ? "퇴근·보정됨" : "퇴근 완료", r.fixes.length ? "gold" : "neutral", true);
    if (r.cin != null) return pill("근무 중", "green", true);
    return pill("출근 예정", "neutral", true);
  }

  function staffList(st, rows) {
    if (!rows.length) return empty("이 영업일에 배정된 근무 일정이 없어요.");
    return "<div>" + rows.map(r => {
      const p = BK.member(st, r.emp);
      return '<div class="staffrow">' + avatar(p) +
        '<div class="staffname"><strong>' + e(p.name) + "</strong> <small>" + BK.roles[p.role] + (BK.openGranted(st, r) ? " · 오픈 권한" : "") + "</small></div>" +
        '<span class="range">' + BK.time(r.start) + " – " + BK.time(r.end) + "</span>" +
        '<span class="statuscol">' + attStatus(st, r) + "</span></div>";
    }).join("") + "</div>";
  }

  function noteCard(st) {
    const prev = BK.lastClosed(st);
    const author = prev ? e(empName(st, prev.closeBy)) + " " + BK.roles[BK.member(st, prev.closeBy)?.role] : "매장";
    return '<section class="paper">' +
      '<img class="note-glass" src="' + ASSETS.menuGlass + '" alt="">' +
      '<div class="paperbar"><span>' + ic("note", 16) + " 마감 노트 · 전일 인수인계</span></div>" +
      "<h2>전일 전달사항</h2>" +
      "<p>" + e(prev?.note || "전일 특이사항이 없습니다.") + "</p>" +
      "<footer><span>" + ic("user", 14) + " " + author + "</span><time>" + (prev ? BK.fmt(prev.day, { month: "2-digit", day: "2-digit" }) + " 영업일" : "") + "</time></footer>" +
      "</section>";
  }

  function hero(st, me) {
    const r = st.records[st.day];
    const open = r && r.closed == null;
    const closed = r && r.closed != null;
    const isLead = me.role !== "CREW";
    const ctaLabel = isLead ? "오픈·마감 보기" : (BK.allowedOpen(st, me) && !r ? "매장 오픈하기" : "내 근무표 보기");
    const ctaAct = isLead || (BK.allowedOpen(st, me) && !r) ? "nav:/operations" : "nav:/shifts";
    return '<section class="hero"><div class="hero-photo"></div><div class="hero-inner">' +
      '<div class="hero-meta">' + pill(open ? "영업 중" : closed ? "마감 완료" : "오픈 전", open ? "green" : closed ? "violet" : "neutral", true) +
      (open ? '<span class="open-time">' + BK.time(r.opened) + " 오픈 · " + e(empName(st, r.openBy)) + "</span>" : "") + "</div>" +
      "<h2>송리단길 벌컥</h2>" +
      "<p>" + ic("pin", 15) + " 송파구 백제고분로41길 36 101호</p>" +
      btn(ctaLabel, ctaAct, "hero-btn", isLead ? "ops" : "shifts") +
      "</div></section>";
  }

  function metric(icon, accent, title, num, unit, action) {
    return '<button type="button" class="metric" data-act="' + action + '">' +
      '<span class="metric-ico ' + accent + '">' + ic(icon, 20) + "</span>" +
      '<span class="metric-title">' + title + "</span>" +
      '<span class="metric-value">' + num + "<small>" + unit + "</small></span></button>";
  }

  function manualChecklistHtml(manuals, checkMap, changePrefix) {
    if (!manuals.length) return "";
    return '<div class="manual-check-list">' + manuals.map(m =>
      '<label class="check-item">' +
      '<input type="checkbox" data-change="' + changePrefix + ':' + e(m.id) + '" ' + (checkMap[m.id] ? "checked" : "") + '>' +
      '<div><strong>' + e(m.title) + (m.required ? " " + pill("필수", "rose") : " " + pill("참고", "neutral")) + '</strong>' +
      (m.desc ? '<small>' + e(m.desc) + '</small>' : "") + '</div></label>'
    ).join("") + '</div>';
  }

  function openBlock(st, me, ack, openChecks = {}) {
    const pending = BK.activeRecord(st);
    const isLead = me.role !== "CREW";
    if (pending && pending.day !== st.day) {
      return '<div class="warning danger-box">' + ic("alert", 20) + "<div><strong>" + dateLabel(pending.day) + " 마감이 완료되지 않았습니다.</strong><p>전일 마감을 먼저 완료해야 새 영업일을 오픈할 수 있어요.</p>" +
        (isLead ? btn("관리자 마감 바로가기", "nav:/operations/close", "btn secondary small") : '<small class="muted">매니저 또는 사장님께 마감을 요청해 주세요.</small>') + "</div></div>";
    }
    const openManuals = (st.manuals || []).filter(m => m.phase === "OPEN").sort((a, b) => a.order - b.order);
    const missingReq = openManuals.filter(m => m.required && !openChecks[m.id]).length;
    const own = BK.shifts(st, st.day).find(x => x.emp === me.id);
    const needClockIn = me.role !== "OWNER" && !own?.cin;

    const checklistPanel = openManuals.length
      ? panel("오픈 매뉴얼 체크리스트",
          '<p class="hint">필수 항목을 모두 체크해야 매장 오픈을 시작할 수 있습니다 (완료 시 체크 스냅샷 영구 보존).</p>' +
          manualChecklistHtml(openManuals, openChecks, "open-check"),
          pill(missingReq ? "필수 " + missingReq + "건 남음" : "필수 체크 완료", missingReq ? "rose" : "green"))
      : "";

    return checklistPanel +
      '<div class="openbox"><label class="checkline"><input type="checkbox" data-change="ack" ' + (ack ? "checked" : "") + "> 전일 전달사항 확인 완료</label>" +
      (needClockIn
        ? btn("출근 체크 먼저 하기", "attendance", "btn secondary", "gps", st.offline)
        : btn("매장 오픈 시작하기", "open-store", "btn amber", "sun", st.offline || !ack || missingReq > 0 || !BK.allowedOpen(st, me))) +
      "</div>";
  }

  function monthSelect(st, period) {
    const months = BK.relevantMonths(st);
    return '<label class="monthsel">' + ic("shifts", 16) + '<select data-change="month" aria-label="조회 월">' +
      months.map(m => '<option value="' + m + '" ' + (m === period ? "selected" : "") + ">" + m.replace("-", "년 ") + "월" + (st.snapshots[m] ? " · 확정" : "") + "</option>").join("") +
      "</select></label>";
  }

  function buildHref(routePath, extraQuery = "", isEmbed = false) {
    const file = PAGE_MAP[routePath] || "home.html";
    const sp = new URLSearchParams(extraQuery);
    if (isEmbed) sp.set("embed", "1");
    const qs = sp.toString();
    return qs ? file + "?" + qs : file;
  }

  function storeHubTabs(ctx, active) {
    const neededCnt = (ctx.st.supplies || []).filter(x => x.status === "NEEDED").length;
    const roleQs = ctx.isolated && ctx.q.role ? "role=" + encodeURIComponent(ctx.q.role) : "";
    const tabs = [
      ["recipes", "/store/recipes", "레시피"],
      ["manuals", "/store/manuals", "매뉴얼"],
      ["supplies", "/store/supplies", "필요 물품" + (neededCnt ? " (" + neededCnt + ")" : "")]
    ];
    return '<nav class="hub-nav" aria-label="매장 허브 메뉴">' + tabs.map(([key, route, label]) =>
      '<a href="' + buildHref(route, roleQs, ctx.q.embed) + '" class="' + (active === key ? "active" : "") + '">' + e(label) + '</a>'
    ).join("") + '</nav>';
  }

  function supplyQuickCard(st) {
    const needed = (st.supplies || []).filter(x => x.status === "NEEDED");
    const urgentCnt = needed.filter(x => x.urgency === "URGENT").length;
    return '<section class="supply-quick">' +
      '<div class="supply-quick-left">' +
      '<span class="metric-ico ' + (urgentCnt ? "rose-ink" : "amber-ink") + '">' + ic("cart", 20) + '</span>' +
      '<div><strong>매장 필요 물품 ' + needed.length + '건 ' + (urgentCnt ? pill("긴급 " + urgentCnt + "건", "rose") : "") + '</strong>' +
      '<small>' + (needed.length ? e(needed.slice(0, 2).map(x => x.itemName).join(", ")) + (needed.length > 2 ? " 외 " + (needed.length - 2) + "건" : "") : "부족한 소모품·재료를 3초 만에 등록해 주세요.") + '</small></div>' +
      '</div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
      btn("바로 등록", "quick-supply", "btn amber small", "plus", st.offline) +
      btn("목록", "nav:/store/supplies", "btn secondary small") +
      '</div></section>';
  }

  function openLightbox(ctx, src, title) {
    if (!src) return;
    ctx.show(title || "이미지 확대", '<img class="lightbox-img" src="' + e(src) + '" alt="' + e(title || "") + '">');
  }

  function mount(config) {
    const root = document.querySelector("#app");
    const dialog = document.querySelector("#sheet");
    const { st, q, isolated } = BK.initState({
      defaultRole: config.defaultRole,
      requireRoles: config.requireRoles,
      ensureOpenRecord: config.ensureOpenRecord
    });

    let geo = null, geoToken = 0, toastTimer = null, navigating = false;

    const ctx = {
      st, q, isolated,
      me: () => BK.member(st, st.active),
      isLead: () => ctx.me().role !== "CREW",
      isOwner: () => ctx.me().role === "OWNER",
      dayRows: () => BK.shifts(st, st.day),
      record: () => st.records[st.day],
      waiting: () => st.requests.filter(r => r.status === "pending"),
      empName: id => empName(st, id),
      dateLabel,
      notify(msg) {
        clearTimeout(toastTimer);
        const t = document.querySelector("#toast");
        if (dialog.open) dialog.appendChild(t); else document.body.appendChild(t);
        t.textContent = msg;
        t.classList.add("show");
        toastTimer = setTimeout(() => t.classList.remove("show"), 3200);
      },
      persist(msg) {
        BK.save(st, isolated);
        if (msg) ctx.notify(msg);
      },
      show(title, body) {
        const t = document.querySelector("#toast");
        if (dialog.querySelector("#toast")) document.body.appendChild(t);
        dialog.innerHTML = '<div class="sheethead"><h2>' + e(title) + '</h2><button type="button" class="iconbtn" aria-label="닫기" data-act="dismiss">' + ic("close") + '</button></div><div class="sheetbody">' + body + "</div>";
        if (!dialog.open) dialog.showModal();
      },
      closeSheet() {
        if (dialog.open) dialog.close();
        geoToken++;
      },
      go(routePath, extraQuery = "") {
        navigating = true;
        ctx.closeSheet();
        if (routePath === config.route && !extraQuery) {
          navigating = false;
          render();
          return;
        }
        const sp = new URLSearchParams(extraQuery);
        if (isolated && q.role && !sp.has("role")) sp.set("role", q.role);
        location.href = buildHref(routePath, sp.toString(), q.embed);
      },
      render,
      repaint() { ctx.closeSheet(); render(); },
      openAttendance: attendanceSheet,
      openQuickSupply: quickSupplySheet,
      openLightbox: (src, title) => openLightbox(ctx, src, title)
    };

    // 최신 M1 4/5탭 IA (CREW 4탭 · MANAGER 5탭 · OWNER 5탭)
    function navItems() {
      return [
        ["/", "home", "홈"],
        ...(ctx.isLead() ? [["/operations", "ops", "오픈·마감"]] : []),
        ["/store/recipes", "store", "매장"],
        ["/shifts", "shifts", "근무표"],
        ctx.isOwner() ? ["/admin", "admin", "관리"] : ["/payroll", "payroll", "내 급여"]
      ];
    }

    function navBase(r) {
      if (r.startsWith("/operations")) return "/operations";
      if (r.startsWith("/store")) return "/store/recipes";
      return r;
    }

    function navHtml(mobile = false) {
      const cur = navBase(config.route);
      const roleQs = isolated && q.role ? "role=" + encodeURIComponent(q.role) : "";
      const urgentSup = (st.supplies || []).filter(x => x.status === "NEEDED" && x.urgency === "URGENT").length;
      return navItems().map(([url, icon, title]) =>
        '<a href="' + buildHref(url, roleQs, q.embed) + '" class="navitem ' + (url === cur ? "active" : "") + '" ' + (url === cur ? 'aria-current="page"' : "") + ">" +
        ic(icon, mobile ? 19 : 18) + "<span>" + title + "</span>" +
        (url === "/shifts" && ctx.isLead() && ctx.waiting().length && !mobile ? '<b class="navnum">' + ctx.waiting().length + "</b>" : "") +
        (url === "/store/recipes" && urgentSup && !mobile ? '<b class="navnum" style="background:#46332f;color:#efac96">' + urgentSup + "</b>" : "") +
        "</a>"
      ).join("");
    }

    function offlineBarHtml() {
      return st.offline
        ? '<div class="offline-bar" role="alert">' + ic("alert", 16) + '<span>오프라인 상태입니다 · 출퇴근 체크와 오픈·마감 저장은 네트워크 연결이 필요합니다.</span></div>'
        : "";
    }

    function shellHtml() {
      const p = ctx.me();
      const routeTitle = config.title || TITLES[config.route] || "운영 홈";
      const homeHref = buildHref("/", isolated && q.role ? "role=" + encodeURIComponent(q.role) : "", q.embed);
      if (config.authShell) {
        return '<div class="content" style="margin-left:0">' +
          offlineBarHtml() +
          '<header class="top">' +
          '<a href="' + homeHref + '" class="topbrand" style="display:flex" aria-label="벌컥 홈"><img class="brand-ko" src="' + ASSETS.wordmarkKo + '" alt="벌컥"><img class="brand-en" src="' + ASSETS.wordmarkEn + '" alt="BULKUK"></a>' +
          '<div class="topright">' +
          btn("역할·시나리오", "role", "btn secondary small", "switch") +
          '</div></header><main id="main" tabindex="-1" style="padding-bottom:36px"></main></div>';
      }
      return '<aside class="sidebar">' +
        '<a href="' + homeHref + '" class="brand"><img class="brand-wordmark" src="' + ASSETS.wordmarkEn + '" alt="BULKUK"><span class="brand-sub"><img src="' + ASSETS.wordmarkKo + '" alt="벌컥"><span>송리단길 매장 운영</span></span></a>' +
        '<div class="side-rule"></div>' +
        '<nav aria-label="주 메뉴">' + navHtml(false) + "</nav>" +
        '<div class="sidefoot"><span class="demo-dot"></span> M1 목업 SSOT' + btn("역할·시나리오", "role", "switch-btn", "switch") + "</div>" +
        "</aside>" +
        '<div class="content">' + offlineBarHtml() + '<header class="top">' +
        '<a href="' + homeHref + '" class="topbrand" aria-label="벌컥 홈"><img class="brand-ko" src="' + ASSETS.wordmarkKo + '" alt="벌컥"><img class="brand-en" src="' + ASSETS.wordmarkEn + '" alt="BULKUK"></a>' +
        '<div class="crumb">' + ic("ops", 16) + " 송리단길 벌컥 <b>/</b> <strong>" + e(routeTitle) + "</strong></div>" +
        '<div class="topright">' +
        '<button type="button" class="iconbtn ' + (config.route.startsWith("/support") ? "active-ico" : "") + '" data-act="nav:/support" aria-label="개발자 문의">' + ic("support", 18) + '<span class="ico-label">문의</span></button>' +
        '<button type="button" class="iconbtn bell" data-act="notifications" aria-label="알림">' + ic("bell", 18) + (ctx.waiting().length && ctx.isLead() ? "<i></i>" : "") + "</button>" +
        '<span class="vline"></span>' +
        '<button type="button" class="person" data-act="role" aria-label="역할 및 시나리오 전환">' + avatar(p) + "<span>" + e(p.name) + " <small>" + BK.roles[p.role] + "</small></span>" + ic("down", 14) + "</button>" +
        '</div></header><main id="main" tabindex="-1"></main></div>' +
        '<nav class="bottom" aria-label="하단 메뉴">' + navHtml(true) + "</nav>";
    }

    const ROLE_SCENARIOS = {
      o: [
        { id: "owner-open", title: "영업 중 운영 홈", desc: "매장 현황 · 필요 물품 · 근무자를 한눈에 확인", route: "/", state: "open", badge: "기본", tone: "green" },
        { id: "owner-before", title: "오픈 전 (매뉴얼 · 전달사항)", desc: "전일 전달사항 확인 및 오픈 필수 매뉴얼 체크", route: "/", state: "before-open", badge: "오픈", tone: "gold" },
        { id: "owner-pay", title: "월말 급여 조정 · 스냅샷 확정", desc: "월급·시급 직원 전원 보너스/공제 조정 후 확정", route: "/admin", qs: "tab=pay&modal=adjust", state: "open", badge: "정산", tone: "gold" },
        { id: "owner-locked", title: "급여 확정 월 근태 잠금", desc: "정산이 끝난 달의 과거 근태 수정 차단 (409)", route: "/operations/close", state: "payroll-locked", badge: "예외", tone: "rose", edge: true },
        { id: "owner-unclosed", title: "어제 마감 미완료 경고", desc: "전날 마감을 안 끝내 새 영업일 오픈이 막힌 상태", route: "/", state: "prev-unclosed", badge: "예외", tone: "rose", edge: true },
        { id: "owner-day0", title: "첫 영업일 (빈 화면)", desc: "매장 개시 초기 데이터 0건 안내 상태", route: "/", state: "day0-empty", badge: "예외", tone: "neutral", edge: true }
      ],
      d: [
        { id: "mgr-open", title: "영업 중 운영 홈 (5탭)", desc: "실시간 출퇴근 · 필요 물품 3초 등록 · 전달사항", route: "/", state: "open", badge: "기본", tone: "green" },
        { id: "mgr-before", title: "오픈 전 (필수 매뉴얼 체크)", desc: "출근 체크 및 오픈 필수 매뉴얼 완료 후 매장 오픈", route: "/", state: "before-open", badge: "오픈", tone: "gold" },
        { id: "mgr-solo", title: "새벽 단독 마감 · 동시 퇴근", desc: "혼자 마감할 때 GPS 검증으로 내 퇴근까지 한 번에 완료", route: "/operations/close", qs: "modal=solo-gps-ok", state: "manager-solo-close", badge: "마감", tone: "gold" },
        { id: "mgr-unres", title: "미해결 근태 보정 · 일일 마감", desc: "퇴근 미체크·미출근자를 보정해야 STEP 2 진행", route: "/operations/close", state: "open", badge: "예외", tone: "rose", edge: true },
        { id: "mgr-unclosed", title: "어제 마감 미완료 경고", desc: "전날 마감이 남아 새 오픈·출근이 차단된 상태", route: "/", state: "prev-unclosed", badge: "예외", tone: "rose", edge: true },
        { id: "mgr-locked", title: "급여 확정 월 근태 잠금", desc: "정산이 끝난 달의 과거 근태 수정 차단 (409)", route: "/operations/close", state: "payroll-locked", badge: "예외", tone: "rose", edge: true }
      ],
      s: [
        { id: "crew-before", title: "오픈 권한 · 오픈 전 홈 (4탭)", desc: "오픈 권한을 받은 크루에게 전달사항·체크리스트 최상단 노출", route: "/", state: "before-open", badge: "오픈", tone: "gold" },
        { id: "crew-open", title: "영업 중 운영 홈 (4탭)", desc: "크루 4탭(홈·매장·근무표·내 급여) 기본 화면", route: "/", state: "open", badge: "기본", tone: "green" },
        { id: "crew-unclosed", title: "어제 미마감으로 출근 차단", desc: "전날 마감이 안 끝나 새 출근 체크가 막힌 상태 (409)", route: "/", qs: "sheet=attendance", state: "prev-unclosed", badge: "예외", tone: "rose", edge: true },
        { id: "crew-auth", title: "신규 입사 · 초대 코드 온보딩", desc: "첫 출근 시 카카오 로그인 + 6자리 코드 계정 연결", route: "/auth", badge: "진입", tone: "neutral" },
        { id: "crew-inactive", title: "퇴사 처리 · 접근 즉시 차단", desc: "퇴사 처리 직후 모든 매장 데이터 열람 차단", route: "/auth/inactive", badge: "차단", tone: "rose", edge: true }
      ]
    };

    let pickedRoleId = st.active;

    function roleSheet(focusRoleId) {
      pickedRoleId = ROLE_SCENARIOS[focusRoleId] ? focusRoleId : (ROLE_SCENARIOS[st.active] ? st.active : "d");
      const activeMember = BK.member(st, pickedRoleId);
      const list = ROLE_SCENARIOS[pickedRoleId] || [];

      const roleTabsHtml = '<div class="role-tabs" role="tablist" aria-label="역할 선택">' +
        ["o", "d", "s"].map(id => {
          const m = BK.member(st, id);
          const roleSub = id === "o" ? "5탭 · 관리" : id === "d" ? "5탭 · 월급제" : "4탭 · 시급제";
          const isSel = pickedRoleId === id;
          return '<button type="button" role="tab" aria-selected="' + isSel + '" class="role-tab ' + (isSel ? "active" : "") + '" data-act="pick-role:' + id + '">' +
            avatar(m) +
            '<strong>' + BK.roles[m.role] + '</strong>' +
            '<small>' + e(m.name) + ' · ' + roleSub + '</small>' +
          '</button>';
        }).join("") + '</div>';

      const scListHtml = '<div class="sc-head"><span>' + BK.roles[activeMember.role] + ' 시나리오 (' + list.length + ')</span><small>클릭 시 해당 화면으로 바로 이동</small></div>' +
        '<div class="sc-list">' + list.map(sc =>
          '<button type="button" class="sc-item ' + (sc.edge ? "is-edge" : "") + '" data-act="run-scenario:' + pickedRoleId + ':' + sc.id + '">' +
            '<span class="sc-item-text"><strong>' + e(sc.title) + '</strong><small>' + e(sc.desc) + '</small></span>' +
            pill(sc.badge, sc.tone) +
          '</button>'
        ).join("") + '</div>';

      const utilHtml = '<div class="sheet-util-row">' +
        btn(st.offline ? "오프라인 해제" : "오프라인 전환", "toggle-offline", "btn " + (st.offline ? "amber" : "secondary") + " small") +
        btn("데이터 초기화", "reset-demo", "btn secondary small") +
        '</div>';

      ctx.show("역할별 시나리오 전환", roleTabsHtml + scListHtml + utilHtml);
    }

    function quickSupplySheet() {
      ctx.show("필요 물품 3초 등록",
        '<p class="hint">긴급(URGENT)으로 등록하면 디스코드 #오픈-마감 채널에 즉시 알림이 전송됩니다. (보통 항목은 알림 없음)</p>' +
        '<form data-form="quick-supply">' +
        inputText("물품명 (필수)", "itemName", 'required maxlength="60" placeholder="예: 키친타월, 생레몬, 예비 탄산"') +
        inputText("수량 · 규격 메모 (선택)", "quantityNote", 'maxlength="80" placeholder="예: 2박스, 대용량"') +
        '<label class="field">긴급 여부</label>' +
        '<div class="chips">' +
        '<label><input type="radio" name="urgency" value="NORMAL" checked><span>보통 (NORMAL)</span></label>' +
        '<label><input type="radio" name="urgency" value="URGENT"><span>긴급 (URGENT · 디스코드 알림)</span></label>' +
        '</div>' +
        '<button class="btn amber wide" type="submit" ' + (st.offline ? "disabled" : "") + '>필요 물품 등록하기</button></form>');
    }

    function noticeSheet() {
      let content = "";
      if (ctx.isLead() && ctx.waiting().length) {
        content += '<button type="button" class="pick" data-act="requests">' + ic("requests") + "<span><strong>대타·근무 변경 결재 " + ctx.waiting().length + "건</strong><small>요청 내용을 확인하고 승인·반려해 주세요.</small></span>" + ic("chevron", 16) + "</button>";
      }
      content += st.events.map(a => '<p class="log">' + e(a.text) + "</p>").join("");
      ctx.show("실시간 운영 알림", content || empty("새 알림이 없습니다."));
    }

    function attendanceSheet(reset = true) {
      if (reset) { geo = null; geoToken++; }
      const shift = ctx.dayRows().find(r => r.emp === ctx.me().id);
      const closed = ctx.record()?.closed != null;
      const done = shift?.cout != null;
      const active = shift?.cin != null;
      const pendingPrev = BK.activeRecord(st);
      const prevUnclosedBlock = !active && pendingPrev && pendingPrev.day !== st.day;
      const ok = !st.offline && !prevUnclosedBlock && geo?.ok && geo.until > Date.now();
      const boxTone = geo && !geo.ok ? (geo.warn ? "warn" : (geo.bad ? "bad" : "")) : "";

      let blockerHtml = "";
      if (st.offline) {
        blockerHtml = '<div class="inline-err">' + ic("alert", 18) + '<div><strong>네트워크 오프라인 · 출퇴근 불가</strong><br>서버 시각 및 GPS 검증을 위해 온라인 연결 후 다시 시도해 주세요.</div></div>';
      } else if (prevUnclosedBlock) {
        blockerHtml = '<div class="inline-err">' + ic("alert", 18) + '<div><strong>전일 마감이 18시간 이상 완료되지 않았습니다 (409 PREV_OPERATION_UNCLOSED)</strong><br>어제 영업일에 오귀속되는 것을 막기 위해 신규 출근 체크가 차단되었습니다.' +
          (ctx.isLead() ? '<div style="margin-top:8px">' + btn("관리자 마감 바로가기", "nav:/operations/close", "btn secondary small") + '</div>' : '<br>매니저 또는 사장님께 전일 마감을 요청해 주세요.') +
          '</div></div>';
      }

      ctx.show("GPS 출퇴근 체크",
        '<div class="attperson">' + avatar(ctx.me()) + "<div><strong>" + e(ctx.me().name) + "</strong><small>" + dateLabel(st.day) + " · " + (shift ? BK.longTime(shift.start) + " – " + BK.longTime(shift.end) : "예정 근무 일정 없음") + "</small></div></div>" +
        blockerHtml +
        '<div class="locbox ' + boxTone + '">' + ic("gps", 22) + "<div><strong>" + (geo ? e(geo.title) : "매장 GPS 반경 확인") + "</strong><p>" + (geo ? e(geo.message) : "송리단길 벌컥 반경 " + st.config.radius + "m 이내에서 서버 시각으로 기록됩니다.") + "</p></div></div>" +
        (done ? '<p class="hint">출근 ' + BK.longTime(shift.cin) + " · 퇴근 " + BK.longTime(shift.cout) + "</p>" : "") +
        (closed || done
          ? '<p class="hint">' + (closed ? "이 영업일의 마감이 완료됐어요." : "오늘의 출퇴근 체크가 모두 완료됐어요.") + "</p>"
          : btn(geo ? "위치 다시 측정하기" : "현재 위치 측정", "measure", "btn secondary wide", "gps", st.offline || prevUnclosedBlock) +
            btn(active ? "퇴근 체크하기" : "출근 체크하기", "punch", "btn amber wide", "check", !ok) +
            '<div class="scenario-grid">' +
            btn("데모: 반경 이내 (14m)", "demo-gps-ok", "btn secondary small") +
            btn("데모: 반경 초과 (78m)", "demo-gps-fail", "btn danger small") +
            btn("데모: 정확도 불량 (±65m)", "demo-gps-accuracy", "btn secondary small") +
            btn("데모: 위치 권한 거부", "demo-gps-denied", "btn danger small") +
            "</div>"));
    }

    function render() {
      document.title = "벌컥 · " + (config.title || TITLES[config.route] || "운영 홈");
      root.innerHTML = shellHtml();
      const me = ctx.me();
      if (config.requireRoles && me && !config.requireRoles.includes(me.role)) {
        const isOwnerPayroll = config.route === "/payroll" && me.role === "OWNER";
        const msg = isOwnerPayroll
          ? "사장님(OWNER) 계정의 급여 정산은 [매장 관리 → 월말 급여 확정] 탭에서 직원 전원 내역으로 관리합니다."
          : "현재 역할(" + BK.roles[me.role] + ")은 이 화면(" + (config.title || config.route) + ")에 접근할 수 없습니다. (RBAC 라우트 가드)";
        const cta = isOwnerPayroll
          ? btn("매장 관리 · 월말 급여 정산으로 이동", "nav:/admin", "btn amber", "admin")
          : btn("운영 홈으로 돌아가기", "nav:/", "btn amber", "home");
        root.querySelector("main").innerHTML =
          heading("접근 권한 안내", BK.roles[me.role] + " 권한 제한 · RBAC 가드") +
          '<div class="formwrap">' +
          panel("접근 권한이 없습니다",
            '<div class="warning danger-box">' + ic("lock", 20) + '<div><strong>' + (isOwnerPayroll ? "사장님 급여 관리 화면 안내" : "허용되지 않은 역할 접근 차단") + '</strong><p>' + e(msg) + '</p></div></div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">' + cta + btn("역할·시나리오 전환", "role", "btn secondary", "switch") + '</div>',
            pill("403 · RBAC", "rose")) +
          '</div>';
        return;
      }
      root.querySelector("main").innerHTML = config.renderMain(ctx);
    }

    document.addEventListener("click", ev => {
      const t = ev.target.closest("[data-act]");
      if (!t || t.disabled) return;
      const parts = t.dataset.act.split(":");
      const act = parts[0], id = parts[1], extra = parts.slice(2).join(":");

      if (act === "nav") return ctx.go(parts.slice(1).join(":"));
      if (act === "role") return roleSheet();
      if (act === "pick-role") {
        const p = BK.member(st, id);
        if (!p) return;
        st.active = id;
        geo = null;
        if (isolated) q.role = p.role.toLowerCase();
        else ctx.persist();
        if (!config.requireRoles || config.requireRoles.includes(p.role)) {
          render();
        }
        return roleSheet(id);
      }
      if (act === "run-scenario") {
        const list = ROLE_SCENARIOS[id] || [];
        const sc = list.find(x => x.id === extra);
        const p = BK.member(st, id);
        if (!sc || !p) return;
        const fresh = BK.seed();
        fresh.active = id;
        fresh.offline = st.offline;
        if (sc.state) BK.applyOpState(fresh, sc.state);
        Object.keys(st).forEach(k => delete st[k]);
        Object.assign(st, fresh);
        if (isolated) q.role = p.role.toLowerCase();
        else ctx.persist();
        const sp = new URLSearchParams(sc.qs || "");
        sp.set("role", p.role.toLowerCase());
        if (sc.state) sp.set("state", sc.state);
        return ctx.go(sc.route, sp.toString());
      }
      if (act === "quick-supply") return quickSupplySheet();
      if (act === "lightbox") return openLightbox(ctx, resolveImg(id), extra || "");
      if (act === "switch") {
        st.active = id;
        const p = BK.member(st, id);
        if (isolated) {
          q.role = p.role.toLowerCase();
          geo = null;
          ctx.closeSheet();
          if (config.requireRoles && !config.requireRoles.includes(p.role)) {
            return ctx.go("/");
          }
          return render();
        }
        ctx.persist();
        return ctx.go("/");
      }
      if (act === "scenario") {
        const fresh = BK.seed();
        fresh.active = st.active;
        fresh.offline = st.offline;
        BK.applyOpState(fresh, id);
        Object.keys(st).forEach(k => delete st[k]);
        Object.assign(st, fresh);
        ctx.persist("시나리오를 전환했어요 (" + id + ").");
        return ctx.repaint();
      }
      if (act === "toggle-offline") {
        st.offline = !st.offline;
        ctx.persist(st.offline ? "오프라인 모드를 켰습니다 (저장/출퇴근 차단)." : "온라인 상태로 복구했습니다.");
        return ctx.repaint();
      }
      if (act === "reset-demo") {
        const fresh = BK.seed();
        Object.keys(st).forEach(k => delete st[k]);
        Object.assign(st, fresh);
        ctx.persist("데모 데이터를 초기화했어요.");
        return ctx.repaint();
      }
      if (act === "dismiss") return ctx.closeSheet();
      if (act === "notifications") return noticeSheet();
      if (act === "attendance") return attendanceSheet(true);
      if (act === "attendance-list") return ctx.show("오늘의 출근 현황", staffList(st, ctx.dayRows()));
      if (act === "issues") {
        return ctx.show("확인이 필요한 근태",
          staffList(st, ctx.dayRows().filter(r => r.flag || (!r.absent && r.cin == null))) +
          (ctx.isLead() && BK.activeRecord(st) ? btn("일일 마감에서 확인·보정하기", "nav:/operations/close", "btn amber wide", "edit") : ""));
      }
      if (act === "requests") return ctx.go("/shifts", "tab=requests");
      if (act === "schedule-today") return ctx.go("/shifts", "tab=schedule");
      if (act === "measure") {
        const token = ++geoToken;
        if (!navigator.geolocation) {
          geo = { ok: false, bad: true, title: "GPS 사용 불가", message: "하단 데모 위치 버튼으로 체험해 보세요." };
          return attendanceSheet(false);
        }
        geo = { ok: false, title: "고정밀 GPS 측정 중…", message: "enableHighAccuracy 모드로 매장 거리를 계산하고 있어요." };
        attendanceSheet(false);
        navigator.geolocation.getCurrentPosition(pos => {
          if (token !== geoToken) return;
          if (pos.coords.accuracy > 50) {
            geo = { ok: false, warn: true, until: 0, title: "GPS 정확도 불량 (±" + Math.round(pos.coords.accuracy) + "m)", message: "창가·입구 쪽으로 이동해 [위치 다시 측정하기]를 눌러 주세요." };
            return attendanceSheet(false);
          }
          const d = BK.geoDistance(pos.coords.latitude, pos.coords.longitude, st.config.lat, st.config.lon);
          const ok = d <= st.config.radius;
          geo = {
            ok, bad: !ok, until: Date.now() + 60000,
            title: ok ? "매장 반경 이내 (" + Math.round(d) + "m)" : "허용 반경 초과 (" + Math.round(d) + "m)",
            message: "현재 위치 " + Math.round(d) + "m · 허용 반경 " + st.config.radius + "m"
          };
          attendanceSheet(false);
        }, () => {
          geo = { ok: false, bad: true, title: "브라우저 위치 권한 거부", message: "기기/브라우저 설정에서 위치 권한을 허용한 뒤 다시 시도해 주세요." };
          attendanceSheet(false);
        }, { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 });
        return;
      }
      if (act === "demo-gps-ok") {
        geo = { ok: true, demo: true, until: Date.now() + 60000, title: "매장 반경 이내 · 14m", message: "현재 위치 14m (정확도 ±9m) · 허용 반경 " + st.config.radius + "m · 서버 검증 통과" };
        return attendanceSheet(false);
      }
      if (act === "demo-gps-fail") {
        geo = { ok: false, bad: true, until: 0, title: "허용 반경 초과 · 78m (OUT_OF_RADIUS)", message: "현재 위치 78m · 허용 반경 " + st.config.radius + "m · 매장 안에서 다시 측정해 주세요." };
        return attendanceSheet(false);
      }
      if (act === "demo-gps-accuracy") {
        geo = { ok: false, warn: true, until: 0, title: "GPS 정확도 불량 · ±65m", message: "실내 전파 오차가 큽니다(50m 초과). 입구·창가 쪽에서 [위치 다시 측정하기]를 눌러 주세요." };
        return attendanceSheet(false);
      }
      if (act === "demo-gps-denied") {
        geo = { ok: false, bad: true, until: 0, title: "브라우저 위치 권한 거부", message: "설정 → 사이트 권한 → 위치 접근을 '허용'으로 변경한 뒤 다시 측정해 주세요." };
        return attendanceSheet(false);
      }
      if (act === "punch") {
        if (!geo?.ok || st.offline) return;
        let r = ctx.dayRows().find(x => x.emp === ctx.me().id);
        const nowM = BK.clock();
        if (!r) {
          r = { id: BK.uid(), day: st.day, emp: ctx.me().id, start: nowM, end: nowM + 300, open: false, cin: null, cout: null, absent: false, flag: false, fixes: [] };
          st.shifts.push(r);
        }
        if (r.cin == null) {
          r.cin = geo.demo ? r.start : nowM;
          st.events.unshift({ text: ctx.me().name + " · 출근 체크 완료 (14m, #출퇴근-근무표)", at: st.day });
          ctx.persist("출근 체크를 완료했어요.");
        } else {
          r.cout = geo.demo ? Math.max(r.cin + 60, r.end) : Math.max(r.cin + 1, nowM);
          r.flag = false;
          st.events.unshift({ text: ctx.me().name + " · 퇴근 체크 완료 (#출퇴근-근무표)", at: st.day });
          ctx.persist("퇴근 체크를 완료했어요.");
        }
        return ctx.repaint();
      }
      if (config.onAction) config.onAction(act, id, extra, ctx, t);
    });

    document.addEventListener("change", ev => {
      if (config.onChange) config.onChange(ev.target, ctx);
    });

    document.addEventListener("input", ev => {
      if (ev.target.matches?.(".dual-range input[type=range]")) moveRangeThumb(ev.target, Number(ev.target.value));
      if (config.onInput) config.onInput(ev.target, ctx);
    });

    // 슬라이더 입력의 step 이 1분이라 방향키는 직접 30분(PageUp/PageDown 은 1시간)씩 옮긴다.
    document.addEventListener("keydown", ev => {
      if (!ev.target.matches?.(".dual-range input[type=range]")) return;
      const delta = RANGE_KEYS[ev.key];
      if (delta === undefined) return;
      ev.preventDefault();
      moveRangeThumb(ev.target, Number(ev.target.value) + delta);
    });

    document.addEventListener("submit", ev => {
      const form = ev.target;
      if (!form.matches("[data-form]")) return;
      ev.preventDefault();
      const fd = new FormData(form);
      if (form.dataset.form === "quick-supply") {
        const name = String(fd.get("itemName") || "").trim();
        if (!name) return;
        const urgency = fd.get("urgency") || "NORMAL";
        st.supplies.unshift({
          id: BK.uid(),
          itemName: name,
          quantityNote: String(fd.get("quantityNote") || "").trim(),
          urgency,
          status: "NEEDED",
          requestedBy: ctx.me().id,
          createdAt: st.day + " 방금 전",
          purchasedBy: null,
          purchasedAt: null
        });
        if (urgency === "URGENT") {
          st.events.unshift({ text: ctx.me().name + " · 긴급 필요 물품 등록: " + name + " (#오픈-마감)", at: st.day });
        }
        ctx.persist(urgency === "URGENT" ? "긴급 필요 물품 등록! #오픈-마감 채널에 알림을 보냈어요." : "필요 물품을 등록했어요.");
        return ctx.repaint();
      }
      if (config.onSubmit) config.onSubmit(form.dataset.form, fd, form, ctx);
    });

    dialog.addEventListener("click", ev => {
      if (ev.target === dialog) ctx.closeSheet();
    });
    dialog.addEventListener("close", () => {
      if (navigating) return;
      const me = ctx.me();
      if (config.requireRoles && me && !config.requireRoles.includes(me.role)) {
        ctx.go("/", isolated ? "role=" + me.role.toLowerCase() : "");
      }
    });

    render();

    if (q.sheet === "attendance") attendanceSheet(true);
    else if (q.sheet === "quick-supply") quickSupplySheet();
    else if (q.sheet === "role") roleSheet();
    else if (q.sheet === "gps-ok") {
      geo = { ok: true, demo: true, until: Date.now() + 60000, title: "매장 반경 이내 · 14m", message: "현재 위치 14m (정확도 ±9m) · 허용 반경 " + st.config.radius + "m · 서버 검증 통과" };
      attendanceSheet(false);
    } else if (q.sheet === "gps-fail") {
      geo = { ok: false, bad: true, until: 0, title: "허용 반경 초과 · 78m (OUT_OF_RADIUS)", message: "현재 위치 78m · 허용 반경 " + st.config.radius + "m · 매장 안에서 다시 측정해 주세요." };
      attendanceSheet(false);
    } else if (q.sheet === "gps-accuracy") {
      geo = { ok: false, warn: true, until: 0, title: "GPS 정확도 불량 · ±65m", message: "실내 전파 오차가 큽니다(50m 초과). 입구·창가 쪽에서 [위치 다시 측정하기]를 눌러 주세요." };
      attendanceSheet(false);
    } else if (q.sheet === "gps-denied") {
      geo = { ok: false, bad: true, until: 0, title: "브라우저 위치 권한 거부", message: "설정 → 사이트 권한 → 위치 접근을 '허용'으로 변경한 뒤 다시 측정해 주세요." };
      attendanceSheet(false);
    }
    const meNow = ctx.me();
    const roleAllowed = !config.requireRoles || (meNow && config.requireRoles.includes(meNow.role));
    if (roleAllowed && config.onReady) config.onReady(ctx);

    return ctx;
  }

  return {
    ASSETS, resolveImg, PAGE_MAP, TITLES, ic, pill, avatar, btn, inputText, timeRange, rangeText, heading, panel,
    empty, tabsBar, empName, dateLabel, attStatus, staffList, noteCard, hero,
    metric, manualChecklistHtml, openBlock, monthSelect, buildHref, storeHubTabs,
    supplyQuickCard, openLightbox, mount
  };
})();
