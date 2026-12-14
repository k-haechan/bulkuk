import { describe, expect, it } from "vitest";
import { toKstIsoString } from "./format";

describe("toKstIsoString", () => {
  it("rewrites a timestamp as Korean wall-clock time with a +09:00 offset", () => {
    expect(toKstIsoString("2026-12-14T08:02:00+00:00")).toBe("2026-12-14T17:02:00+09:00");
    expect(toKstIsoString("2026-12-14T08:02:00Z")).toBe("2026-12-14T17:02:00+09:00");
    // 이미 다른 시간대로 적힌 값도 같은 순간을 가리킨다.
    expect(toKstIsoString("2026-12-14T17:02:00+09:00")).toBe("2026-12-14T17:02:00+09:00");
  });

  it("rolls the date over and drops sub-second digits (PostgREST sends microseconds)", () => {
    expect(toKstIsoString("2026-12-31T15:30:45.123456+00:00")).toBe(
      "2027-01-01T00:30:45+09:00",
    );
  });

  it("returns null for a value that is not a timestamp", () => {
    expect(toKstIsoString("not a time")).toBeNull();
    expect(toKstIsoString("")).toBeNull();
  });
});
