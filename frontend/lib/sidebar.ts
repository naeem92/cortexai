// Cookie holding the desktop sidebar choice ("collapsed" | "expanded"); read by the root layout on the server.
export const SIDEBAR_COOKIE = "cortexai-sidebar";

/** Short model name that fits the collapsed sidebar: "gemini-flash-lite-latest" -> "Flash Lite". */
export function shortModelName(name: string): string {
  return name
    .replace(/^models\//, "")
    .replace(/^gemini-/, "")
    .replace(/-(latest|preview.*|exp.*|\d{3})$/, "")
    .split("-")
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}
