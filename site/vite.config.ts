import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Node can't resolve gsap/ScrollTrigger by itself when it prerenders.
  ssr: { noExternal: ["gsap"] },
  // The sprites and the screenshot live in design/ and docs/.
  server: { fs: { allow: [".."] } },
});
