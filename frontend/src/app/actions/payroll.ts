"use server";

import { revalidatePath } from "next/cache";
import { getAuthSessionState } from "@/lib/auth/session";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export interface PayrollAdjustmentInput {
  adjustment_amount: number;
  adjustment_note?: string | null;
}

export interface PayrollUnresolvedIssue {
  business_date: string;
  profile_id: string | null;
  name: string | null;
  reason:
    | "OPEN_OPERATION"
    | "UNLINKED_ATTENDANCE"
    | "UNCLOSED_ATTENDANCE"
    | "OPERATION_NOT_CLOSED"
    | "MISSING_PAY_TERM"
    | "BREAK_MINUTES_UNCONFIRMED"
    | string;
}

export type ConfirmPayrollActionResult =
  | {
      ok: true;
      yearMonth: string;
      alreadyConfirmed: boolean;
      confirmedAt: string;
      snapshotCount: number;
    }
  | {
      ok: false;
      code:
        | "UNAUTHORIZED"
        | "INVALID_YEAR_MONTH"
        | "PAYROLL_MONTH_NOT_ENDED"
        | "PAYROLL_UNRESOLVED"
        | "PAYROLL_ERROR";
      message: string;
      unresolved?: PayrollUnresolvedIssue[];
      confirmableAt?: string;
    };

export async function confirmPayrollAction(input: {
  yearMonth: string;
  adjustments: Record<string, PayrollAdjustmentInput>;
}): Promise<ConfirmPayrollActionResult> {
  const session = await getAuthSessionState();
  if (session.status !== "active" || session.profile.role !== "OWNER") {
    return {
      ok: false,
      code: "UNAUTHORIZED",
      message: "사장님 계정만 월말 급여를 확정할 수 있습니다.",
    };
  }

  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.yearMonth)) {
    return {
      ok: false,
      code: "INVALID_YEAR_MONTH",
      message: "올바른 정산월(YYYY-MM)을 선택해 주세요.",
    };
  }

  // Sanitize adjustments map
  const sanitizedAdjustments: Record<
    string,
    { adjustment_amount: number; adjustment_note: string | null }
  > = {};
  for (const [profileId, adj] of Object.entries(input.adjustments ?? {})) {
    const amount = Math.trunc(Number(adj.adjustment_amount ?? 0));
    if (!Number.isFinite(amount)) continue;
    const note = adj.adjustment_note?.trim().slice(0, 120) || null;
    if (amount !== 0 || note) {
      sanitizedAdjustments[profileId] = {
        adjustment_amount: amount,
        adjustment_note: note,
      };
    }
  }

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc("confirm_payroll", {
    p_actor_auth_user_id: session.authUserId,
    p_year_month: input.yearMonth,
    p_adjustments: sanitizedAdjustments,
  });

  if (error || !data) {
    return {
      ok: false,
      code: "PAYROLL_ERROR",
      message: "급여 확정 처리 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.",
    };
  }

  const rpcResult = data as {
    ok: boolean;
    code?: string;
    already_confirmed?: boolean;
    year_month?: string;
    confirmed_at?: string;
    snapshot_count?: number;
    snapshots?: unknown[];
    confirmable_at?: string;
    unresolved?: PayrollUnresolvedIssue[];
  };

  if (!rpcResult.ok) {
    if (rpcResult.code === "PAYROLL_MONTH_NOT_ENDED") {
      return {
        ok: false,
        code: "PAYROLL_MONTH_NOT_ENDED",
        message:
          "정산월 마지막 영업일 종료(익월 1일 오전 6시 KST) 이후 확정할 수 있습니다.",
        confirmableAt: rpcResult.confirmable_at,
      };
    }
    if (rpcResult.code === "PAYROLL_UNRESOLVED") {
      return {
        ok: false,
        code: "PAYROLL_UNRESOLVED",
        message: "급여 확정 전 확인이 필요한 미해결 항목이 있습니다.",
        unresolved: rpcResult.unresolved ?? [],
      };
    }
    return {
      ok: false,
      code: "PAYROLL_ERROR",
      message: "급여를 확정할 수 없습니다.",
    };
  }

  // Note: Payroll confirmation NEVER sends Discord notifications (PII / wage boundary).
  revalidatePath("/admin");
  revalidatePath("/payroll");
  revalidatePath("/operations");
  revalidatePath("/operations/close");

  return {
    ok: true,
    yearMonth: rpcResult.year_month ?? input.yearMonth,
    alreadyConfirmed: Boolean(rpcResult.already_confirmed),
    confirmedAt: rpcResult.confirmed_at ?? new Date().toISOString(),
    snapshotCount:
      typeof rpcResult.snapshot_count === "number"
        ? rpcResult.snapshot_count
        : Array.isArray(rpcResult.snapshots)
          ? rpcResult.snapshots.length
          : 0,
  };
}
