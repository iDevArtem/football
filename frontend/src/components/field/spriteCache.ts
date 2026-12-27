// One slot per kit, model and scale. A release replaces that slot on use
// instead of retaining a full set of large PNGs for every previous build.
const cacheName = "football-field-sprites";
const revision = "X-Field-Revision";

async function read(slot: string, version: string) {
  const cache = await caches.open(cacheName);
  const response = await cache.match(slot);
  if (response?.headers.get(revision) !== version) return;
  return response.blob();
}

async function save(slot: string, version: string, blob: Blob) {
  const cache = await caches.open(cacheName);
  await cache.put(slot, new Response(blob, { headers: { [revision]: version } }));
}

export async function cachedSprite(key: string, version: string | undefined,
  paint: () => Promise<Blob>, decode: (blob: Blob) => Promise<string>) {
  if (!version) return decode(await paint());
  const slot = "/__field-sprites/" + key;
  // A WebView can deny storage or leave an open/read pending. Never gate
  // rendering or PWA activation on cache availability.
  let timer: ReturnType<typeof setTimeout>;
  try {
    const hit = await Promise.race([
      read(slot, version),
      new Promise<undefined>(resolve => { timer = setTimeout(resolve, 100); }),
    ]);
    if (hit) return await decode(hit);
  } catch {
    // Repaint even if a previously saved image can no longer be decoded.
  } finally {
    clearTimeout(timer);
  }
  const blob = await paint();
  const url = await decode(blob);
  void save(slot, version, blob).catch(() => {});
  return url;
}
