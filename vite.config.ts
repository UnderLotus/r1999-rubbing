import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// base 走相對路徑：GitHub Pages 部署不依賴 repo 名稱。
export default defineConfig({
  plugins: [react()],
  base: "./",
});
