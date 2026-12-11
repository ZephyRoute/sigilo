import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    target: "es2022",
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("snarkjs") || id.includes("ffjavascript") || id.includes("wasmcurves") || id.includes("circom_runtime")) return "snarkjs";
          if (id.includes("@stellar/stellar-sdk")) return "stellar-sdk";
          if (id.includes("react")) return "react-vendor";
          return undefined;
        },
      },
    },
  },
});
