import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  // Sous-dossier de publication (GitHub Pages : /nom-du-depot/). Local : racine.
  base: process.env.BASE_PATH ?? "/",
  plugins: [react()],
  test: { environment: "node" },
} as any);
