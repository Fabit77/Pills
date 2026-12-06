const base = "https://poap.in";
const wallet = "0x77e2e22055b915ba0244933e8459ba73f0571883";

async function* pages(path) {
  const url = new URL(path, base);
  const seen = new Set();
  for (;;) {
    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error(`Archivo POAP HTTP ${response.status}`);
    const page = await response.json();
    if (!Array.isArray(page.items)) throw new Error("El archivo devolvió una respuesta inesperada.");
    yield page;
    const cursor = page.nextCursor;
    if (!cursor) return;
    if (typeof cursor !== "string" || seen.has(cursor)) throw new Error("El archivo repitió una página.");
    seen.add(cursor);
    url.searchParams.set("cursor", cursor);
  }
}

async function getHoldings() {
  const inventory = [];
  for await (const page of pages(`/api/owners/${wallet}/export/holdings`)) {
    if (page.address?.toLowerCase() !== wallet) throw new Error("El archivo devolvió otra wallet.");
    const drops = new Map(page.drops.map((drop) => [drop.dropId, drop]));
    for (const item of page.items) {
      const drop = drops.get(item.dropId);
      if (!drop?.startDate || !drop.title) throw new Error(`Faltan datos originales del POAP ${item.poapId}.`);
      inventory.push({
        poap_token_id: String(item.poapId),
        poap_drop_id: String(item.dropId),
        name: drop.title,
        description: drop.description || null,
        original_date: drop.startDate.slice(0, 10),
        artwork_url: drop.imageUrl,
      });
    }
  }
  return inventory;
}

async function getMoments(kind) {
  const moments = [];
  for await (const page of pages(`/api/moments/${kind}/${wallet}/export?limit=48`)) moments.push(...page.items);
  return moments;
}

export async function loadFabitArchive() {
  const [inventory, authored, tagged] = await Promise.all([getHoldings(), getMoments("authors"), getMoments("tags")]);
  const drops = new Set(inventory.map((poap) => Number(poap.poap_drop_id)));
  const photos = new Map();
  const moments = new Map([...authored, ...tagged].map((moment) => [moment.momentId, moment]));
  let unavailablePhotos = 0;
  for (const moment of moments.values()) {
    const dropIds = moment.dropIds.filter((drop) => drops.has(drop));
    if (!dropIds.length) continue;
    for (const media of moment.media) {
      if (media.kind !== "image") continue;
      if (!media.url) {
        unavailablePhotos++;
        continue;
      }
      const previous = photos.get(media.mediaId);
      photos.set(media.mediaId, {
        source_media_id: media.mediaId,
        description: moment.description || null,
        photographed_at: moment.createdOn || null,
        url: media.url,
        drop_ids: [...new Set([...(previous?.drop_ids ?? []), ...dropIds])],
      });
    }
  }
  return { inventory, photos: [...photos.values()], unavailablePhotos };
}
