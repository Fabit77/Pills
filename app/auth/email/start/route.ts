import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  try {
    const { email } = await request.json();
    if (typeof email !== "string" || !email.includes("@") || email.length > 254) {
      return NextResponse.json({ error: "Ingresa un correo válido." }, { status: 400 });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const supabase = await createClient();
    const { error } = await supabase.auth.signInWithOtp({
      email: normalizedEmail,
      options: { shouldCreateUser: true },
    });

    if (error) {
      const rateLimited = error.status === 429 || error.message.toLowerCase().includes("rate limit");
      const unavailable = (error.status ?? 0) >= 500 || error.code === "email_address_not_authorized";
      console.warn("Pills email code request failed", { status: error.status, code: error.code });
      return NextResponse.json(
        rateLimited
          ? { error: "Hay un límite temporal de envíos. Espera al menos un minuto antes de pedir otro código.", code: "email_rate_limit" }
          : { error: unavailable ? "El envío de códigos no está disponible en este momento. Intenta más tarde." : "No pudimos enviar el código. Revisa el correo e inténtalo nuevamente." },
        { status: rateLimited ? 429 : unavailable ? 503 : 400 },
      );
    }
    return NextResponse.json({ sent: true, email: normalizedEmail });
  } catch (error) {
    const message = error instanceof Error && error.message.includes("Missing Supabase")
      ? "Supabase todavía no está conectado a este entorno."
      : "No pudimos enviar el código. Inténtalo nuevamente.";
    return NextResponse.json({ error: message }, { status: 503 });
  }
}
