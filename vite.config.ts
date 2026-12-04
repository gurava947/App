import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const apiTarget = process.env.INCHAT_API_TARGET ?? "http://127.0.0.1:3005";
  const apiOrigin = env.VITE_API_ORIGIN?.trim();
  const supabaseUrl = env.VITE_SUPABASE_URL?.trim();
  const supabaseKey = env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
  const isVercelBuild = process.env.VERCEL === "1";

  if (isVercelBuild && !apiOrigin) {
    throw new Error("Set VITE_API_ORIGIN to the HTTPS origin of the persistent INChat API before deploying the Vercel frontend.");
  }
  if (Boolean(supabaseUrl) !== Boolean(supabaseKey)) {
    throw new Error("Configure both VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.");
  }
  if (isVercelBuild && (!supabaseUrl || !supabaseKey)) {
    throw new Error("Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY before deploying the Vercel frontend.");
  }
  if (supabaseUrl) {
    let parsedSupabaseUrl: URL;
    try {
      parsedSupabaseUrl = new URL(supabaseUrl.replace(/\/+$/, ""));
    } catch {
      throw new Error("VITE_SUPABASE_URL must be an absolute origin.");
    }
    if (parsedSupabaseUrl.origin !== supabaseUrl.replace(/\/+$/, "")
      || (isVercelBuild && parsedSupabaseUrl.protocol !== "https:")) {
      throw new Error("VITE_SUPABASE_URL must be an origin; Vercel deployments require HTTPS.");
    }
  }
  if (apiOrigin) {
    const normalizedOrigin = apiOrigin.replace(/\/+$/, "");
    let parsedOrigin: URL;
    try {
      parsedOrigin = new URL(normalizedOrigin);
    } catch {
      throw new Error("VITE_API_ORIGIN must be an absolute API origin.");
    }
    if (parsedOrigin.origin !== normalizedOrigin || (isVercelBuild && parsedOrigin.protocol !== "https:")) {
      throw new Error("VITE_API_ORIGIN must be an origin without a path; Vercel deployments require HTTPS.");
    }
  }

  return {
    plugins: [react()],
    server: {
      proxy: {
        "/api": { target: apiTarget, changeOrigin: false },
        "/socket.io": { target: apiTarget, changeOrigin: false, ws: true },
      },
    },
  };
});
