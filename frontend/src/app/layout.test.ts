import { describe, expect, it } from "vitest";
import { metadata, viewport } from "./layout";

describe("홈 화면 앱(PWA) 상태바 설정", () => {
  it("iOS가 헤더 위에 흐림을 덮지 않도록 black-translucent를 쓰지 않는다", () => {
    expect(metadata.appleWebApp).toMatchObject({
      capable: true,
      statusBarStyle: "default",
    });
  });

  it("상태바 바탕색과 하단 안전 영역을 위한 설정은 유지한다", () => {
    expect(viewport.themeColor).toBe("#151715");
    expect(viewport.viewportFit).toBe("cover");
  });
});
