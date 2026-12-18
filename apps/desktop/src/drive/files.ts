/**
 * The few things the app does with Google Drive's files (REST, v3): folders
 * by name inside one another, and files put, listed, read and taken out. All
 * within the scope drive.file: only what the app itself made is ever seen.
 */
const API = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const FOLDER = "application/vnd.google-apps.folder";

export interface DriveFile {
  id: string;
  name: string;
  /** A folder, not a file. */
  folder: boolean;
  /** Bytes (files only). */
  size: number;
  /** Google's checksum of its content (files only). */
  md5: string | null;
  /** When it was last changed (ms since the epoch). */
  modified: number;
}

export class DriveError extends Error {
  constructor(
    readonly status: number,
    detail: string,
  ) {
    super(`Drive ${status}: ${detail}`);
  }
  /** Out of room in the account's Drive. */
  get full(): boolean {
    return this.status === 403 && /storageQuotaExceeded/.test(this.message);
  }
}

type Raw = { id: string; name: string; mimeType: string; size?: string; md5Checksum?: string; modifiedTime?: string };
const FIELDS = "id,name,mimeType,size,md5Checksum,modifiedTime";
const file = (r: Raw): DriveFile => ({ id: r.id, name: r.name, folder: r.mimeType === FOLDER, size: Number(r.size ?? 0), md5: r.md5Checksum ?? null, modified: r.modifiedTime ? Date.parse(r.modifiedTime) : 0 });
/** A name inside a Drive query. */
const quoted = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

export class Drive {
  /** `token`: an access token that works now (see auth's `fresh`). */
  constructor(
    private token: () => Promise<string>,
    private doFetch: typeof fetch = fetch,
  ) {}

  private async call(url: string, init: RequestInit = {}): Promise<Response> {
    const res = await this.doFetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${await this.token()}` } });
    if (!res.ok) throw new DriveError(res.status, (await res.text().catch(() => "")).slice(0, 300));
    return res;
  }

  /** What is in a folder ("root": the top of the Drive), not counting what is in the bin. */
  async list(parent: string): Promise<DriveFile[]> {
    const out: DriveFile[] = [];
    let page: string | undefined;
    do {
      const q = new URLSearchParams({ q: `${quoted(parent)} in parents and trashed = false`, fields: `nextPageToken,files(${FIELDS})`, pageSize: "1000", ...(page && { pageToken: page }) });
      const json = (await (await this.call(`${API}?${q}`)).json()) as { files?: Raw[]; nextPageToken?: string };
      out.push(...(json.files ?? []).map(file));
      page = json.nextPageToken;
    } while (page);
    return out;
  }

  /** The folder of that name in `parent`, made when it is not there. */
  async folder(parent: string, name: string): Promise<DriveFile> {
    const q = new URLSearchParams({ q: `${quoted(parent)} in parents and name = ${quoted(name)} and mimeType = '${FOLDER}' and trashed = false`, fields: `files(${FIELDS})` });
    const found = ((await (await this.call(`${API}?${q}`)).json()) as { files?: Raw[] }).files?.[0];
    if (found) return file(found);
    const res = await this.call(`${API}?fields=${FIELDS}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, mimeType: FOLDER, parents: [parent] }) });
    return file((await res.json()) as Raw);
  }

  /** Puts a file in `parent`, or new content in the one that is there (`id`). */
  async put(parent: string, name: string, mime: string, data: Uint8Array, id?: string): Promise<DriveFile> {
    const boundary = `gepetta${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
    const meta = JSON.stringify(id ? { name } : { name, parents: [parent] });
    const head = `--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\ncontent-type: ${mime}\r\n\r\n`;
    const body = Buffer.concat([Buffer.from(head, "utf8"), Buffer.from(data.buffer, data.byteOffset, data.byteLength), Buffer.from(`\r\n--${boundary}--`, "utf8")]);
    const res = await this.call(`${UPLOAD}${id ? `/${id}` : ""}?uploadType=multipart&fields=${FIELDS}`, { method: id ? "PATCH" : "POST", headers: { "content-type": `multipart/related; boundary=${boundary}` }, body });
    return file((await res.json()) as Raw);
  }

  async read(id: string): Promise<Uint8Array> {
    return new Uint8Array(await (await this.call(`${API}/${id}?alt=media`)).arrayBuffer());
  }

  /** To the Drive's bin (where it stays some days), not gone for good. */
  async bin(id: string): Promise<void> {
    await this.call(`${API}/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ trashed: true }) });
  }
}
