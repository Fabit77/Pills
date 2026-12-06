import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { safeUnifiedPath } from "@/lib/unified-path";

export async function updateSession(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY;
  const path = request.nextUrl.pathname;
  // OAuth and email callbacks manage their own temporary cookies and session exchange.
  // Running session refresh here can interfere with a new login when an older session exists.
  if (path.startsWith("/auth/")) return NextResponse.next({ request });
  if (!url || !key) {
    if (path === "/" || path.startsWith("/studio")) {
      const target = request.nextUrl.clone();
      target.pathname = "/login";
      return NextResponse.redirect(target);
    }
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });
  const hostname = request.nextUrl.hostname;
  const sharedDomain = hostname === "pills.social" || hostname.endsWith(".pills.social") ? ".pills.social" : undefined;
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() { return request.cookies.getAll(); },
      setAll(cookiesToSet, headersToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, {
          ...options,
          ...(sharedDomain ? { domain: sharedDomain } : {}),
          maxAge: options.maxAge ?? 60 * 60 * 24 * 10,
        }));
        if (headersToSet) Object.entries(headersToSet).forEach(([name, value]) => response.headers.set(name, value));
      },
    },
  });

  const { data, error: claimsError } = await supabase.auth.getClaims();
  if (
    claimsError &&
    ["refresh_token_not_found", "refresh_token_already_used", "session_expired"].includes(claimsError.code ?? "")
  ) {
    const resetUrl = request.nextUrl.clone();
    resetUrl.pathname = "/auth/session-reset";
    resetUrl.search = "";
    resetUrl.searchParams.set("next", `${path}${request.nextUrl.search}`);
    return NextResponse.redirect(resetUrl);
  }
  const claims = data?.claims;
  const signedIn = Boolean(claims);
  let hasUsername = false;
  let accountStatus = "active";
  if (signedIn && typeof claims?.sub === "string") {
    const [{ data: username }, { data: profile }] = await Promise.all([
      supabase.from("public_usernames").select("username").eq("user_id", claims.sub).maybeSingle(),
      supabase.from("profiles").select("account_status").eq("id", claims.sub).maybeSingle(),
    ]);
    hasUsername = Boolean(username?.username);
    accountStatus = profile?.account_status ?? "active";
  }
  if (path === "/") {
    const target = request.nextUrl.clone();
    target.pathname = "/login";
    return NextResponse.redirect(target);
  }

  if (path.startsWith("/studio") && !signedIn) {
    const target = request.nextUrl.clone();
    target.pathname = "/login";
    target.searchParams.set("next", path);
    return NextResponse.redirect(target);
  }

  if (signedIn && accountStatus !== "active" && path !== "/account-restricted" && !path.startsWith("/auth/signout")) {
    const target = request.nextUrl.clone();
    target.pathname = "/account-restricted";
    target.search = `?status=${encodeURIComponent(accountStatus)}`;
    return NextResponse.redirect(target);
  }

  if (path === "/account-restricted" && (!signedIn || accountStatus === "active")) {
    const target = request.nextUrl.clone();
    target.pathname = signedIn ? "/studio" : "/login";
    target.search = "";
    return NextResponse.redirect(target);
  }

  if (path.startsWith("/studio") && signedIn && !hasUsername) {
    const target = request.nextUrl.clone();
    target.pathname = "/onboarding";
    return NextResponse.redirect(target);
  }

  if (path === "/onboarding" && !signedIn) {
    const target = request.nextUrl.clone();
    target.pathname = "/login";
    return NextResponse.redirect(target);
  }

  if (path === "/onboarding" && hasUsername) {
    const target = request.nextUrl.clone();
    const next = safeUnifiedPath(request.nextUrl.searchParams.get("next"));
    const [pathname, search = ""] = next.split("?", 2);
    target.pathname = pathname;
    target.search = search ? `?${search}` : "";
    return NextResponse.redirect(target);
  }

  return response;
}
