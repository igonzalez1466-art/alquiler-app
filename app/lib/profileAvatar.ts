export function profileInitials(name?: string | null) {
  return name?.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0] ?? "").join("").toLocaleUpperCase("pl-PL") || "?";
}

export function profilePhotoUrl(value?: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      url.hostname.endsWith(".public.blob.vercel-storage.com") &&
      /^\/profiles\/[a-f0-9-]+\.webp$/.test(url.pathname) && !url.search && !url.hash ? url.href : null;
  } catch { return null; }
}

