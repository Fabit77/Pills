import { readFile } from "node:fs/promises";
import postgres from "postgres";
import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { loadFabitArchive } from "./poap-archive-source.mjs";

const [manifestPath, option, ...rest] = process.argv.slice(2);
if (!manifestPath || rest.length || (option && option !== "--apply")) {
  throw new Error("Uso: node --env-file=.env.local scripts/import-fabit-poaps.mjs <inventario.json|--archive> [--apply]");
}

function id(value) {
  if (typeof value !== "string" || !/^[1-9][0-9]*$/.test(value)) throw new Error("Identificador POAP inválido.");
  return value;
}

function date(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Usa la fecha original en formato AAAA-MM-DD.");
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw new Error("Fecha original inválida.");
  return value;
}

const { inventory, photos, unavailablePhotos } = manifestPath === "--archive"
  ? await loadFabitArchive()
  : { inventory: JSON.parse(await readFile(manifestPath, "utf8")), photos: [], unavailablePhotos: 0 };
if (!Array.isArray(inventory) || !inventory.length) throw new Error("El inventario debe contener al menos un POAP.");
const poaps = inventory.map((entry) => {
  if (typeof entry?.name !== "string" || !entry.name.trim() || entry.name.trim().length > 200) throw new Error("Nombre POAP inválido.");
  if (entry.description != null && typeof entry.description !== "string") throw new Error("Descripción POAP inválida.");
  const artwork = entry.artwork_url == null ? null : new URL(entry.artwork_url);
  if (artwork && (artwork.protocol !== "https:" || artwork.username || artwork.password)) throw new Error("URL de imagen inválida.");
  return {
    poap_token_id: id(entry.poap_token_id),
    poap_drop_id: entry.poap_drop_id == null ? null : id(entry.poap_drop_id),
    name: entry.name.trim(),
    description: entry.description ?? null,
    original_date: date(entry.original_date),
    artwork_url: artwork?.href ?? null,
  };
});
if (new Set(poaps.map((poap) => poap.poap_token_id)).size !== poaps.length) throw new Error("Hay Token IDs repetidos en el inventario.");

const connection = process.env.POSTGRES_URL_NON_POOLING || process.env.POSTGRES_URL;
if (!connection) throw new Error("Configura la conexión de Supabase.");
const sql = postgres(connection, { max: 1, connect_timeout: 10 });
try {
  const accounts = await sql`
    select u.id from auth.users u
    join public.public_usernames p on p.user_id = u.id
    where p.username = 'fabit' and lower(u.email) = 'fabiobuscio97@gmail.com'
      and u.email_confirmed_at is not null and u.deleted_at is null
  `;
  if (accounts.length !== 1) throw new Error("No se pudo confirmar la cuenta propietaria de @fabit.");
  const ownerId = accounts[0].id;
  const dates = poaps.map((poap) => poap.original_date).sort();
  if (option !== "--apply") {
    console.log(JSON.stringify({ modo: "vista previa", perfil: "@fabit", poaps: poaps.length, portadas: poaps.filter((poap) => poap.artwork_url).length, fotos: photos.length, unavailablePhotos, desde: dates[0], hasta: dates.at(-1) }));
  } else {
    const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
    if (!url || !key) throw new Error("Faltan credenciales de almacenamiento de Supabase.");
    const storage = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
      .storage.from("private-poap-archive");
    const mimeExtensions = new Map([
      ["image/jpeg", "jpg"], ["image/png", "png"], ["image/webp", "webp"],
      ["image/gif", "gif"], ["image/avif", "avif"],
    ]);
    const failures = [];
    const copies = new Map();
    async function copyImage(source) {
      if (!source) return null;
      if (!copies.has(source)) copies.set(source, (async () => {
        const imageUrl = new URL(source);
        if (imageUrl.origin !== "https://media.poap.in") throw new Error("Origen de imagen no archivado.");
        const response = await fetch(imageUrl, { redirect: "error", signal: AbortSignal.timeout(30000) });
        if (!response.ok || !response.body) throw new Error(`Descarga HTTP ${response.status}`);
        const mime = response.headers.get("content-type")?.split(";")[0];
        const extension = mimeExtensions.get(mime);
        if (!extension) throw new Error("Formato de imagen no admitido.");
        const buffer = Buffer.from(await response.arrayBuffer());
        if (!buffer.length || buffer.length > 10485760) throw new Error("Tamaño de imagen fuera de límite.");
        const digest = createHash("sha256").update(buffer).digest("hex");
        const expected = imageUrl.pathname.match(/\/sha256\/[a-f0-9]{2}\/([a-f0-9]{64})\./)?.[1];
        if (expected && expected !== digest) throw new Error("La imagen no coincide con el hash del archivo.");
        const path = `${ownerId}/${digest}.${extension}`;
        const { error } = await storage.upload(path, buffer, { contentType: mime, upsert: false });
        if (error && !/already exists|duplicate/i.test(error.message) && error.statusCode !== "409") throw new Error(error.message);
        return path;
      })());
      return copies.get(source);
    }
    async function preserve(source, label) {
      try {
        return await copyImage(source);
      } catch (error) {
        failures.push({ label, error: error.message });
        return null;
      }
    }

    const ordered = [...poaps.map((poap) => ({ poap })), ...photos.map((photo) => ({ photo }))];
    let cursor = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (cursor < ordered.length) {
        const { poap, photo } = ordered[cursor++];
        if (poap) poap.artwork_path = await preserve(poap.artwork_url, `POAP ${poap.poap_token_id}`);
        else photo.storage_path = await preserve(photo.url, `Foto ${photo.source_media_id}`);
      }
    }));
    if (poaps.every((poap) => !poap.artwork_path)) throw new Error("Ninguna portada pudo copiarse. Revisa el acceso a Storage antes de importar.");
    const summary = await sql.begin(async (tx) => {
      const rows = await tx`
        insert into public.private_poap_archive ${tx(poaps.map((poap) => ({ ...poap, owner_id: ownerId })))}
        on conflict (owner_id, poap_token_id) do update
          set artwork_path = coalesce(excluded.artwork_path, private_poap_archive.artwork_path)
        returning id, poap_token_id, poap_drop_id, artwork_path
      `;
      const byDrop = new Map();
      for (const row of rows) {
        const matches = byDrop.get(row.poap_drop_id) ?? [];
        matches.push(row.id);
        byDrop.set(row.poap_drop_id, matches);
      }
      const attachments = photos.filter((photo) => photo.storage_path).flatMap((photo) =>
        [...new Set(photo.drop_ids.flatMap((drop) => byDrop.get(String(drop)) ?? []))].map((archiveId) => ({
          archive_id: archiveId,
          source_media_id: photo.source_media_id,
          description: photo.description,
          photographed_at: photo.photographed_at,
          storage_path: photo.storage_path,
        })),
      );
      if (attachments.length) await tx`
        insert into public.private_poap_photos ${tx(attachments)}
        on conflict (archive_id, source_media_id) do nothing
      `;
      return {
        perfil: "@fabit",
        guardados: rows.length,
        portadas: rows.filter((row) => row.artwork_path).length,
        fotos: photos.filter((photo) => photo.storage_path).length,
        asociaciones: attachments.length,
        unavailablePhotos,
        failures: failures.length,
        muestras: failures.slice(0, 8),
      };
    });
    console.log(JSON.stringify(summary));
  }
} finally {
  await sql.end();
}
