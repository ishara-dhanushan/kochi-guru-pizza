// src/utils/r2Paths.ts
export function isManagedR2Key(key: string, prefix: string): boolean {
  return (
    prefix.length > 0 &&
    prefix.endsWith("/") &&
    key.startsWith(prefix) &&
    key.length > prefix.length &&
    key
      .split("/")
      .every(
        (segment) =>
          /^[a-zA-Z0-9_.-]+$/.test(segment) &&
          segment !== "." &&
          segment !== ".."
      )
  );
}

// Compare the exact origin and canonical object URL, not a string prefix.
// Reject traversal, encoded path aliases and URLs for other namespaces.
export function getManagedR2Key(
  url: string,
  origin: string,
  prefix: string
): string | null {
  try {
    const parsed = new URL(url);
    const key = parsed.pathname.slice(1);
    if (
      parsed.origin !== origin ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      url !== `${origin}/${key}` ||
      !isManagedR2Key(key, prefix)
    ) {
      return null;
    }
    return key;
  } catch {
    return null;
  }
}

// Stored references may include a cache-busting query or fragment. They still
// protect the same object from reconciliation, but are not valid delete URLs.
export function getReferencedR2Key(
  url: string,
  origin: string,
  prefix: string
): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.username || parsed.password || parsed.origin !== origin)
      return null;
    return getManagedR2Key(
      `${parsed.origin}${parsed.pathname}`,
      origin,
      prefix
    );
  } catch {
    return null;
  }
}
