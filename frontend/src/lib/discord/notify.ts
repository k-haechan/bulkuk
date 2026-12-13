import "server-only";

import { ROLE_LABELS } from "@/lib/auth/guards";
import { formatKstDateTime, formatKstTime } from "@/lib/time/format";
import type { UserRole } from "@/types/auth";

export type DiscordChannelKey =
  | "ATTENDANCE_SHIFT" // #출퇴근-근무표 (벌컥 근태봇)
  | "OPERATIONS" // #오픈-마감 (벌컥 운영봇)
  | "DEVELOPER_SUPPORT" // #개발자-문의 (벌컥 서포트봇)
  | "PURCHASE_ORDERS" // #발주-매입 (벌컥 발주봇, M3)
  | "FINANCE_TAX"; // #경영-세무 (벌컥 세무봇, M4)

export interface DiscordEmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

export interface DiscordEmbed {
  title: string;
  description?: string;
  color?: number;
  fields?: DiscordEmbedField[];
  footer?: { text: string };
  timestamp?: string;
}

export interface DiscordMessagePayload {
  content?: string;
  embeds: DiscordEmbed[];
  username?: string;
  /**
   * Discord user ids this message may ping. Not sent as-is: `notifyDiscord`
   * turns it into `allowed_mentions.users`. Leave unset for "ping nobody".
   */
  mentionUserIds?: string[];
}

interface DiscordAllowedMentions {
  parse: [];
  users?: string[];
}

const DISCORD_TIMEOUT_MS = 3_000;

const CHANNEL_CONFIG: Record<
  DiscordChannelKey,
  { envVar: string; defaultUsername: string }
> = {
  ATTENDANCE_SHIFT: {
    envVar: "DISCORD_WEBHOOK_ATTENDANCE",
    defaultUsername: "벌컥 근태봇",
  },
  OPERATIONS: {
    envVar: "DISCORD_WEBHOOK_OPERATIONS",
    defaultUsername: "벌컥 운영봇",
  },
  DEVELOPER_SUPPORT: {
    envVar: "DISCORD_WEBHOOK_SUPPORT",
    defaultUsername: "벌컥 서포트봇",
  },
  PURCHASE_ORDERS: {
    envVar: "DISCORD_WEBHOOK_ORDERS",
    defaultUsername: "벌컥 발주봇",
  },
  FINANCE_TAX: {
    envVar: "DISCORD_WEBHOOK_TAX",
    defaultUsername: "벌컥 세무봇",
  },
};

export const DISCORD_COLORS = {
  GREEN: 0xa0c9a5,
  AMBER: 0xf7ba55,
  ROSE: 0xe9a78e,
  VIOLET: 0xbab0df,
  BLUE: 0xb7d2e0,
} as const;

// A Discord id (snowflake) is a decimal integer. Anything else in
// `allowed_mentions.users` makes Discord reject the whole message.
const DISCORD_SNOWFLAKE_PATTERN = /^\d{1,20}$/;

function isDiscordSnowflake(value: string): boolean {
  return DISCORD_SNOWFLAKE_PATTERN.test(value);
}

/**
 * Staff-typed text (inquiry body, reasons, handover memo, item names) is copied
 * into the message, so mention parsing is switched off for everything
 * (`parse: []` blocks `@everyone`, `@here`, role and user mentions) and only
 * the user ids a builder explicitly asked for are allowed to ping.
 */
function buildAllowedMentions(
  mentionUserIds: readonly string[] | undefined,
): DiscordAllowedMentions {
  const users = [...new Set(mentionUserIds ?? [])].filter(isDiscordSnowflake);
  return users.length > 0 ? { parse: [], users } : { parse: [] };
}

function truncate(value: string, max: number): string {
  const cleaned = value.trim();
  if (cleaned.length <= max) return cleaned;
  return `${cleaned.slice(0, Math.max(0, max - 1))}…`;
}

/**
 * Server-only internal Discord Webhook sender (Layer 1).
 * Always called inside Next.js `after()` after DB commit.
 * Non-blocking / Best-Effort: applies 3s AbortController timeout and NEVER throws.
 */
