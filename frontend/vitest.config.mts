import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // 화면 컴포넌트 테스트(*.test.tsx)는 파일 첫 줄의
    // `// @vitest-environment jsdom` 으로 DOM 환경을 따로 켠다.
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
  },
});
