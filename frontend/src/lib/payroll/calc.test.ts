import { describe, expect, it } from "vitest";
import {
  calculateEstimatedPayrollForEmployee,
  isEligiblePayrollTarget,
  isPayrollMonthConfirmable,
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
