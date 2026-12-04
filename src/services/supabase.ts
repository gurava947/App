import type { SupabaseClient } from "@supabase/supabase-js";

const configuredUrl = import.meta.env.VITE_SUPABASE_URL?.trim().replace(/\/+$/, "") ?? "";
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ?? "";

if (Boolean(configuredUrl) !== Boolean(publishableKey)) {
  throw new Error("Configure both VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.");
}

let supabaseOrigin = "";
if (configuredUrl) {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(configuredUrl);
  } catch {
    throw new Error("VITE_SUPABASE_URL must be an absolute Supabase origin.");
  }
  const isLoopback = ["localhost", "127.0.0.1", "[::1]"].includes(parsedUrl.hostname);
  if (!["http:", "https:"].includes(parsedUrl.protocol) || parsedUrl.origin !== configuredUrl
    || (import.meta.env.PROD && parsedUrl.protocol !== "https:" && !isLoopback)) {
    throw new Error("VITE_SUPABASE_URL must be an origin; production Supabase URLs must use HTTPS.");
  }
  supabaseOrigin = parsedUrl.origin;
}

export const supabaseAuthEnabled = Boolean(supabaseOrigin && publishableKey);
let clientPromise: Promise<SupabaseClient> | null = null;

export function getSupabaseClient(): Promise<SupabaseClient | null> {
  if (!supabaseAuthEnabled) return Promise.resolve(null);
  clientPromise ??= import("@supabase/supabase-js").then(({ createClient }) => createClient(supabaseOrigin, publishableKey, {
    auth: {
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: "pkce",
      persistSession: true,
      storage: window.sessionStorage,
    },
  }));
  return clientPromise;
}
