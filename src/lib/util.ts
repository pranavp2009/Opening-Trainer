export function timeAgo(isoStr: string | null | undefined): string {
  if (!isoStr) return "Never";
  const d = new Date(isoStr).getTime();
  const s = Math.round((Date.now() - d) / 1000);
  if (s < 45) return "Just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.round(h / 24);
  if (days === 1) return "Yesterday";
  if (days < 30) return `${days} days ago`;
  return new Date(isoStr).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export function formatDate(isoStr: string | null | undefined): string {
  if (!isoStr) return "—";
  return new Date(isoStr).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function plural(n: number, word: string, pluralWord = word + "s") {
  return `${n.toLocaleString()} ${n === 1 ? word : pluralWord}`;
}

export function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

export function downloadText(filename: string, text: string) {
  const blob = new Blob([text], { type: "application/x-chess-pgn;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ------------------------------------------------------- local preferences

export type BoardTheme = "slate" | "walnut" | "forest";
export const BOARD_THEMES: Record<BoardTheme, { light: string; dark: string; name: string }> = {
  slate: { light: "#dfe4ec", dark: "#7b8ca8", name: "Slate" },
  walnut: { light: "#ecd9b9", dark: "#a97a55", name: "Walnut" },
  forest: { light: "#e6ead2", dark: "#6f9468", name: "Forest" },
};

export function getPref<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(`ot:${key}`);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}
export function setPref(key: string, value: unknown) {
  try {
    localStorage.setItem(`ot:${key}`, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}
