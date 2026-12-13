import type { UserRole } from "@/types/auth";

/**
 * 이 근무 일정이 담당자에게 "오픈 권한"을 따로 준 것인지.
 *
 * `shifts.is_open_shift` 는 크루에게 그 영업일 오픈을 허용하는 값이다. 매니저·사장은 이 값과
 * 무관하게 오픈할 수 있으므로, 예전 화면에서 매니저 일정에 켜 둔 값이 남아 있어도 화면에는
 * `오픈 권한`으로 표시하지 않는다. 담당자 역할을 모르면 저장된 값을 따른다. (GitHub Issue #80)
 */
export function hasGrantedOpenPermission(
  isOpenShift: boolean,
  assigneeRole: UserRole | undefined,
): boolean {
  return isOpenShift && assigneeRole !== "MANAGER" && assigneeRole !== "OWNER";
}
