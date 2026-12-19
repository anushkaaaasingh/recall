import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * In development the browser talks only to Vite (localhost:5173), which proxies
 * /api to the API. Cookies are therefore first-party, exactly as in production,
 * where the hosting platform rewrites /api to the API service (decision D4).
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": {
        target: process.env.API_PROXY_TARGET ?? "http://localhost:4000",
        // Keep the browser's Origin header so the API's CSRF check sees the real origin.
        changeOrigin: false,
      },
    },
  },
});
