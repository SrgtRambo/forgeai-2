// Plain-language text for any piece of an AI draft, so nested objects never show as [object Object] or raw JSON.
type Obj = Record<string, unknown>;
const LABEL_KEYS = ["header", "name", "label", "title", "cell", "sheet", "day", "platform"];

/** Turn a machine key into words an owner can read: dueDate → "Due date", total_cost → "Total cost". */
export function humanizeKey(k: string): string {
  const words = k
    .replace(/_/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
  if (words.length === 0) return k;
  words[0] = words[0]!.charAt(0).toUpperCase() + words[0]!.slice(1);
  return words.join(" ");
}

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
      const label = humanizeKey(k);
      if (x && typeof x === "object") {
        if (Array.isArray(x) && x.every((y) => y === null || typeof y !== "object")) return `${label}: ${x.join(", ")}`;
        if (!Array.isArray(x) && Object.values(x).every((y) => y === null || typeof y !== "object")) return `${label}: ${Object.entries(x).map(([a, b]) => `${humanizeKey(a)} ${String(b ?? "")}`).join(", ")}`;
        return `${label}:\n${readable(x, depth + 1).replace(/^/gm, "   ")}`;
      }
      return `${label}: ${String(x)}`;
    });
  // a short {header, type} pair reads as "Header (type)"
  if (head && rest.length === 1 && /^type: /.test(rest[0]!)) return `${head} (${rest[0]!.slice(6)})`;
  return [head, ...rest].filter(Boolean).join(head && rest.every((r) => !r.includes("\n")) ? " · " : "\n");
}
