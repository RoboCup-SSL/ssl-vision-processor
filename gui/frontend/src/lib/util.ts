// Small helpers shared by the config modules.

// o without key, as a new object (vision.yml edits replace, never mutate).
export function without<T>(
  o: Record<string, T> | undefined,
  key: string,
): Record<string, T> {
  return Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => k !== key));
}

// JSON with object keys sorted, so the same settings fingerprint the same
// whatever order the host or a preset happened to list them in.
export function stableJSON(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
            a.localeCompare(b),
          ),
        )
      : v,
  );
}
