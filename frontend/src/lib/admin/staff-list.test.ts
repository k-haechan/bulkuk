import { describe, expect, it } from "vitest";
import { assembleAdminStaffList } from "./staff-list";

const okEmpty = { data: [], error: null };

describe("assembleAdminStaffList", () => {
  it("returns ok:false when ANY of the 4 queries fails instead of falling back to empty arrays", () => {
    const dbErr = { data: null, error: { message: "query timeout" } };
    const nowMs = Date.parse("2026-12-03T12:00:00Z");

    expect(
      assembleAdminStaffList(
        {
          profilesRes: dbErr,
          payProfilesRes: okEmpty,
          payTermsRes: okEmpty,
          invitesRes: okEmpty,
        },
        nowMs,
      ).ok,
    ).toBe(false);

    expect(
      assembleAdminStaffList(
        {
          profilesRes: okEmpty,
          payProfilesRes: dbErr,
          payTermsRes: okEmpty,
          invitesRes: okEmpty,
        },
        nowMs,
      ).ok,
    ).toBe(false);

    expect(
      assembleAdminStaffList(
        {
          profilesRes: okEmpty,
          payProfilesRes: okEmpty,
          payTermsRes: dbErr,
          invitesRes: okEmpty,
        },
        nowMs,
      ).ok,
    ).toBe(false);

    expect(
      assembleAdminStaffList(
        {
          profilesRes: okEmpty,
          payProfilesRes: okEmpty,
          payTermsRes: okEmpty,
          invitesRes: dbErr,
        },
        nowMs,
      ).ok,
    ).toBe(false);
  });

  it("returns ok:true with empty array only when all 4 queries succeed with 0 rows", () => {
    const res = assembleAdminStaffList(
      {
        profilesRes: okEmpty,
        payProfilesRes: okEmpty,
        payTermsRes: okEmpty,
        invitesRes: okEmpty,
      },
      Date.parse("2026-12-03T12:00:00Z"),
    );

    expect(res).toEqual({ ok: true, staff: [] });
  });

  it("omits pay rows for OWNER and attaches latest pay term & active invite for staff", () => {
    const nowMs = Date.parse("2026-12-03T12:00:00Z");
    const res = assembleAdminStaffList(
      {
        profilesRes: {
          data: [
            {
              id: "p-crew",
              name: "김크루",
              role: "CREW",
              is_active: true,
              auth_user_id: null,
              created_at: "2026-12-02T00:00:00Z",
            },
            {
              id: "p-owner",
              name: "사장님",
              role: "OWNER",
              is_active: true,
              auth_user_id: "auth-owner",
              created_at: "2026-12-01T00:00:00Z",
            },
          ],
          error: null,
        },
        payProfilesRes: {
          data: [
            {
              profile_id: "p-crew",
              employment_started_on: "2026-12-01",
              employment_ended_on: null,
              phone: null,
              bank_account: null,
            },
          ],
          error: null,
        },
        payTermsRes: {
          data: [
            {
              profile_id: "p-crew",
              effective_from: "2026-12-01",
              pay_type: "HOURLY",
              hourly_wage: 12000,
              monthly_salary: null,
              rounding_unit: 10,
              default_break_minutes: 0,
            },
          ],
          error: null,
        },
        invitesRes: {
          data: [
            {
              profile_id: "p-crew",
              code: "ZX98YQ",
              expires_at: "2026-12-06T12:00:00Z",
              used_at: null,
              created_at: "2026-12-03T00:00:00Z",
            },
          ],
          error: null,
        },
      },
      nowMs,
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.staff.map((s) => s.id)).toEqual(["p-owner", "p-crew"]);
      expect(res.staff[0]?.payTerm).toBeNull();
      expect(res.staff[1]?.payTerm?.hourlyWage).toBe(12000);
      expect(res.staff[1]?.upcomingPayTerm).toBeNull();
      expect(res.staff[1]?.activeInvite?.code).toBe("ZX98YQ");
    }
  });

  it("selects effective_from <= businessDate as current pay term and keeps future raises separate", () => {
    const nowMs = Date.parse("2026-12-03T12:00:00Z");
    const res = assembleAdminStaffList(
      {
        profilesRes: {
          data: [
            {
              id: "p-crew-raise",
              name: "기존크루",
              role: "CREW",
              is_active: true,
              auth_user_id: "auth-1",
              created_at: "2026-11-01T00:00:00Z",
            },
            {
              id: "p-crew-future",
              name: "입사예정크루",
              role: "CREW",
              is_active: true,
              auth_user_id: null,
              created_at: "2026-12-03T00:00:00Z",
            },
          ],
          error: null,
        },
        payProfilesRes: {
          data: [
            {
              profile_id: "p-crew-raise",
              employment_started_on: "2026-11-01",
              employment_ended_on: null,
              phone: null,
              bank_account: null,
            },
            {
              profile_id: "p-crew-future",
              employment_started_on: "2026-12-10",
              employment_ended_on: null,
              phone: null,
              bank_account: null,
            },
          ],
          error: null,
        },
        payTermsRes: {
          data: [
            // Ordered DESC just like the DB query — future raise appears first!
            {
              profile_id: "p-crew-raise",
              effective_from: "2027-01-01",
              pay_type: "HOURLY",
              hourly_wage: 13500,
              monthly_salary: null,
              rounding_unit: 10,
              default_break_minutes: 0,
            },
            {
              profile_id: "p-crew-raise",
              effective_from: "2026-12-01",
              pay_type: "HOURLY",
              hourly_wage: 12000,
              monthly_salary: null,
              rounding_unit: 10,
              default_break_minutes: 0,
            },
            {
              profile_id: "p-crew-raise",
              effective_from: "2026-11-01",
              pay_type: "HOURLY",
              hourly_wage: 11000,
              monthly_salary: null,
              rounding_unit: 10,
              default_break_minutes: 0,
            },
            {
              profile_id: "p-crew-future",
              effective_from: "2026-12-10",
              pay_type: "HOURLY",
              hourly_wage: 12500,
              monthly_salary: null,
              rounding_unit: 10,
              default_break_minutes: 0,
            },
          ],
          error: null,
        },
        invitesRes: okEmpty,
      },
      nowMs,
      "2026-12-03",
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      const existing = res.staff.find((s) => s.id === "p-crew-raise");
      const futureHire = res.staff.find((s) => s.id === "p-crew-future");

      expect(existing?.payTerm?.effectiveFrom).toBe("2026-12-01");
      expect(existing?.payTerm?.hourlyWage).toBe(12000);
      expect(existing?.upcomingPayTerm?.effectiveFrom).toBe("2027-01-01");
      expect(existing?.upcomingPayTerm?.hourlyWage).toBe(13500);

      expect(futureHire?.payTerm).toBeNull();
      expect(futureHire?.upcomingPayTerm?.effectiveFrom).toBe("2026-12-10");
      expect(futureHire?.upcomingPayTerm?.hourlyWage).toBe(12500);
    }
  });
});
