import { describe, expect, it } from "vitest";
import { hasGrantedOpenPermission } from "./open-permission";

describe("hasGrantedOpenPermission (Issue #80)", () => {
  it("크루 일정의 is_open_shift 는 그대로 오픈 권한이다", () => {
    expect(hasGrantedOpenPermission(true, "CREW")).toBe(true);
    expect(hasGrantedOpenPermission(false, "CREW")).toBe(false);
  });

  it("매니저는 출근 체크 후 항상 오픈할 수 있어, 예전에 켜 둔 값이 있어도 따로 받은 권한으로 보지 않는다", () => {
    expect(hasGrantedOpenPermission(true, "MANAGER")).toBe(false);
    expect(hasGrantedOpenPermission(false, "MANAGER")).toBe(false);
  });

  it("사장도 따로 받은 권한으로 보지 않는다", () => {
    expect(hasGrantedOpenPermission(true, "OWNER")).toBe(false);
  });

  it("담당자의 역할을 모르면 저장된 값을 그대로 따른다", () => {
    expect(hasGrantedOpenPermission(true, undefined)).toBe(true);
    expect(hasGrantedOpenPermission(false, undefined)).toBe(false);
  });
});
