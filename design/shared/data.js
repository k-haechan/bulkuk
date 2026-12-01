"use strict";

/* ==========================================================================
   벌컥 (Bulkuk) M1 — Shared Domain Model, Seed Data & Query State Helper
   Works seamlessly over both file:// and http:// (no fetch/CORS required).
   ========================================================================== */

window.BK = (() => {
  const KEY = "bulkuk.m1.v2.design";

  const roles = { OWNER: "사장", MANAGER: "매니저", CREW: "크루" };
  const roleDefaultUser = { manager: "d", crew: "s", owner: "o" };

  const inquiryCats = {
    BUG: { label: "버그·오류", tone: "rose", desc: "화면 깨짐, 버튼 미작동, GPS 오류 등" },
    FEATURE: { label: "기능 제안", tone: "gold", desc: "현장에서 있으면 좋은 기능·개선 의견" },
    HOWTO: { label: "사용법 문의", tone: "blue", desc: "출퇴근·마감·급여 기능 사용 질문" },
    URGENT: { label: "긴급 장애", tone: "violet", desc: "매장 오픈·마감 불가 등 즉시 대응 필요 (개발자 멘션)" }
  };

  const inquiryStatuses = {
    OPEN: { label: "접수됨", tone: "gold" },
    IN_PROGRESS: { label: "확인 중", tone: "blue" },
    RESOLVED: { label: "해결됨", tone: "green" }
  };

  const e = s => String(s ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));

  const today = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  const offset = (day, n) => new Date(Date.parse(day + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);
  const fmt = (day, opts = {}) => new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", ...opts }).format(new Date(day + "T12:00:00+09:00"));
  const week = day => offset(day, -((new Date(day + "T12:00Z").getUTCDay() + 6) % 7));
  const won = num => new Intl.NumberFormat("ko-KR").format(Math.round(num)) + "원";
  const time = m => m == null ? "—" : String(Math.floor(m / 60) % 24).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
  const longTime = m => (m >= 1440 ? "익일 " : "") + time(m);
  const mins = str => str.split(":").reduce((a, v) => a * 60 + Number(v), 0);
  const member = (s, id) => s.people.find(p => p.id === id);
  const shifts = (s, day) => s.shifts.filter(r => r.day === day).sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  const allowedOpen = (s, p) => p.role !== "CREW" || shifts(s, s.day).some(r => r.emp === p.id && r.open && !r.absent);
  const duration = r => (!r.absent && r.cin != null && r.cout != null) ? Math.max(0, r.cout - r.cin) : 0;
  const hrs = m => Math.floor(m / 60) + "시간" + (m % 60 ? " " + m % 60 + "분" : "");
  const clock = () => {
    const k = new Date(Date.now() + 9 * 3600000);
    const m = k.getUTCHours() * 60 + k.getUTCMinutes();
    return m < 5 * 60 ? m + 1440 : m;
  };
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : "id-" + Math.random().toString(36).slice(2));
  const isUnresolved = r => !r.absent && (r.cin == null || r.cout == null);

  function seed() {
    const day = today();
    const prev = offset(day, -1);
    const people = [
      { id: "d", name: "김도윤", role: "MANAGER", rate: 14000, tone: "ochre", active: true, payRules: { breakPolicy: "STATUTORY", nightAllowance: false, weeklyHolidayPay: true, roundingUnit: 10 }, phone: "010-****-1234", bankAccount: "카카오뱅크 3333-**-******" },
      { id: "s", name: "이서윤", role: "CREW", rate: 12000, tone: "sage", active: true, payRules: { breakPolicy: "STATUTORY", nightAllowance: false, weeklyHolidayPay: true, roundingUnit: 10 }, phone: "010-****-2345", bankAccount: "토스뱅크 1000-**-******" },
      { id: "j", name: "박지후", role: "CREW", rate: 12500, tone: "slate", active: true, payRules: { breakPolicy: "STATUTORY", nightAllowance: true, weeklyHolidayPay: true, roundingUnit: 10 }, phone: "010-****-3456", bankAccount: "국민은행 123-**-******" },
      { id: "h", name: "정하늘", role: "CREW", rate: 12000, tone: "plum", active: true, payRules: { breakPolicy: "NONE", nightAllowance: false, weeklyHolidayPay: false, roundingUnit: 10 }, phone: "010-****-4567", bankAccount: "신한은행 110-**-******" },
      { id: "o", name: "한유진", role: "OWNER", rate: 0, tone: "ochre", active: true, payRules: { breakPolicy: "NONE", nightAllowance: false, weeklyHolidayPay: false, roundingUnit: 10 }, phone: "", bankAccount: "" },
      { id: "y", name: "최유나", role: "CREW", rate: 12000, tone: "slate", active: true, payRules: { breakPolicy: "STATUTORY", nightAllowance: false, weeklyHolidayPay: true, roundingUnit: 10 }, phone: "010-****-5678", bankAccount: "우리은행 1002-**-******" }
    ].map(p => ({
      ...p,
      extra: formatPayRules(p.payRules),
      linked: true
    }));

    const schedule = [];
    for (let n = -16; n <= 14; n++) {
      const dy = offset(day, n);
      for (const [i, emp] of ["d", "s", "j", "h"].entries()) {
        const start = [960, 990, 1020, 1140][i];
        const end = [1510, 1290, 1410, 1500][i];
        // 당일: d(출퇴근 완료), s(출근 완료·퇴근 미체크), j(출퇴근 완료), h(미출근 예정자)
        const cin = n < 0 ? start : (n === 0 && i < 3 ? start : null);
        const cout = n < 0 ? end : (n === 0 && (i === 0 || i === 2) ? end : null);
        schedule.push({
          id: dy + emp,
          day: dy,
          emp,
          start,
          end,
          open: i === 0 || i === 1,
          cin,
          cout,
          absent: false,
          absentReason: "",
          flag: n === 0 && i === 1,
          fixes: []
        });
      }
    }

    const records = {};
    for (let n = -16; n < 0; n++) {
      const dy = offset(day, n);
      records[dy] = {
        day: dy,
        openBy: "d",
        opened: 985,
        closed: 1515,
        note: n === -1
          ? "삿포로 예비 케그 1통을 냉장고 안쪽에 넣어뒀어요.\n오픈 전에 탭 냉각 상태와 탄산압(CO2)을 꼭 확인해 주세요."
          : "특이사항 없음",
        closeBy: "d",
        ack: true
      };
    }
    records[day] = { day, openBy: "d", opened: 990, closed: null, ack: true };

    const s = {
      version: 2,
      active: "d",
      day,
      people,
      shifts: schedule,
      records,
      requests: [
        {
          id: "a", emp: "j", day: offset(day, 1), shift: offset(day, 1) + "j",
          kind: "time", start: 1080, end: 1440,
          note: "수업 종료 후 18시 출근으로 변경 부탁드려요.", status: "pending"
        },
        {
          id: "b", emp: "h", day: offset(day, 2), shift: offset(day, 2) + "h",
          kind: "swap", target: "y",
          note: "가족 행사로 최유나 크루와 대타 협의 완료했습니다.", status: "pending"
        }
      ],
      inquiries: [
        {
          id: "inq-1", reporter: "s", category: "BUG",
          title: "매장 안쪽 창고 근처에서 GPS 거리가 45m로 튀어요",
          description: "출근할 때 입구 쪽에서는 12m로 정상 측정되는데 안쪽 냉장고 앞에서 누르면 반경 초과가 뜹니다.",
          status: "IN_PROGRESS",
          resolutionNote: "입구·카운터 기준 좌표로 재보정하고 허용 반경을 45m로 테스트 중입니다.",
          hasShot: true,
          deviceContext: { route: "/", os: "iOS 18 · Safari", pwa: true, version: "M1.0.0" },
          createdAt: prev + " 18:12"
        },
        {
          id: "inq-2", reporter: "d", category: "FEATURE",
          title: "마감 전달사항에 탄산(CO2) 체크 빠른 문구도 있으면 좋겠어요",
          description: "자주 쓰는 마감 메모를 버튼 한 번으로 넣으면 새벽 마감이 더 빨라질 것 같습니다.",
          status: "RESOLVED",
          resolutionNote: "M1.5 현장 피드백 백로그에 반영해 두었습니다!",
          hasShot: false,
          deviceContext: { route: "/operations/close", os: "Android 15 · Chrome", pwa: true, version: "M1.0.0" },
          createdAt: offset(day, -3) + " 01:34"
        }
      ],
      invites: { "246810": { emp: "s", demo: true } },
      snapshots: {},
      config: { lat: 37.5088385, lon: 127.106382, radius: 40 },
      events: [
        { text: "김도윤 매니저 · 16:30 매장 오픈 (#오픈-마감 전송됨)", at: day },
        { text: "박지후 크루 · 근무 시간 변경 요청 (#출퇴근-근무표 전송됨)", at: day }
      ]
    };

    const lastMonth = offset(day.slice(0, 7) + "-01", -1).slice(0, 7);
    const prevMonth = offset(lastMonth + "-01", -1).slice(0, 7);
    const ex = payRows(s, prevMonth);
    if (ex.every(x => !x.minutes)) {
      for (const r of ex) {
        r.minutes = 48 * 60;
        r.total = 48 * r.rate;
      }
    }
    s.snapshots[prevMonth] = { rows: ex, at: prev };
    return s;
  }

  function formatPayRules(pr) {
    if (!pr) return "기본 시급 적용";
    const parts = [];
    parts.push(pr.breakPolicy === "STATUTORY" ? "법정 휴게(4h/30분·8h/60분)" : "휴게 공제 없음");
    if (pr.weeklyHolidayPay) parts.push("주휴수당");
    if (pr.nightAllowance) parts.push("야간수당 0.5배");
    parts.push((pr.roundingUnit || 10) + "원 절사");
    return parts.join(" · ");
  }

  function params() {
    const sp = new URLSearchParams(location.search);
    return {
      role: (sp.get("role") || "").toLowerCase(),
      state: (sp.get("state") || "").toLowerCase(),
      tab: (sp.get("tab") || "").toLowerCase(),
      id: sp.get("id") || "",
      sheet: (sp.get("sheet") || "").toLowerCase(),
      modal: (sp.get("modal") || "").toLowerCase(),
      offline: sp.get("offline") === "1",
      embed: sp.get("embed") === "1"
    };
  }

  function applyOpState(st, opState) {
    if (!opState) return;
    st.scenario = opState;
    if (opState === "before-open") {
      delete st.records[st.day];
    } else if (opState === "open") {
      st.records[st.day] = { day: st.day, openBy: "d", opened: 990, closed: null, ack: true };
    } else if (opState === "closed") {
      st.records[st.day] = {
        day: st.day,
        openBy: "d",
        opened: 990,
        closed: 1515,
        closeBy: "d",
        note: "주말 대비 생맥주 잔 3트레이 사전 세척 완료했습니다.\n내일 오픈 시 코스터 잔량만 한 번 더 체크해 주세요.",
        ack: true
      };
    } else if (opState === "prev-unclosed") {
      // 전일 영업일이 18시간 이상 미마감(OPENED) 상태로 남아 오픈·출근 체크 모두 차단되는 엣지 케이스
      const prev = offset(st.day, -1);
      delete st.records[st.day];
      st.shifts.filter(r => r.day === st.day).forEach(r => { r.cin = null; r.cout = null; r.flag = false; });
      st.records[prev] = {
        day: prev,
        openBy: "d",
        opened: 990,
        closed: null,
        overdueHours: 20,
        ack: true
      };
    } else if (opState === "day0-empty") {
      // Day-0 첫 영업일: 전일 전달사항·당일 근무 일정·결재 요청·문의가 모두 0건인 Empty 상태
      st.records = {};
      st.shifts = st.shifts.filter(r => r.day !== st.day);
      st.requests = [];
      st.inquiries = [];
      st.events = [];
    }
  }

  function loadRaw() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (s?.version === 2 && s.people && s.records) return s;
    } catch {}
    return seed();
  }

  function initState(opts = {}) {
    const q = params();
    const isolated = q.embed || Boolean(q.role || q.state || q.offline || q.sheet || q.modal);
    const st = isolated ? seed() : loadRaw();
    st.offline = Boolean(q.offline || st.offline);

    if (q.role && roleDefaultUser[q.role]) {
      st.active = roleDefaultUser[q.role];
    } else if (opts.requireRoles && !opts.requireRoles.includes(member(st, st.active)?.role)) {
      if (opts.defaultRole && roleDefaultUser[opts.defaultRole]) {
        st.active = roleDefaultUser[opts.defaultRole];
      }
    } else if (!member(st, st.active)) {
      st.active = roleDefaultUser[opts.defaultRole || "manager"] || "d";
    }

    if (q.state) {
      applyOpState(st, q.state);
    } else if (opts.ensureOpenRecord && !activeRecord(st)) {
      applyOpState(st, "open");
    }

    return { st, q, isolated };
  }

  function save(s, isolated = false) {
    if (isolated) return;
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {}
  }

  function lastClosed(s) {
    return Object.values(s.records)
      .filter(r => r.closed != null && r.day < s.day)
      .sort((a, b) => b.day.localeCompare(a.day))[0];
  }

  function activeRecord(s) {
    return Object.values(s.records).find(r => r.closed == null);
  }

  function payRows(s, month) {
    return s.people.filter(p => p.role !== "OWNER").map(p => {
      const rows = s.shifts.filter(r => r.emp === p.id && r.day.startsWith(month) && !r.absent);
      const minutes = rows.reduce((a, r) => a + duration(r), 0);
      return {
        id: p.id,
        name: p.name,
        rate: p.rate,
        minutes,
        total: Math.round(minutes * p.rate / 60),
        fixes: rows.reduce((a, r) => a + r.fixes.length, 0),
        extra: p.extra
      };
    });
  }

  function payrollRows(s, month) {
    const locked = s.snapshots[month];
    if (locked) return locked.rows;
    return payRows(s, month).map(r => {
      const est = s.shifts
        .filter(x => x.emp === r.id && x.day.startsWith(month) && !x.absent && x.cout == null && x.day >= s.day)
        .reduce((a, x) => a + x.end - x.start, 0);
      return { ...r, estimated: r.total + Math.round(est * r.rate / 60) };
    });
  }

  function relevantMonths(s) {
    return [...new Set([
      s.day.slice(0, 7),
      ...s.shifts.filter(r => r.day <= s.day).map(r => r.day.slice(0, 7)),
      ...Object.keys(s.snapshots)
    ])].sort().reverse();
  }

  function geoDistance(a, b, c, d) {
    const rad = x => x * Math.PI / 180;
    const h = Math.sin(rad(c - a) / 2) ** 2 + Math.cos(rad(a)) * Math.cos(rad(c)) * Math.sin(rad(d - b) / 2) ** 2;
    return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  return {
    KEY, roles, roleDefaultUser, inquiryCats, inquiryStatuses, e,
    today, offset, fmt, week, won, time, longTime, mins, member, shifts,
    allowedOpen, duration, hrs, clock, uid, isUnresolved, seed, formatPayRules,
    params, applyOpState, initState, save, lastClosed, activeRecord, payRows,
    payrollRows, relevantMonths, geoDistance
  };
})();
