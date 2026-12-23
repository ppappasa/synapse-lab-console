import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  base: "/console/",
  // Two pages share one bundle: the console and the signup page the server serves at /signup.
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        signup: fileURLToPath(new URL("./signup.html", import.meta.url)),
      },
    },
  },
  plugins: [react(), tailwindcss()],
  // The shadcn/ui parts import each other as `@/components/ui/...`.
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/testing/setup.ts"],
  },
});
