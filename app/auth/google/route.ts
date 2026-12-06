import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSiteUrl } from "@/lib/site-url";
import {
  clearHostOnlySupabaseSessionCookies,
  clearSupabaseSessionCookies,
} from "@/lib/supabase/clear-session-cookies";

export async function GET(request: Request) {
  try {
    const origin = getSiteUrl(request);
    const requestUrl = new URL(request.url);
    if (requestUrl.origin !== origin) {
      const canonicalLogin = new URL("/auth/google", origin);
      canonicalLogin.search = requestUrl.search;
      return NextResponse.redirect(canonicalLogin);
    }
    if (requestUrl.searchParams.get("session_reset") !== "domain") {
      await clearHostOnlySupabaseSessionCookies();
      const resetUrl = new URL("/auth/google", origin);
      resetUrl.search = requestUrl.search;
      resetUrl.searchParams.set("session_reset", "domain");
      const resetResponse = NextResponse.redirect(resetUrl);
      resetResponse.headers.set("Cache-Control", "no-store");
      return resetResponse;
    }
    await clearSupabaseSessionCookies();
    const next = requestUrl.searchParams.get("next");
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
    const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY;
    if (!supabaseUrl || !supabaseKey) throw new Error("Missing Supabase configuration");

    const settingsResponse = await fetch(`${supabaseUrl}/auth/v1/settings`, {
      headers: { apikey: supabaseKey },
      cache: "no-store",
    });
    const settings = await settingsResponse.json();
    if (!settings?.external?.google) {
      return NextResponse.redirect(new URL("/login?error=google_unavailable", request.url));
    }

    const supabase = await createClient();
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${origin}/auth/callback${next ? `?next=${encodeURIComponent(next)}` : ""}`,
        queryParams: { access_type: "offline", prompt: "select_account" },
      },
    });
    if (error || !data.url) throw error ?? new Error("No OAuth URL");
    const response = NextResponse.redirect(data.url);
    response.cookies.set("pills_auth_surface", "creator", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 10,
    });
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    console.error("Google OAuth initialization failed", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.redirect(new URL("/login?error=google_unavailable", request.url));
  }
}
