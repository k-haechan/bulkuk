import { describe, expect, it } from "vitest";
import {
  calculateEstimatedPayrollForEmployee,
  isEligiblePayrollTarget,
  isMidMonthHireOnMonthlyPay,
  isMidMonthResignationOnMonthlyPay,
  isPayrollMonthConfirmable,
  parseTimestampMicros,
} from "./calc";

describe("payroll calc utilities", () => {
  it("enforces next month 1st 06:00 KST boundary for confirmation", () => {
    // 2026-11 ends at 2026-12-01 06:00 KST == 2026-11-30T21:00:00Z
    expect(
      isPayrollMonthConfirmable("2026-11", new Date("2026-11-30T20:59:59Z")),
    ).toBe(false);
    expect(
      isPayrollMonthConfirmable("2026-11", new Date("2026-11-30T21:00:00Z")),
    ).toBe(true);
  });

  it("calculates hourly payroll with mid-month wage change, break deduction, and single floor rounding", () => {
    const summary = calculateEstimatedPayrollForEmployee({
      yearMonth: "2026-11",
      employmentStartedOn: "2026-10-01",
      terms: [
        {
          effectiveFrom: "2026-10-01",
          payType: "HOURLY",
          hourlyWage: 10000,
          monthlySalary: null,
          roundingUnit: 10,
          defaultBreakMinutes: 0,
        },
        {
          effectiveFrom: "2026-11-15",
          payType: "HOURLY",
          hourlyWage: 12000,
          monthlySalary: null,
          roundingUnit: 10,
          defaultBreakMinutes: 0,
        },
      ],
      attendances: [
        {
          id: "a1",
          businessDate: "2026-11-10",
          clockInAt: "2026-11-10T08:00:00Z",
          clockOutAt: "2026-11-10T12:30:00Z", // 4h30m - 30m break = 4h @ 10,000 = 40,000
          breakMinutes: 30,
          status: "NORMAL",
        },
        {
          id: "a2",
          businessDate: "2026-11-20",
          clockInAt: "2026-11-20T08:00:00Z",
          clockOutAt: "2026-11-20T10:17:00Z", // 2h17m = 137m @ 12,000 = 27,400
          breakMinutes: 0,
          status: "ADJUSTED",
        },
      ],
      adjustmentAmount: -5000,
    });

    expect(summary.basePay).toBe(67400);
    expect(summary.totalPay).toBe(62400);
    expect(summary.adjustedCount).toBe(1);
    expect(summary.workedDays).toBe(2);
  });

  it("handles 0-attendance MONTHLY employees and floors totalPay at 0 on large negative adjustment", () => {
    const summary = calculateEstimatedPayrollForEmployee({
      yearMonth: "2026-11",
      employmentStartedOn: "2026-01-01",
      terms: [
        {
          effectiveFrom: "2026-01-01",
          payType: "MONTHLY",
          hourlyWage: null,
          monthlySalary: 2800000,
          roundingUnit: 10,
          defaultBreakMinutes: 0,
        },
      ],
      attendances: [],
      adjustmentAmount: -3000000,
    });

    expect(summary.payType).toBe("MONTHLY");
    expect(summary.basePay).toBe(2800000);
    expect(summary.totalPay).toBe(0);
    expect(summary.workedDays).toBe(0);
  });

  it("includes mid-month resigned employees as eligible payroll targets", () => {
    expect(
      isEligiblePayrollTarget({
        employmentStartedOn: "2026-01-01",
        employmentEndedOn: "2026-11-12",
        hasQualifyingAttendance: false,
        monthStart: "2026-11-01",
        monthEnd: "2026-11-30",
      }),
    ).toBe(true);
    expect(
      isEligiblePayrollTarget({
        employmentStartedOn: "2026-01-01",
        employmentEndedOn: "2026-10-31",
        hasQualifyingAttendance: false,
        monthStart: "2026-11-01",
        monthEnd: "2026-11-30",
      }),
    ).toBe(false);
  });
});

