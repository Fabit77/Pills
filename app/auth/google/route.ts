import { NextResponse } from "next/server";
import { getSiteUrl } from "@/lib/site-url";
import { safeUnifiedPath } from "@/lib/unified-path";

export function GET(request: Request) {
  const next = safeUnifiedPath(new URL(request.url).searchParams.get("next"));
  const login = new URL("/login", getSiteUrl(request));
  login.searchParams.set("next", next);
  return NextResponse.redirect(login, { headers: { "Cache-Control": "no-store" } });
}
