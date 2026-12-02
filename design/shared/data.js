"use strict";

/* ==========================================================================
   벌컥 (Bulkuk) M1 — Shared Domain Model, Seed Data & Query State Helper
   Synced with origin/main (6d9a798):
   - M1-F8 Recipes (DRINK 4 pouring styles + sake / FOOD)
   - M1-F9 Open & Close Manuals + Checklist Snapshots
   - M1-F10 Store Supply Requests (NEEDED / PURCHASED + URGENT)
   - Monthly Salary (MONTHLY) + Adjustment Amount/Note + 409 PAYROLL_LOCKED
   - Manager Solo Close Simultaneous Clock-Out
   ========================================================================== */

window.BK = (() => {
  const KEY = "bulkuk.m1.v3.design";

  const roles = { OWNER: "사장", MANAGER: "매니저", CREW: "크루" };
  const payTypes = { HOURLY: "시급제", MONTHLY: "월급제" };
  const roleDefaultUser = { manager: "d", crew: "s", owner: "o" };

  const recipeCats = {
    DRINK: { label: "주류", tone: "gold" },
    FOOD: { label: "음식", tone: "neutral" }
  };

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
  const signedWon = num => (num > 0 ? "+" : "") + won(num);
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

  function formatPayRules(pr, payType = "HOURLY") {
    if (payType === "MONTHLY") return "고정 월급제 · 출퇴근 기록 연동";
    if (!pr) return "기본 시급 적용";
    const parts = [];
    parts.push(pr.breakPolicy === "STATUTORY" ? "법정 휴게(4h/30분·8h/60분)" : "휴게 공제 없음");
    if (pr.weeklyHolidayPay) parts.push("주휴수당");
    if (pr.nightAllowance) parts.push("야간수당 0.5배");
    parts.push((pr.roundingUnit || 10) + "원 절사");
    return parts.join(" · ");
  }

  function seed() {
    const day = today();
    const prev = offset(day, -1);

    const people = [
      { id: "d", name: "김도윤", role: "MANAGER", payType: "MONTHLY", rate: 0, monthlySalary: 2800000, tone: "ochre", active: true, payRules: { breakPolicy: "NONE", nightAllowance: false, weeklyHolidayPay: false, roundingUnit: 10 }, phone: "010-****-1234", bankAccount: "카카오뱅크 3333-**-******" },
      { id: "s", name: "이서윤", role: "CREW", payType: "HOURLY", rate: 12000, monthlySalary: 0, tone: "sage", active: true, payRules: { breakPolicy: "STATUTORY", nightAllowance: false, weeklyHolidayPay: true, roundingUnit: 10 }, phone: "010-****-2345", bankAccount: "토스뱅크 1000-**-******" },
      { id: "j", name: "박지후", role: "CREW", payType: "HOURLY", rate: 12500, monthlySalary: 0, tone: "slate", active: true, payRules: { breakPolicy: "STATUTORY", nightAllowance: true, weeklyHolidayPay: true, roundingUnit: 10 }, phone: "010-****-3456", bankAccount: "국민은행 123-**-******" },
      { id: "h", name: "정하늘", role: "CREW", payType: "HOURLY", rate: 12000, monthlySalary: 0, tone: "plum", active: true, payRules: { breakPolicy: "NONE", nightAllowance: false, weeklyHolidayPay: false, roundingUnit: 10 }, phone: "010-****-4567", bankAccount: "신한은행 110-**-******" },
      { id: "o", name: "한유진", role: "OWNER", payType: "MONTHLY", rate: 0, monthlySalary: 0, tone: "ochre", active: true, payRules: { breakPolicy: "NONE", nightAllowance: false, weeklyHolidayPay: false, roundingUnit: 10 }, phone: "", bankAccount: "" },
      { id: "y", name: "최유나", role: "CREW", payType: "HOURLY", rate: 12000, monthlySalary: 0, tone: "slate", active: true, payRules: { breakPolicy: "STATUTORY", nightAllowance: false, weeklyHolidayPay: true, roundingUnit: 10 }, phone: "010-****-5678", bankAccount: "우리은행 1002-**-******" }
    ].map(p => ({
      ...p,
      extra: formatPayRules(p.payRules, p.payType),
      linked: true
    }));

    const schedule = [];
    for (let n = -16; n <= 14; n++) {
      const dy = offset(day, n);
      for (const [i, emp] of ["d", "s", "j", "h"].entries()) {
        const start = [960, 990, 1020, 1140][i];
        const end = [1510, 1290, 1410, 1500][i];
        // 당일: d(매니저 출퇴근 완료), s(크루 퇴근 미체크), j(크루 출퇴근 완료), h(크루 미출근 예정자)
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

    const manuals = [
      { id: "man-o1", phase: "OPEN", order: 1, required: true, title: "탄산(CO2) 메인 밸브 오픈 및 압력(2.4~2.6 bar) 확인", desc: "케그실 메인 밸브를 반시계 방향으로 완전히 열고 게이지 적정 압력을 확인하세요. 잔량이 붉은 구간이면 예비 탱크로 교체합니다.", image: "pour" },
      { id: "man-o2", phase: "OPEN", order: 2, required: true, title: "생맥주 냉각기 온도(2~3°C) 및 첫 잔 시음 체크", desc: "디스펜서 디지털 온도계가 2~3°C인지 확인하고, 각 탭에서 첫 소량을 버린 뒤 거품 밀도를 점검합니다.", image: "" },
      { id: "man-o3", phase: "OPEN", order: 3, required: false, title: "타치노미 스탠딩 테이블·코스터·앞접시 세팅", desc: "외부 테라스 및 홀 스탠딩 테이블을 알코올로 닦고 코스터와 메뉴판을 정리합니다.", image: "storefront" },
      { id: "man-o4", phase: "OPEN", order: 4, required: false, title: "포스(POS) 개점 및 매장 조명·BGM 켜기", desc: "간판 조명과 실내 간접등을 켜고 벌컥 플레이리스트 볼륨을 40%로 맞춥니다.", image: "" },
      { id: "man-c1", phase: "CLOSE", order: 1, required: true, title: "탄산(CO2) 메인 밸브 완전 잠금", desc: "가스 누출 사고 방지를 위해 케그실 CO2 메인 밸브를 시계 방향으로 끝까지 잠그고 압력 저하가 없는지 확인합니다.", image: "pour" },
      { id: "man-c2", phase: "CLOSE", order: 2, required: true, title: "생맥주 타워 드립 트레이 및 노즐 온수 세척", desc: "노즐 끝부분과 드립 트레이를 온수로 세척한 뒤 전용 브러시로 맥주 찌꺼기를 제거하고 캡을 씌웁니다.", image: "" },
      { id: "man-c3", phase: "CLOSE", order: 3, required: false, title: "주방 화기·인덕션 전원 차단 및 냉장고 문 밀폐 확인", desc: "주방 메인 차단기와 냉장고/냉동고 문 닫힘 상태를 최종 점검합니다.", image: "" },
      { id: "man-c4", phase: "CLOSE", order: 4, required: false, title: "포스 정산 마감 및 출입문 시건장치 확인", desc: "간판·실내 조명 소등 후 출입문 잠금을 이중 확인합니다.", image: "storefront" }
    ];

    const recipes = [
      {
        id: "rec-perfect", category: "DRINK", order: 1, name: "생맥주 - 퍼펙트", image: "pour",
        ingredients: [
          { name: "삿포로 생맥주", amount: "액체 7 : 거품 3" },
          { name: "전용 냉장 글라스", amount: "420ml (완전 탈지·린싱)" },
          { name: "서빙 온도", amount: "2.5 ~ 3.5°C" }
        ],
        description: "1. 전용 잔을 냉수 린서로 1초 헹궈 물막을 형성합니다.\n2. 잔을 45도 기울여 벽면을 따라 액체를 70%까지 부드럽게 채웁니다.\n3. 잔을 수직으로 세운 뒤 레버를 뒤로 밀어 크리미한 미세 거품을 30%까지 천천히 얹어 완성합니다.\n\n※ 핵심 팁: 액체와 거품 경계선이 선명하고 손가락 두 마디 두께의 엔젤링이 유지되어야 합니다."
      },
      {
        id: "rec-classic", category: "DRINK", order: 2, name: "생맥주 - 클래식", image: "pour",
        ingredients: [
          { name: "삿포로 생맥주", amount: "액체 8 : 거품 2" },
          { name: "전용 냉장 글라스", amount: "420ml" }
        ],
        description: "1. 잔을 거의 수직에 가깝게(약 15~20도) 두고 중앙으로 힘 있게 떨어뜨려 탄산을 한 번 깨줍니다.\n2. 올라온 굵은 거품이 3~4초 가라앉으면 다시 한 번 액체를 채우고 얇은 크림 거품으로 뚜껑을 덮습니다.\n\n※ 핵심 팁: 목넘김이 한결 가볍고 탄산 자극이 부드러워 첫 잔이나 안주 페어링에 가장 인기 있는 스타일입니다."
      },
      {
        id: "rec-pure", category: "DRINK", order: 3, name: "생맥주 - 퓨어", image: "menuGlass",
        ingredients: [
          { name: "삿포로 생맥주", amount: "액체 9.5 : 얇은 거품 0.5" },
          { name: "전용 냉장 글라스", amount: "420ml" }
        ],
        description: "1. 잔을 45도 이상 충분히 기울여 거품이 최소한으로 생기도록 노즐을 벽면에 가까이 대고 따릅니다.\n2. 잔 끝까지 맑은 황금빛 맥주 본연의 탄산감을 살려 채운 뒤 0.5cm 내외의 얇은 거품막만 얹어 서빙합니다.\n\n※ 핵심 팁: 강한 청량감과 톡 쏘는 탄산을 원하시는 단골 손님께 추천하세요."
      },
      {
        id: "rec-milko", category: "DRINK", order: 4, name: "생맥주 - 밀코", image: "pour",
        ingredients: [
          { name: "삿포로 크림 거품", amount: "거품 100%" },
          { name: "전용 소형 글라스", amount: "300ml" }
        ],
        description: "1. 레버를 뒤로 당겨 오직 크리미한 거품만으로 잔 전체를 가득 채웁니다.\n2. 거품이 액체로 가라앉기 전 10초 이내에 손님께 바로 전달합니다.\n\n※ 안내 멘트: '거품이 녹기 전에 한 번에 벌컥 드시면 달콤한 맥아 향을 가장 진하게 느끼실 수 있어요!'"
      },
      {
        id: "rec-sake", category: "DRINK", order: 5, name: "사케 - 월계관 준마이 750", image: "",
        ingredients: [
          { name: "준마이 사케", amount: "180ml (도쿠리 1병 기준)" },
          { name: "사케 전용 잔 (오초코)", amount: "인원수대로" },
          { name: "칠링 온도", amount: "5 ~ 8°C (냉사케 기본)" }
        ],
        description: "1. 냉장 보관된 사케를 도쿠리에 8부(180ml) 계량해 담습니다.\n2. 얼음 칠링 요청 시 아이스 버킷에 소량 얼음을 담아 함께 제공합니다.\n3. 잔은 미리 차갑게 식혀둔 오초코를 코스터 위에 올려 서빙합니다."
      },
      {
        id: "rec-food1", category: "FOOD", order: 6, name: "명란 버터 구이 & 오이 스틱", image: "storefront",
        ingredients: [
          { name: "저염 백명란", amount: "2덩이 (약 90g)" },
          { name: "가염 버터", amount: "15g" },
          { name: "신선 오이", amount: "1/2개 (사선 슬라이스 8조각)" },
          { name: "마요네즈 · 쪽파", amount: "디핑 20g · 소량 토핑" }
        ],
        description: "1. 팬을 중불로 예열한 뒤 버터를 녹이고 명란 겉면이 노릇해지도록 앞뒤 2분씩 굽습니다.\n2. 한 입 크기(1.5cm)로 사선 컷팅해 속이 촉촉하게 보이도록 접시 중앙에 올립니다.\n3. 차가운 오이 슬라이스를 부채꼴로 곁들이고, 마요네즈 위에 쪽파를 올려 마무리합니다."
      }
    ];

    const supplies = [
      { id: "sup-1", itemName: "예비 탄산(CO2) 가스 탱크", quantityNote: "1통 (현재 게이지 25% 남음)", urgency: "URGENT", status: "NEEDED", requestedBy: "d", createdAt: day + " 16:40", purchasedBy: null, purchasedAt: null },
      { id: "sup-2", itemName: "대용량 키친타월", quantityNote: "2박스 (홀·주방 공용)", urgency: "NORMAL", status: "NEEDED", requestedBy: "s", createdAt: day + " 17:15", purchasedBy: null, purchasedAt: null },
      { id: "sup-3", itemName: "생레몬 (하이볼·사케 가니시용)", quantityNote: "1망 (10~12개)", urgency: "NORMAL", status: "NEEDED", requestedBy: "j", createdAt: day + " 18:05", purchasedBy: null, purchasedAt: null },
      { id: "sup-4", itemName: "벌컥 코스터 여분", quantityNote: "500매 1묶음", urgency: "NORMAL", status: "PURCHASED", requestedBy: "s", createdAt: offset(day, -2) + " 19:20", purchasedBy: "o", purchasedAt: prev + " 14:10" },
      { id: "sup-5", itemName: "주방용 니트릴 장갑 (M)", quantityNote: "3박스", urgency: "URGENT", status: "PURCHASED", requestedBy: "d", createdAt: offset(day, -4) + " 22:00", purchasedBy: "d", purchasedAt: offset(day, -3) + " 15:30" }
    ];

    const records = {};
    for (let n = -16; n < 0; n++) {
      const dy = offset(day, n);
      records[dy] = {
        day: dy,
        openBy: "d",
        opened: 985,
        closed: 1515,
        openChecklist: manuals.filter(m => m.phase === "OPEN").map(m => ({ manual_id: m.id, title: m.title, is_required: m.required, checked: true })),
        closeChecklist: manuals.filter(m => m.phase === "CLOSE").map(m => ({ manual_id: m.id, title: m.title, is_required: m.required, checked: true })),
        note: n === -1
          ? "삿포로 예비 케그 1통을 냉장고 안쪽에 넣어뒀어요.\n오픈 전에 탭 냉각 상태와 탄산압(CO2)을 꼭 확인해 주세요."
          : "특이사항 없음",
        closeBy: "d",
        ack: true
      };
    }
    records[day] = {
      day,
      openBy: "d",
      opened: 990,
      closed: null,
      openChecklist: manuals.filter(m => m.phase === "OPEN").map(m => ({ manual_id: m.id, title: m.title, is_required: m.required, checked: true })),
      ack: true
    };

    const s = {
      version: 3,
      active: "d",
      day,
      offline: false,
      people,
      shifts: schedule,
      records,
      recipes,
      manuals,
      supplies,
      adjustments: {},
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
          resolutionNote: "오픈·마감 매뉴얼 체크리스트(M1-F9)로 정식 반영했습니다!",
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
        { text: "김도윤 매니저 · 긴급 필요 물품 등록: 예비 탄산(CO2) 가스 탱크 (#오픈-마감)", at: day },
        { text: "박지후 크루 · 근무 시간 변경 요청 (#출퇴근-근무표 전송됨)", at: day }
      ]
    };

    const lastMonth = offset(day.slice(0, 7) + "-01", -1).slice(0, 7);
    const prevMonth = offset(lastMonth + "-01", -1).slice(0, 7);
    const ex = payRows(s, prevMonth);
    for (const r of ex) {
      if (r.payType === "HOURLY" && !r.minutes) {
        r.minutes = 48 * 60;
        r.workDays = 8;
        r.basePay = 48 * r.rate;
        r.total = r.basePay;
      }
    }
    s.snapshots[prevMonth] = { rows: ex, at: prev };
    return s;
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
      st.shifts.filter(r => r.day === st.day).forEach(r => {
        r.cin = null;
        r.cout = null;
        r.flag = false;
        r.absent = false;
      });
    } else if (opState === "open") {
      st.records[st.day] = {
        day: st.day,
        openBy: "d",
        opened: 990,
        closed: null,
        openChecklist: st.manuals.filter(m => m.phase === "OPEN").map(m => ({ manual_id: m.id, title: m.title, is_required: m.required, checked: true })),
        ack: true
      };
    } else if (opState === "closed") {
      st.records[st.day] = {
        day: st.day,
        openBy: "d",
        opened: 990,
        closed: 1515,
        closeBy: "d",
        openChecklist: st.manuals.filter(m => m.phase === "OPEN").map(m => ({ manual_id: m.id, title: m.title, is_required: m.required, checked: true })),
        closeChecklist: st.manuals.filter(m => m.phase === "CLOSE").map(m => ({ manual_id: m.id, title: m.title, is_required: m.required, checked: true })),
        note: "주말 대비 생맥주 잔 3트레이 사전 세척 완료했습니다.\n내일 오픈 시 코스터 잔량만 한 번 더 체크해 주세요.",
        ack: true
      };
    } else if (opState === "manager-solo-close") {
      // 매니저 본인이 아직 퇴근하지 않은 상태로 단독 일일 마감에 진입하는 실전 시나리오
      st.active = "d";
      st.records[st.day] = {
        day: st.day,
        openBy: "d",
        opened: 990,
        closed: null,
        openChecklist: st.manuals.filter(m => m.phase === "OPEN").map(m => ({ manual_id: m.id, title: m.title, is_required: m.required, checked: true })),
        ack: true
      };
      const rows = shifts(st, st.day);
      for (const r of rows) {
        if (r.emp === "d") { r.cin = r.start; r.cout = null; r.flag = false; r.absent = false; }
        else { r.cin = r.start; r.cout = r.end; r.flag = false; r.absent = false; }
      }
    } else if (opState === "payroll-locked") {
      // 당월 급여 스냅샷이 이미 확정되어 근태 보정 시 409 PAYROLL_LOCKED 차단되는 엣지 케이스
      const ym = st.day.slice(0, 7);
      st.snapshots[ym] = { rows: payRows(st, ym), at: st.day };
    } else if (opState === "prev-unclosed") {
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
      st.records = {};
      st.shifts = st.shifts.filter(r => r.day !== st.day);
      st.requests = [];
      st.inquiries = [];
      st.supplies = [];
      st.events = [];
    }
  }

  function loadRaw() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (s?.version === 3 && s.people && s.records && s.recipes && s.manuals && s.supplies) return s;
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

  function getAdjustment(s, month, empId) {
    return s.adjustments?.[month]?.[empId] || { amount: 0, note: "" };
  }

  function setAdjustment(s, month, empId, amount, note) {
    if (!s.adjustments) s.adjustments = {};
    if (!s.adjustments[month]) s.adjustments[month] = {};
    s.adjustments[month][empId] = { amount: Number(amount) || 0, note: String(note || "").trim() };
  }

  function payRows(s, month) {
    // LEFT JOIN 기준: OWNER 제외 재직자 전원 포함 (MONTHLY는 출근 0건이어도 고정 월급 산출)
    return s.people.filter(p => p.role !== "OWNER" && p.active !== false).map(p => {
      const rows = s.shifts.filter(r => r.emp === p.id && r.day.startsWith(month) && !r.absent);
      const completed = rows.filter(r => r.cin != null && r.cout != null);
      const minutes = completed.reduce((a, r) => a + duration(r), 0);
      const adj = getAdjustment(s, month, p.id);
      const basePay = p.payType === "MONTHLY" ? (p.monthlySalary || 0) : Math.round(minutes * p.rate / 60);
      const total = Math.max(0, basePay + adj.amount);
      return {
        id: p.id,
        name: p.name,
        role: p.role,
        payType: p.payType || "HOURLY",
        rate: p.rate,
        monthlySalary: p.monthlySalary || 0,
        minutes,
        workDays: completed.length,
        basePay,
        adjustmentAmount: adj.amount,
        adjustmentNote: adj.note,
        total,
        fixes: rows.reduce((a, r) => a + r.fixes.length, 0),
        extra: p.extra
      };
    });
  }

  function payrollRows(s, month) {
    const locked = s.snapshots[month];
    if (locked) return locked.rows;
    return payRows(s, month).map(r => {
      if (r.payType === "MONTHLY") {
        return { ...r, estimated: r.total };
      }
      const est = s.shifts
        .filter(x => x.emp === r.id && x.day.startsWith(month) && !x.absent && x.cout == null && x.day >= s.day)
        .reduce((a, x) => a + x.end - x.start, 0);
      return { ...r, estimated: Math.max(0, r.basePay + Math.round(est * r.rate / 60) + r.adjustmentAmount) };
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
    KEY, roles, payTypes, roleDefaultUser, recipeCats, inquiryCats, inquiryStatuses, e,
    today, offset, fmt, week, won, signedWon, time, longTime, mins, member, shifts,
    allowedOpen, duration, hrs, clock, uid, isUnresolved, seed, formatPayRules,
    params, applyOpState, initState, save, lastClosed, activeRecord, getAdjustment,
    setAdjustment, payRows, payrollRows, relevantMonths, geoDistance
  };
})();