describe("parseTimestampMicros", () => {
  const base = BigInt(Date.UTC(2026, 10, 10, 8, 0, 0)) * BigInt(1000);

  it("keeps microseconds that Date would truncate to milliseconds", () => {
    expect(parseTimestampMicros("2026-11-10T08:00:00.123456+00:00")).toBe(
      base + BigInt(123456),
    );
    expect(parseTimestampMicros("2026-11-10T08:00:00.123999+00:00")).toBe(
      base + BigInt(123999),
    );
  });

  it("pads the trailing zeros PostgreSQL JSON output omits", () => {
    expect(parseTimestampMicros("2026-11-10T08:00:00.12+00:00")).toBe(
      base + BigInt(120000),
    );
    expect(parseTimestampMicros("2026-11-10T08:00:00+00:00")).toBe(base);
  });

  it("accepts Z, +09:00, +09 and space-separated forms as the same instant", () => {
    const expected = base + BigInt(1);
    expect(parseTimestampMicros("2026-11-10T08:00:00.000001Z")).toBe(expected);
    expect(parseTimestampMicros("2026-11-10T17:00:00.000001+09:00")).toBe(
      expected,
    );
    expect(parseTimestampMicros("2026-11-10 17:00:00.000001+09")).toBe(
      expected,
    );
    expect(parseTimestampMicros("2026-11-10T17:00:00.000001+0900")).toBe(
      expected,
    );
  });

  it("returns null for unparseable input so the attendance counts as 0 seconds", () => {
    expect(parseTimestampMicros("not-a-date")).toBeNull();
    expect(parseTimestampMicros("")).toBeNull();
  });
});

describe("isMidMonthHireOnMonthlyPay", () => {
  it("flags monthly staff whose first working day falls after the 1st", () => {
    for (const employmentStartedOn of ["2026-11-02", "2026-11-16", "2026-11-30"]) {
      expect(
        isMidMonthHireOnMonthlyPay({
          payType: "MONTHLY",
          employmentStartedOn,
          yearMonth: "2026-11",
        }),
      ).toBe(true);
    }
  });

  it("does not flag a full month, other months, a missing start date or hourly staff", () => {
    const cases = [
      { payType: "MONTHLY", employmentStartedOn: "2026-11-01" },
      { payType: "MONTHLY", employmentStartedOn: "2026-10-20" },
      { payType: "MONTHLY", employmentStartedOn: "2026-12-01" },
      { payType: "MONTHLY", employmentStartedOn: null },
      { payType: "HOURLY", employmentStartedOn: "2026-11-16" },
      { payType: null, employmentStartedOn: "2026-11-16" },
    ] as const;
    for (const c of cases) {
      expect(isMidMonthHireOnMonthlyPay({ ...c, yearMonth: "2026-11" })).toBe(
        false,
      );
    }
  });
});

describe("isMidMonthResignationOnMonthlyPay", () => {
  it("flags monthly staff whose last working day falls before the month end", () => {
    expect(
      isMidMonthResignationOnMonthlyPay({
        payType: "MONTHLY",
        employmentEndedOn: "2026-11-01",
        yearMonth: "2026-11",
      }),
    ).toBe(true);
    expect(
      isMidMonthResignationOnMonthlyPay({
        payType: "MONTHLY",
        employmentEndedOn: "2026-11-29",
        yearMonth: "2026-11",
      }),
    ).toBe(true);
  });

  it("does not flag a full month, other months, active staff or hourly staff", () => {
    const cases = [
      { payType: "MONTHLY", employmentEndedOn: "2026-11-30" },
      { payType: "MONTHLY", employmentEndedOn: "2026-12-05" },
      { payType: "MONTHLY", employmentEndedOn: "2026-10-31" },
      { payType: "MONTHLY", employmentEndedOn: null },
      { payType: "HOURLY", employmentEndedOn: "2026-11-10" },
      { payType: null, employmentEndedOn: "2026-11-10" },
    ] as const;
    for (const c of cases) {
      expect(
        isMidMonthResignationOnMonthlyPay({ ...c, yearMonth: "2026-11" }),
      ).toBe(false);
    }
  });
});
