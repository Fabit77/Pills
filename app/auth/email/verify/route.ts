import { after, NextResponse } from "next/server";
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
    if (error?.status === 429) {
      return NextResponse.json({ error: "Hubo demasiados intentos. Espera un momento y vuelve a intentarlo." }, { status: 429 });
    }
    const user = data.user;
    if (error || !user || !data.session) {
      return NextResponse.json({ error: "El código no es válido o ya expiró." }, { status: 400 });
    }

    after(async () => {
      try {
        await ensurePrivyWallet(user);
      } catch (error) {
        console.error("Privy wallet provisioning failed after email login", {
          type: error instanceof Error ? error.name : "unknown",
        });
      }
    });

    // The Studio route checks for a username. Collectors can continue with the verified session.
    const next = safeUnifiedPath(requestedNext, "/collection");
    return NextResponse.json({ authenticated: true, next }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "No pudimos verificar el código." }, { status: 503 });
  }
}
