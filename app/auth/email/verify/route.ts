import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { ensurePrivyWallet } from "@/lib/privy/server";
import { safeUnifiedPath } from "@/lib/unified-path";

export async function POST(request: Request) {
  try {
    const { email, token, next: requestedNext } = await request.json();
    if (typeof email !== "string" || typeof token !== "string" || !/^\d{6,8}$/.test(token)) {
      return NextResponse.json({ error: "Ingresa el código de 6 u 8 dígitos." }, { status: 400 });
    }

    const supabase = await createClient();
    const { data, error } = await supabase.auth.verifyOtp({
      email: email.trim().toLowerCase(),
      token,
      type: "email",
    });
    if (error || !data.user) {
      return NextResponse.json({ error: "El código no es válido o ya expiró." }, { status: 400 });
    }

    try {
      await ensurePrivyWallet(data.user);
    } catch (walletError) {
      console.error("Privy wallet provisioning failed after email login", walletError);
    }

    const { data: publicProfile } = await supabase
      .from("public_usernames")
      .select("username")
      .eq("user_id", data.user.id)
      .maybeSingle();

    const next = safeUnifiedPath(typeof requestedNext === "string" ? requestedNext : null);
    return NextResponse.json({ authenticated: true, next: publicProfile?.username ? next : `/onboarding?next=${encodeURIComponent(next)}` });
  } catch {
    return NextResponse.json({ error: "No pudimos verificar el código." }, { status: 503 });
  }
}