export async function notifyDiscord(
  channel: DiscordChannelKey,
  payload: DiscordMessagePayload,
): Promise<void> {
  const cfg = CHANNEL_CONFIG[channel];
  const webhookUrl = process.env[cfg.envVar]?.trim();

  if (!webhookUrl) {
    return;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), DISCORD_TIMEOUT_MS);

  try {
    const body = {
      username: payload.username ?? cfg.defaultUsername,
      content: payload.content,
      embeds: payload.embeds,
      allowed_mentions: buildAllowedMentions(payload.mentionUserIds),
    };

    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!response.ok) {
      console.error(
        JSON.stringify({
          event: "discord_notify_failed",
          channel,
          status: response.status,
        }),
      );
    }
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "discord_notify_error",
        channel,
        reason: err instanceof Error ? err.name : "unknown_error",
      }),
    );
  } finally {
    clearTimeout(timeoutId);
  }
}

// ----------------------------------------------------------------------------
// M1 Layer 1 Structured Embed Builders (Strictly 0% PII)
// ----------------------------------------------------------------------------

export function buildAttendanceCheckPayload(params: {
  action: "CLOCK_IN" | "CLOCK_OUT";
  staffName: string;
  role: UserRole;
  businessDate: string;
  recordedAt: string;
  distanceM: number;
  note?: string;
}): DiscordMessagePayload {
  const isClockIn = params.action === "CLOCK_IN";
  const fields: DiscordEmbedField[] = [
    { name: "영업일", value: params.businessDate, inline: true },
    {
      name: "담당자",
      value: `${params.staffName} (${ROLE_LABELS[params.role]})`,
      inline: true,
    },
    { name: "시각", value: formatKstTime(params.recordedAt), inline: true },
    {
      name: "GPS 거리",
      value: `${params.distanceM.toFixed(1)}m`,
      inline: true,
    },
  ];
  if (params.note) {
    fields.push({ name: "비고", value: truncate(params.note, 200) });
  }

  return {
    embeds: [
      {
        title: isClockIn ? "🟢 출근 체크 완료" : "🔵 퇴근 체크 완료",
        color: isClockIn ? DISCORD_COLORS.GREEN : DISCORD_COLORS.BLUE,
        fields,
        footer: { text: `EVENT: ${params.action}` },
        timestamp: params.recordedAt,
      },
    ],
  };
}

