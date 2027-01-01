import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  clearScreen: false,
  // The second page is what the daemon gives to phones and guests.
  build: { rollupOptions: { input: ["index.html", "mobile.html"] } },
  server: { port: 1420, strictPort: true, fs: { allow: [".."] }, watch: { ignored: ["**/src-tauri/**"] } },
});
