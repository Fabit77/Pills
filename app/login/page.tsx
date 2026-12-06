"use client";

import { ArrowLeft, ArrowRight, BarChart3, FolderHeart, Grid3X3, Mail, PencilRuler, ShieldCheck, X } from "lucide-react";
import { FormEvent, Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Image from "next/image";
import { PillsLogo } from "@/components/pills-logo";
import { safeUnifiedPath } from "@/lib/unified-path";

type AuthStep = "email" | "code";
const fansCollectionUrl = "/collection";
const fansExploreUrl = "/explore";

export default function LoginPage() {
  return <Suspense fallback={<main className="landing-shell" />}><LoginContent /></Suspense>;
}

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedNext = safeUnifiedPath(
    searchParams.get("next"),
    searchParams.get("access") === "creator" ? "/studio" : "/collection",
  );
  const requestedAccess = searchParams.has("access") || searchParams.has("error") || searchParams.has("next");
  const [next, setNext] = useState(requestedNext);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<AuthStep>("email");
  const [pending, setPending] = useState<"send" | "verify" | null>(null);
  const [message, setMessage] = useState("");
  const [resent, setResent] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [signedIn, setSignedIn] = useState(false);
  const [accessOpen, setAccessOpen] = useState(requestedAccess);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/profile/me", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) return;
        const profile = await response.json();
        if (typeof profile.username !== "string" || controller.signal.aborted) return;
        if (requestedAccess) window.location.replace(requestedNext);
        else setSignedIn(true);
      }).catch(() => undefined);
    return () => controller.abort();
  }, [requestedAccess, requestedNext]);

  useEffect(() => {
    if (!resendAt || step !== "code") return;
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining === 0) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendAt, step]);

  useEffect(() => {
    if (!accessOpen) return;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAccessOpen(false);
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [accessOpen]);

  function openCreatorAccess() {
    if (signedIn) {
      router.push("/studio");
      return;
    }
    setNext("/studio");
    setAccessOpen(true);
  }

  function startResendCountdown() {
    setResendAt(Date.now() + 60_000);
    setSecondsLeft(60);
  }

  async function requestCode() {
    if (pending || (step === "code" && Date.now() < resendAt)) return;
    setPending("send");
    setMessage("");
    setResent(false);
    try {
      const response = await fetch("/auth/email/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const result = await response.json();
      if (response.status === 429 && step === "code") startResendCountdown();
      if (!response.ok) {
        setMessage(result.error || "No pudimos enviar el código.");
        return;
      }
      setEmail(result.email);
      setResent(step === "code");
      setCode("");
      setStep("code");
      startResendCountdown();
    } catch {
      setMessage("No pudimos enviar el código. Intenta nuevamente.");
    } finally {
      setPending(null);
    }
  }

  async function verifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending("verify");
    setMessage("");
    setResent(false);
    try {
      const response = await fetch("/auth/email/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, token: code, next }),
      });
      const result = await response.json();
      if (response.ok && result.authenticated) {
        // Reload with the new session cookie, including when the destination is served by Fans.
        window.location.replace(safeUnifiedPath(result.next, next));
        return;
      }
      setMessage(result.error || "No pudimos verificar el código.");
    } catch {
      setMessage("No pudimos verificar el código. Intenta nuevamente.");
    }
    setPending(null);
  }

  return (
    <main className="landing-shell creator-landing-v2">
      <nav className="creator-v2-nav">
        <a className="landing-brand" href="/login"><PillsLogo /></a>
        <div className="creator-v2-links"><a href={fansExploreUrl}>Explorar</a><a href="/como-funciona">Cómo funciona</a></div>
        <div className="creator-v2-actions">
          <a className="creator-v2-collection" href={fansCollectionUrl}><FolderHeart /><span>Ver colección</span></a>
          <button className="creator-v2-start" type="button" onClick={openCreatorAccess}>Crear una Pill<ArrowRight /></button>
        </div>
      </nav>

      <section className="creator-v2-hero">
        <div className="creator-v2-hero-copy"><h1>Tus<br />experiencias<br /><span>cuentan</span><br />tu historia.</h1><h2>Colecciona, organiza y revive<span>los momentos que te definen.</span></h2><button className="creator-v2-button" type="button" onClick={openCreatorAccess}>Crear una Pill<ArrowRight /></button></div>
        <div className="creator-phone-scene creator-hero-art" aria-label="Perfil de Pills rodeado de coleccionables">
          <Image className="creator-hero-orbit" src="/landing/pills-hero-orbit.png" alt="" width={1600} height={463} priority sizes="(max-width: 760px) 135vw, 75vw" aria-hidden="true" />
          <Image className="creator-hero-phone" src="/landing/pills-fans-hero-transparent.png" alt="Perfil de Roberto en Pills rodeado de sus coleccionables" width={1024} height={1536} priority sizes="(max-width: 760px) 100vw, 58vw" />
        </div>
      </section>

      <section className="creator-how" id="como-funciona"><div className="creator-how-grid"><article><small>01</small><h2>Crea</h2><p>Diseña una Pill para la experiencia que quieres extender.</p><PillImage src="/pills/aysen-futuro-final.webp" alt="Pill de concierto" /></article><article><small>02</small><h2>Distribuye</h2><p>Comparte por QR, enlace o una frase secreta.</p><PillImage src="/pills/campus-on-chain.webp" alt="Pill distribuida" /></article><article><small>03</small><h2>Construye comunidad</h2><p>Cada colección mantiene viva la relación con tu audiencia.</p><PillImage src="/pills/asadao-final.webp" alt="Pill de comunidad" /></article></div></section>

      <section className="creator-identity"><div><h2>Una colección de<br />lo que los define.</h2><p>Tus eventos. Sus recuerdos. Una identidad compartida que puede seguir creciendo mucho después del encuentro.</p><button className="creator-v2-button" type="button" onClick={openCreatorAccess}>Crear una Pill <ArrowRight /></button></div><div className="creator-category-art"><Image src="/landing/pills-categories-transparent.png" alt="Categorías de Deportes, Cultura y Comunidad en Pills" width={598} height={800} sizes="(max-width: 760px) 100vw, 55vw" /></div></section>

      <section className="creator-moments"><div><h2>Lo vivido se<br />vuelve comunidad.</h2><p>Cada Pill conecta personas alrededor de una experiencia real.</p></div><div className="creator-moment-gallery"><PillImage src="/pills/aysen-futuro-final.webp" alt="Momento de evento" /><PillImage src="/pills/asadao-42.webp" alt="Momento compartido" /><PillImage src="/pills/campus-on-chain.webp" alt="Momento de comunidad" /><PillImage src="/pills/asadao-final.webp" alt="Momento coleccionable" /></div></section>

      <section className="creator-studio-showcase" id="studio"><div className="creator-studio-mock"><header><PillsLogo /><span>Creator Studio</span></header><div className="creator-studio-body"><aside><i /><i /><i /><i /></aside><div><span>Mis Pills</span><h3>Creator Studio</h3><div className="creator-studio-tools"><b><PencilRuler />Diseña</b><b><Grid3X3 />Organiza</b><b><BarChart3 />Mide</b></div><div className="creator-studio-pills"><i>+</i><PillImage src="/pills/aysen-futuro-final.webp" alt="Pill" /><PillImage src="/pills/asadao-final.webp" alt="Pill" /><PillImage src="/pills/campus-on-chain.webp" alt="Pill" /></div></div></div></div><div className="creator-studio-copy"><h2>Creator<br />Studio</h2><p>Crea, diseña y organiza tus propias Pills. Trabaja con tu equipo, publícalas y entiende cómo crece cada colección.</p><button type="button" onClick={openCreatorAccess}>Conoce Creator Studio <ArrowRight /></button></div></section>

      <footer className="creator-v2-footer"><div className="creator-v2-footer-brand"><PillsLogo className="creator-footer-logo" /><span>© 2026 Pills. Tus experiencias cuentan tu historia.</span></div><nav><a href={fansExploreUrl}>Explorar</a><a href="/como-funciona">Cómo funciona</a><a href={fansCollectionUrl}>Ver colección</a></nav></footer>

      {accessOpen && <div className="creator-login-backdrop" onMouseDown={() => setAccessOpen(false)}>
        <div className="creator-login-dialog" role="dialog" aria-modal="true" aria-labelledby="creator-login-title" onMouseDown={(event) => event.stopPropagation()}>
          <button className="creator-login-close" type="button" aria-label="Cerrar acceso" onClick={() => setAccessOpen(false)}><X /></button>
          <article className="access-card creator-v2-access-card">
            <span className="access-icon"><Mail /></span>
            <h2 id="creator-login-title">{step === "email" ? "Entra a Pills" : "Revisa tu correo"}</h2>
            <p>{step === "email" ? "Ingresa tu correo para recibir un código de acceso." : <>Enviamos un código a <strong>{email}</strong>.</>}</p>
            {step === "email" ? (
              <form onSubmit={(event) => { event.preventDefault(); void requestCode(); }}>
                <label htmlFor="email">Correo electrónico</label>
                <div className="email-field"><Mail size={17} /><input id="email" type="email" required maxLength={254} disabled={Boolean(pending)} value={email} onChange={(event) => setEmail(event.target.value)} placeholder="tu@correo.com" autoComplete="email" /></div>
                {message && <p className="form-error" role="alert">{message}</p>}
                <button className="primary-button login-submit" disabled={Boolean(pending)}>{pending === "send" ? "Enviando…" : <>Enviar código <ArrowRight size={17} /></>}</button>
              </form>
            ) : (
              <form onSubmit={verifyCode} className="code-form">
                <label htmlFor="code">Código de verificación</label>
                <input className="code-input" id="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,8}" required value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 8))} placeholder="000000" autoFocus />
                {message && <p className="form-error" role="alert">{message}</p>}
                {resent && <p role="status">Enviamos otro código. Usa el del correo más reciente.</p>}
                <button className="primary-button login-submit" disabled={Boolean(pending) || code.length < 6}>{pending === "verify" ? "Verificando…" : <>Verificar y entrar <ArrowRight size={17} /></>}</button>
                <p>Si tarda en llegar, revisa spam o correo no deseado.</p>
                <button type="button" className="back-button" disabled={Boolean(pending) || secondsLeft > 0} onClick={() => void requestCode()}>
                  {pending === "send" ? "Reenviando…" : secondsLeft > 0 ? `Reenviar en ${secondsLeft} s` : "Reenviar código"}
                </button>
                <button type="button" className="back-button" disabled={Boolean(pending)} onClick={() => { setStep("email"); setCode(""); setMessage(""); }}><ArrowLeft size={14} />Cambiar correo</button>
              </form>
            )}
            <div className="security-note"><ShieldCheck /><span>Tu correo siempre es privado.</span></div>
          </article>
        </div>
      </div>}
    </main>
  );
}

function PillImage({ src, alt, className = "" }: { src: string; alt: string; className?: string }) {
  return <span className={`creator-pill-image ${className}`.trim()}><Image src={src} alt={alt} fill sizes="220px" unoptimized /></span>;
}
