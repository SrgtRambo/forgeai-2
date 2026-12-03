// Plain-language text for any piece of an AI draft, so nested objects never show as [object Object] or raw JSON.
type Obj = Record<string, unknown>;
const LABEL_KEYS = ["header", "name", "label", "title", "cell", "sheet", "day", "platform"];

function label(o: Obj): string {
  for (const k of LABEL_KEYS) if (typeof o[k] === "string" && o[k]) return o[k] as string;
  return "";
}

export function readable(v: unknown, depth = 0): string {
  if (v === null || v === undefined) return "";
  if (typeof v !== "object") return String(v);
  if (depth > 3) return "…";
  if (Array.isArray(v)) {
    if (v.every((x) => x === null || typeof x !== "object")) return v.map((x) => String(x ?? "")).join(", ");
    return v.map((x) => `• ${readable(x, depth + 1)}`).join("\n");
  }
  const o = v as Obj;
  const head = label(o);
  const rest = Object.entries(o)
    .filter(([k, x]) => !(head && LABEL_KEYS.includes(k) && x === head) && x !== null && x !== undefined && x !== "")
    .map(([k, x]) => {
      if (x && typeof x === "object") {
        if (Array.isArray(x) && x.every((y) => y === null || typeof y !== "object")) return `${k}: ${x.join(", ")}`;
        if (!Array.isArray(x) && Object.values(x).every((y) => y === null || typeof y !== "object")) return `${k}: ${Object.entries(x).map(([a, b]) => `${a} ${String(b ?? "")}`).join(", ")}`;
        return `${k}:\n${readable(x, depth + 1).replace(/^/gm, "   ")}`;
      }
      return `${k}: ${String(x)}`;
    });
  // a short {header, type} pair reads as "Header (type)"
  if (head && rest.length === 1 && /^type: /.test(rest[0]!)) return `${head} (${rest[0]!.slice(6)})`;
  return [head, ...rest].filter(Boolean).join(head && rest.every((r) => !r.includes("\n")) ? " · " : "\n");
}
