import path from "path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const apiTarget = process.env.DOCKFLARE_API_TARGET ?? "http://localhost:8088";
const wsTarget = apiTarget.replace(/^http/, "ws");
const devBasicAuth = process.env.DOCKFLARE_DEV_BASIC_AUTH;
const proxyHeaders = devBasicAuth
  ? { Authorization: `Basic ${Buffer.from(devBasicAuth, "utf-8").toString("base64")}` }
  : undefined;

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    host: "0.0.0.0",
    port: 5173,
    proxy: {
      "/api": {
        target: apiTarget,
        changeOrigin: true,
        headers: proxyHeaders,
      },
      "/ws": {
        target: wsTarget,
        ws: true,
        headers: proxyHeaders,
      },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: true,
  },
});
