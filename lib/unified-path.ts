const unifiedRoots = ["/collection", "/explore", "/profile", "/collect", "/claim", "/studio"];

export function safeUnifiedPath(value: unknown, fallback = "/studio") {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || /[\\\s]/.test(value)) return fallback;
  const url = new URL(value, "https://pills.social");
  const allowed = unifiedRoots.some((root) => url.pathname === root || url.pathname.startsWith(`${root}/`));
  return allowed ? `${url.pathname}${url.search}${url.hash}` : fallback;
}
