"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { after } from "next/server";
import { getAuthSessionState } from "@/lib/auth/session";
import {
  buildInquiryCreatedPayload,
  notifyDiscord,
} from "@/lib/discord/notify";
import { isValidStoragePathForScope } from "@/lib/storage/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type InquiryCategory = "BUG" | "FEATURE" | "HOWTO" | "URGENT";
export type InquiryStatus = "OPEN" | "IN_PROGRESS" | "RESOLVED";

export interface SanitizedDeviceContext {
  routePath: string;
  viewport?: string;
  platform?: string;
  appMode?: "standalone" | "browser";
  online?: boolean;
}

export type SupportActionResult =
  | { ok: true; id?: string }
  | { ok: false; message: string };

const ALLOWED_CATEGORIES: InquiryCategory[] = [
  "BUG",
  "FEATURE",
  "HOWTO",
  "URGENT",
];

function sanitizeDeviceContext(
  raw: Partial<SanitizedDeviceContext> | undefined,
): SanitizedDeviceContext {
  const routePath =
    typeof raw?.routePath === "string" && raw.routePath.startsWith("/")
      ? raw.routePath.slice(0, 120)
      : "/support";
  return {
    routePath,
    viewport:
      typeof raw?.viewport === "string" ? raw.viewport.slice(0, 32) : undefined,
    platform:
      typeof raw?.platform === "string" ? raw.platform.slice(0, 64) : undefined,
    appMode: raw?.appMode === "standalone" ? "standalone" : "browser",
    online: typeof raw?.online === "boolean" ? raw.online : true,
  };
}

export async function createSupportInquiryAction(input: {
  category: InquiryCategory;
  title: string;
  description: string;
  screenshotPath?: string | null;
  deviceContext?: Partial<SanitizedDeviceContext>;
}): Promise<SupportActionResult> {
  const session = await getAuthSessionState();
  if (session.status !== "active") {
    return { ok: false, message: "재직 중인 로그인 계정이 필요합니다." };
  }

  const category: InquiryCategory = ALLOWED_CATEGORIES.includes(input.category)
    ? input.category
    : "BUG";
  const title = input.title.trim();
  const description = input.description.trim();

  if (title.length < 1 || title.length > 80) {
    return { ok: false, message: "문의 제목은 1~80자로 입력해 주세요." };
  }
  if (description.length < 1 || description.length > 1000) {
    return { ok: false, message: "문의 내용은 1~1,000자로 입력해 주세요." };
  }

  let cleanScreenshotPath: string | null = null;
  if (input.screenshotPath && input.screenshotPath.trim()) {
    if (
      !isValidStoragePathForScope({
        bucket: "inquiry-screenshots",
        path: input.screenshotPath,
        storeId: session.profile.storeId,
        profileId: session.profile.id,
      })
    ) {
      return {
        ok: false,
        message: "유효하지 않은 스크린샷 저장 경로입니다.",
      };
    }
    cleanScreenshotPath = input.screenshotPath.trim();
  }

  const safeContext = sanitizeDeviceContext(input.deviceContext);

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("support_inquiries")
    .insert({
      store_id: session.profile.storeId,
      reporter_id: session.profile.id,
      category,
      title,
      description,
      screenshot_path: cleanScreenshotPath,
      device_context: safeContext,
      status: "OPEN",
    })
    .select("id")
    .single<{ id: string }>();

  if (error || !data) {
    return {
      ok: false,
      message: "문의를 접수하지 못했습니다. 잠시 후 다시 시도해 주세요.",
    };
  }

  let appBaseUrl = process.env.NEXT_PUBLIC_APP_URL ?? null;
  if (!appBaseUrl) {
    try {
      const hdrs = await headers();
      const host = hdrs.get("x-forwarded-host") ?? hdrs.get("host");
      const proto = hdrs.get("x-forwarded-proto") ?? "https";
      if (host) appBaseUrl = `${proto}://${host}`;
    } catch {
      appBaseUrl = null;
    }
  }

  after(() =>
    notifyDiscord(
      "DEVELOPER_SUPPORT",
      buildInquiryCreatedPayload({
        inquiryId: data.id,
        category,
        title,
        description,
        reporterName: session.profile.name,
        reporterRole: session.profile.role,
        routePath: safeContext.routePath,
        hasScreenshot: Boolean(cleanScreenshotPath),
        appBaseUrl,
      }),
    ),
  );

  revalidatePath("/support");
  return { ok: true, id: data.id };
}

export async function updateInquiryStatusAction(input: {
  id: string;
  status: InquiryStatus;
  resolutionNote?: string | null;
}): Promise<SupportActionResult> {
  const session = await getAuthSessionState();
  if (session.status !== "active" || session.profile.role !== "OWNER") {
    return {
      ok: false,
      message: "사장님 계정만 문의 상태와 답변 메모를 갱신할 수 있습니다.",
    };
  }

  const status: InquiryStatus =
    input.status === "IN_PROGRESS" || input.status === "RESOLVED"
      ? input.status
      : "OPEN";
  const resolutionNote = input.resolutionNote?.trim().slice(0, 1000) || null;

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("support_inquiries")
    .update({
      status,
      resolution_note: resolutionNote,
      resolved_at: status === "RESOLVED" ? new Date().toISOString() : null,
    })
    .eq("id", input.id)
    .eq("store_id", session.profile.storeId);

  if (error) {
    return {
      ok: false,
      message: "문의 상태를 업데이트하지 못했습니다.",
    };
  }

  revalidatePath("/support");
  revalidatePath(`/support/${input.id}`);

  return { ok: true, id: input.id };
}
