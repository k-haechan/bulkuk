import { describe, expect, it } from "vitest";
import { formatAvatarInitials } from "./avatar";

describe("formatAvatarInitials", () => {
  it("extracts trailing 2 characters for standard Korean names", () => {
    expect(formatAvatarInitials("김해찬")).toBe("해찬");
    expect(formatAvatarInitials("박민수")).toBe("민수");
  });

  it("strips parenthetical notes before extracting initials", () => {
    expect(formatAvatarInitials("사장님(테스트)")).toBe("장님");
    expect(formatAvatarInitials("매니저(테스트)")).toBe("니저");
    expect(formatAvatarInitials("김해찬 (사장)")).toBe("해찬");
  });

  it("falls back safely for short or parenthetical-only strings", () => {
    expect(formatAvatarInitials("찬")).toBe("찬");
    expect(formatAvatarInitials("(테스트)")).toBe("트)");
    expect(formatAvatarInitials("   ")).toBe("?");
  });
});