export function buildAttendanceAdjustedPayload(params: {
  businessDate: string;
  targetName: string;
  actorName: string;
  actorRole: UserRole;
  reason: string;
  resolution?: "WORKED" | "VOID" | null;
  /** 미근무(VOID)로 확인했던 기록을 실제 근무로 되돌린 보정인지 (#64). */
  recoveredFromVoid?: boolean;
  clockInAt?: string | null;
  clockOutAt?: string | null;
}): DiscordMessagePayload {
  const adjustedText =
    params.resolution === "VOID"
      ? "미근무(VOID) 처리"
      : params.clockInAt && params.clockOutAt
        ? `${formatKstTime(params.clockInAt)} – ${formatKstTime(params.clockOutAt)}`
        : "시간 보정";
  const timeText = params.recoveredFromVoid
    ? `미근무(VOID) 확인 → 실제 근무 복구 · ${adjustedText}`
    : adjustedText;

  return {
    embeds: [
      {
        title: "🟠 출퇴근 기록 관리자 보정",
        color: DISCORD_COLORS.AMBER,
        fields: [
          { name: "영업일", value: params.businessDate, inline: true },
          { name: "대상 직원", value: params.targetName, inline: true },
          {
            name: "보정자",
            value: `${params.actorName} (${ROLE_LABELS[params.actorRole]})`,
            inline: true,
          },
          { name: "반영 내용", value: timeText, inline: true },
          { name: "보정 사유", value: truncate(params.reason, 240) },
        ],
        footer: { text: "EVENT: ATTENDANCE_ADJUSTED" },
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

export function buildStoreOpenedPayload(params: {
  businessDate: string;
  actorName: string;
  actorRole: UserRole;
  openedAt: string;
  checkedCount: number;
  totalManuals: number;
  linkedAttendanceCount: number;
}): DiscordMessagePayload {
  return {
    embeds: [
      {
        title: "🍺 매장 오픈 완료",
        color: DISCORD_COLORS.AMBER,
        fields: [
          { name: "영업일", value: params.businessDate, inline: true },
          {
            name: "담당자",
            value: `${params.actorName} (${ROLE_LABELS[params.actorRole]})`,
            inline: true,
          },
          { name: "시각", value: formatKstTime(params.openedAt), inline: true },
          {
            name: "오픈 매뉴얼",
            value: `${params.checkedCount}/${params.totalManuals}건 확인`,
            inline: true,
          },
          {
            name: "오픈 전 근태 연결",
            value: `${params.linkedAttendanceCount}건`,
            inline: true,
          },
        ],
        footer: { text: "EVENT: STORE_OPENED" },
        timestamp: params.openedAt,
      },
    ],
  };
}

export function buildStoreClosedPayload(params: {
  businessDate: string;
  actorName: string;
  actorRole: UserRole;
  closedAt: string;
  checkedCount: number;
  totalManuals: number;
  handoverMemo: string | null;
  noHandoverIssue: boolean;
  pendingSuppliesCount: number;
  urgentSuppliesCount: number;
  selfClockedOut: boolean;
}): DiscordMessagePayload {
  const handoverText = params.noHandoverIssue
    ? "특이사항 없음"
    : truncate(params.handoverMemo ?? "전달사항 없음", 400);

  return {
    embeds: [
      {
        title: "🌙 일일 마감 완료",
        color: DISCORD_COLORS.VIOLET,
        fields: [
          { name: "영업일", value: params.businessDate, inline: true },
          {
            name: "담당자",
            value: `${params.actorName} (${ROLE_LABELS[params.actorRole]})${params.selfClockedOut ? " · 동시 퇴근" : ""}`,
            inline: true,
          },
          { name: "시각", value: formatKstDateTime(params.closedAt), inline: true },
          {
            name: "마감 매뉴얼",
            value: `${params.checkedCount}/${params.totalManuals}건 확인`,
            inline: true,
          },
          {
            name: "미처리 필요 물품",
            value: `${params.pendingSuppliesCount}건 (긴급 ${params.urgentSuppliesCount}건)`,
            inline: true,
          },
          { name: "내일 오픈 전달사항", value: handoverText },
        ],
        footer: { text: "EVENT: STORE_CLOSED" },
        timestamp: params.closedAt,
      },
    ],
  };
}

export function buildShiftRequestedPayload(params: {
  businessDate: string;
  requesterName: string;
  requesterRole: UserRole;
  substituteName?: string | null;
  requestedTimeRange?: string | null;
  note?: string | null;
}): DiscordMessagePayload {
  const summaryParts: string[] = [];
  if (params.substituteName) {
    summaryParts.push(`대타 요청 → ${params.substituteName}`);
  }
  if (params.requestedTimeRange) {
    summaryParts.push(`시간 변경 → ${params.requestedTimeRange}`);
  }

  const fields: DiscordEmbedField[] = [
    { name: "영업일", value: params.businessDate, inline: true },
    {
      name: "요청자",
      value: `${params.requesterName} (${ROLE_LABELS[params.requesterRole]})`,
      inline: true,
    },
    {
      name: "요청 내용",
      value: summaryParts.join(" / ") || "근무 일정 변경",
    },
  ];
  if (params.note) {
    fields.push({ name: "사유", value: truncate(params.note, 240) });
  }

  return {
    embeds: [
      {
        title: "📅 대타·근무 변경 요청 접수",
        color: DISCORD_COLORS.AMBER,
        fields,
        footer: { text: "EVENT: SHIFT_REQUESTED" },
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

export function buildShiftReviewedPayload(params: {
  businessDate: string;
  decision: "APPROVED" | "REJECTED";
  reviewerName: string;
  reviewerRole: UserRole;
  targetName: string;
  substituteName?: string | null;
}): DiscordMessagePayload {
  const approved = params.decision === "APPROVED";
  return {
    embeds: [
      {
        title: approved ? "✅ 대타·근무 변경 승인" : "❌ 대타·근무 변경 반려",
        color: approved ? DISCORD_COLORS.GREEN : DISCORD_COLORS.ROSE,
        fields: [
          { name: "영업일", value: params.businessDate, inline: true },
          { name: "대상 근무자", value: params.targetName, inline: true },
          {
            name: "결재자",
            value: `${params.reviewerName} (${ROLE_LABELS[params.reviewerRole]})`,
            inline: true,
          },
          ...(params.substituteName
            ? [{ name: "대타 담당자", value: params.substituteName, inline: true }]
            : []),
        ],
        footer: { text: "EVENT: SHIFT_REVIEWED" },
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

export function buildUrgentSupplyPayload(params: {
  itemName: string;
  quantityNote: string | null;
  requesterName: string;
  requesterRole: UserRole;
}): DiscordMessagePayload {
  return {
    embeds: [
      {
        title: "🚨 긴급 필요 물품 등록",
        color: DISCORD_COLORS.ROSE,
        fields: [
          { name: "물품명", value: truncate(params.itemName, 60), inline: true },
          {
            name: "수량·규격 메모",
            value: params.quantityNote ? truncate(params.quantityNote, 80) : "없음",
            inline: true,
          },
          {
            name: "등록자",
            value: `${params.requesterName} (${ROLE_LABELS[params.requesterRole]})`,
            inline: true,
          },
        ],
        footer: { text: "EVENT: SUPPLY_URGENT_REQUESTED" },
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

export function buildInquiryCreatedPayload(params: {
  inquiryId: string;
  category: "BUG" | "FEATURE" | "HOWTO" | "URGENT";
  title: string;
  description: string;
  reporterName: string;
  reporterRole: UserRole;
  routePath: string;
  hasScreenshot: boolean;
  appBaseUrl?: string | null;
}): DiscordMessagePayload {
  const devUserId = process.env.DISCORD_DEVELOPER_USER_ID?.trim();
  // A malformed id is dropped rather than sent: it could not ping anyone and
  // would get the whole alert rejected once listed in `allowed_mentions`.
  const mentionUserId =
    params.category === "URGENT" && devUserId && isDiscordSnowflake(devUserId)
      ? devUserId
      : undefined;
  const mention = mentionUserId ? `<@${mentionUserId}>` : undefined;
  const cleanBase = params.appBaseUrl?.replace(/\/+$/, "");
  const detailLink = cleanBase
    ? `${cleanBase}/support/${params.inquiryId}`
    : `/support/${params.inquiryId}`;

  const colorMap: Record<typeof params.category, number> = {
    BUG: DISCORD_COLORS.ROSE,
    FEATURE: DISCORD_COLORS.AMBER,
    HOWTO: DISCORD_COLORS.BLUE,
    URGENT: DISCORD_COLORS.VIOLET,
  };

  return {
    content: mention,
    mentionUserIds: mentionUserId ? [mentionUserId] : undefined,
    embeds: [
      {
        title: `[${params.category}] ${truncate(params.title, 80)}`,
        description: truncate(params.description, 600),
        color: colorMap[params.category],
        fields: [
          { name: "문의 유형", value: params.category, inline: true },
          {
            name: "담당자",
            value: `${params.reporterName} (${ROLE_LABELS[params.reporterRole]})`,
            inline: true,
          },
          { name: "화면 경로", value: params.routePath || "/support", inline: true },
          {
            name: "스크린샷",
            value: params.hasScreenshot ? "첨부됨 (앱 상세에서 확인)" : "없음",
            inline: true,
          },
          { name: "상세 링크", value: detailLink },
        ],
        footer: { text: `EVENT: INQUIRY_CREATED · ID: ${params.inquiryId}` },
        timestamp: new Date().toISOString(),
      },
    ],
  };
}
