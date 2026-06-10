import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // getUserMedia (camera) requires a secure context; localhost counts as secure.
    host: true,
  },
});
