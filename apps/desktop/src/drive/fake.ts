import { createHash } from "node:crypto";

/**
 * A Google Drive that lives in memory and answers the calls `Drive` makes:
 * for tests, and to work on the syncing without an account.
 */
interface Item {
  id: string;
  name: string;
  mimeType: string;
  parents: string[];
  trashed: boolean;
  data: Uint8Array;
  modifiedTime: string;
}

const FOLDER = "application/vnd.google-apps.folder";

export function fakeDrive(): { fetch: typeof fetch; items: Map<string, Item>; calls: string[] } {
  const items = new Map<string, Item>();
  const calls: string[] = [];
  let next = 1;
  let clock = Date.UTC(2026, 0, 1);
  const raw = (i: Item) => ({ id: i.id, name: i.name, mimeType: i.mimeType, modifiedTime: i.modifiedTime, ...(i.mimeType !== FOLDER && { size: String(i.data.byteLength), md5Checksum: createHash("md5").update(i.data).digest("hex") }) });
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const stamp = () => new Date((clock += 1000)).toISOString();
  const unquote = (s: string) => s.replace(/\\(['\\])/g, "$1");

  const doFetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input);
    const method = init.method ?? "GET";
    calls.push(`${method} ${url.pathname}`);
    if (!(init.headers as Record<string, string> | undefined)?.authorization?.startsWith("Bearer ")) return json({ error: "unauthorized" }, 401);
    const id = url.pathname.split("/files/")[1];
    if (url.pathname.startsWith("/upload/")) {
      const body = Buffer.from(init.body as Uint8Array);
      const boundary = /boundary=(.+)$/.exec((init.headers as Record<string, string>)["content-type"]!)![1]!;
      const parts = body.toString("latin1").split(`--${boundary}`);
      const meta = JSON.parse(Buffer.from(parts[1]!.split("\r\n\r\n")[1]!.replace(/\r\n$/, ""), "latin1").toString("utf8")) as { name: string; parents?: string[] };
      const head = parts[2]!.split("\r\n\r\n")[0]!;
      const start = body.indexOf("\r\n\r\n", body.indexOf(`--${boundary}`, 10)) + 4;
      const data = new Uint8Array(body.subarray(start, body.lastIndexOf(`\r\n--${boundary}--`)));
      const mimeType = /content-type: (.+)/i.exec(head)![1]!.trim();
      if (id) {
        const item = items.get(id);
        if (!item) return json({ error: "notFound" }, 404);
        Object.assign(item, { name: meta.name, data, mimeType, modifiedTime: stamp() });
        return json(raw(item));
      }
      const item: Item = { id: `f${next++}`, name: meta.name, mimeType, parents: meta.parents ?? ["root"], trashed: false, data, modifiedTime: stamp() };
      items.set(item.id, item);
      return json(raw(item));
    }
    if (id && method === "GET") {
      const item = items.get(id);
      return item && !item.trashed ? new Response(Buffer.from(item.data)) : json({ error: "notFound" }, 404);
    }
    if (id && method === "PATCH") {
      const item = items.get(id);
      if (!item) return json({ error: "notFound" }, 404);
      Object.assign(item, JSON.parse(String(init.body)));
      return json(raw(item));
    }
    if (method === "POST") {
      const meta = JSON.parse(String(init.body)) as { name: string; mimeType: string; parents: string[] };
      const item: Item = { id: `f${next++}`, ...meta, trashed: false, data: new Uint8Array(), modifiedTime: stamp() };
      items.set(item.id, item);
      return json(raw(item));
    }
    // A listing: the only queries `Drive` makes.
    const q = url.searchParams.get("q") ?? "";
    const parent = unquote(/^'((?:[^'\\]|\\.)*)' in parents/.exec(q)?.[1] ?? "");
    const name = /name = '((?:[^'\\]|\\.)*)'/.exec(q)?.[1];
    const found = [...items.values()].filter((i) => !i.trashed && i.parents.includes(parent) && (name === undefined || i.name === unquote(name)) && (!q.includes("mimeType =") || i.mimeType === FOLDER));
    return json({ files: found.map(raw) });
  };
  return { fetch: doFetch as unknown as typeof fetch, items, calls };
}
