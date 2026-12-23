import { defineConfig } from "vite";

export default defineConfig(({ mode }) => ({
  server: {
    port: 5182,
    strictPort: true,
    proxy: { "/api": process.env.EGGHERO_DEV_API || (mode === "qa" ? "http://127.0.0.1:8003" : "http://127.0.0.1:8002") },
  },
}));
