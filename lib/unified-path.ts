const unifiedRoots = ["/collection", "/explore", "/profile", "/collect", "/claim", "/studio"];

export function safeUnifiedPath(value: string | null | undefined, fallback = "/studio") {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return fallback;
  const pathname = value.split(/[?#]/, 1)[0];
  return unifiedRoots.some((root) => pathname === root || pathname.startsWith(`${root}/`)) ? value : fallback;
}
