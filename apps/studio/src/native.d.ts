import type { CameraControl, DesktopMessage, PhoneMessage } from "@gepetta/protocol";

/**
 * API exposed by the Electron preload script (apps/desktop/src/preload.ts).
 * Absent in the browser. IPC channel names are listed next to each method.
 */
export interface NativeFilmMeta {
  id: string;
  name: string;
  updatedAt: number;
  frameCount: number;
  thumb: string | null;
}

export interface RemoteDevice {
  sessionId: string;
  device: string;
  mode: "live" | "photo";
  connectedAt: number;
}

export interface RemoteServerInfo {
  /** Plain-HTTP landing page (works everywhere; photo mode, setup help). Includes the pairing token. */
  httpUrl: string;
  /** HTTPS page for live mode (needs the local certificate trusted on iPhone). */
  httpsUrl: string;
  /** Local root certificate to install on the phone. */
  caUrl: string;
  addresses: string[];
  /** QR code (data: URL, PNG) for httpUrl. */
  qrDataUrl: string;
}

export type RemoteEvent =
  | { type: "devices"; devices: RemoteDevice[] }
  | { type: "message"; sessionId: string; header: PhoneMessage; payload: Uint8Array | null };

export interface DslrStatus {
  available: boolean;
  /** Why DSLRs cannot be used, when they cannot. */
  reason?: "not-installed" | "unsupported-os";
  /** Spanish help text, e.g. how to install gphoto2. */
  hint?: string;
}

export interface DslrCamera {
  /** gphoto2 port, e.g. "usb:020,005". */
  id: string;
  model: string;
}

export interface DslrCapture {
  /** JPEG for display/editing (camera JPEG, or the preview embedded in the RAW). */
  jpeg: Uint8Array;
  raw: { data: Uint8Array; mime: string; name: string } | null;
}

export type DslrErrorCode = "busy" | "disconnected" | "failed";

export interface YouTubeVideo {
  id: string;
  title: string;
  channel: string;
  /** Seconds (0 when unknown). */
  duration: number;
  /** data: URL of a small picture, when there is one. */
  thumb: string | null;
}

export interface GepettaNative {
  platform: string;
  films: {
    list(): Promise<NativeFilmMeta[]>; // films:list
    load(id: string): Promise<string>; // films:load
    save(id: string, meta: NativeFilmMeta, json: string): Promise<void>; // films:save
    remove(id: string): Promise<void>; // films:remove
    reveal(id: string): Promise<void>; // films:reveal
  };
  assets: {
    has(filmId: string, assetId: string): Promise<boolean>; // assets:has
    put(filmId: string, assetId: string, mime: string, data: ArrayBuffer): Promise<void>; // assets:put
    get(filmId: string, assetId: string): Promise<ArrayBuffer>; // assets:get
  };
  saveFile(defaultName: string, data: ArrayBuffer): Promise<string | null>; // file:save
  fileExists(filePath: string): Promise<boolean>; // file:exists
  /** Shows the file in Finder / Explorer. */
  revealFile(filePath: string): Promise<void>; // file:reveal
  remote: {
    start(): Promise<RemoteServerInfo>; // remote:start
    stop(): Promise<void>; // remote:stop
    /** Links the Android phones on the USB cable and opens the camera page on them; returns their names. Missing before the app restarts after an update. */
    usb?(): Promise<{ info: RemoteServerInfo; phones: string[] }>; // remote:usb
    send(sessionId: string, header: DesktopMessage, payload?: Uint8Array | null): Promise<void>; // remote:send
    /** Event channel remote:event. Returns an unsubscribe function. */
    onEvent(cb: (e: RemoteEvent) => void): () => void;
  };
  dslr: {
    status(): Promise<DslrStatus>; // dslr:status
    detect(): Promise<DslrCamera[]>; // dslr:detect
    /** Starts live view; frames arrive through onFrame. */
    open(id: string): Promise<void>; // dslr:open
    close(id: string): Promise<void>; // dslr:close
    capture(id: string): Promise<DslrCapture>; // dslr:capture
    getControls(id: string): Promise<CameraControl[]>; // dslr:getControls
    /** Applies a setting (or triggers an action) and returns the refreshed controls. */
    setControl(id: string, key: string, value: string): Promise<CameraControl[]>; // dslr:setControl
    /** macOS: stops the system daemon that grabs cameras over USB (PTPCamera). */
    releaseUsb(): Promise<void>; // dslr:releaseUsb
    onFrame(cb: (id: string, jpeg: Uint8Array) => void): () => void; // event dslr:frame
    onError(cb: (id: string, message: string, code: DslrErrorCode) => void): () => void; // event dslr:error
  };
  video: {
    /** Downloads a video file from a link (rejects, with a message to show, when it is not one). */
    download(link: string): Promise<{ name: string; mime: string; data: ArrayBuffer }>; // video:download
    /** Downloads only a stretch (seconds) of the video at a link (newer apps only). */
    downloadSection?(link: string, from: number, to: number): Promise<{ name: string; mime: string; data: ArrayBuffer }>; // video:downloadSection
    /** Bytes, or seconds of the stretch when `unit` is "s". */
    onProgress(cb: (received: number, total: number, unit?: "s") => void): () => void; // event video:progress
    onStatus?(cb: (message: string) => void): () => void; // event video:status
  };
  /** Sound collections kept in this computer (the folder «Sonidos» next to the films). Absent in older desktop parts. */
  sounds?: {
    catalog(): Promise<{ id: string; name: string; sounds: { name: string; files: string[] }[] }[]>; // sounds:catalog
    /** A take of them ("local:<collection>/<file>"). */
    read(file: string): Promise<ArrayBuffer>; // sounds:read
  };
  youtube: {
    /** Videos for a search, or the one of a pasted link. */
    search(query: string): Promise<YouTubeVideo[]>; // youtube:search
    /** Opens the video's YouTube page in the browser. */
    open(id: string, at?: number): Promise<void>; // youtube:open (at: seconds to start from)
    /** A link to watch the video in the app (small, no sound; it expires after a few hours). Missing before the app restarts after an update. */
    preview?(id: string): Promise<string>; // youtube:preview
    /** Downloads a video as a single .mp4 (rejects, with a message to show, when it can't). */
    download(id: string, section?: { from: number; to: number }, part?: "video" | "audio" | "both"): Promise<{ name: string; mime: string; data: ArrayBuffer; sound?: { name: string; mime: string; data: ArrayBuffer } }>; // youtube:download (section: only that stretch, in seconds; part: its picture, its sound, or both in two files)
    /** Bytes, or seconds of the stretch when `unit` is "s". */
    onProgress(cb: (received: number, total: number, unit?: "s") => void): () => void; // event youtube:progress
    /** Progress text while downloading (e.g. the first-time setup step). */
    onStatus(cb: (message: string) => void): () => void; // event youtube:status
  };
  updates: {
    /** Version already downloaded and waiting to install, if any. */
    pending(): Promise<string | null>; // update:pending
    /** Closes the app, installs the downloaded version and opens it again. */
    install(): Promise<void>; // update:install
    onReady(cb: (version: string) => void): () => void; // event update:ready
    /** This app's version, and whether it updates itself (installed on Windows). Missing before the app restarts after an update. */
    info?(): Promise<{ version: string; can: boolean }>; // update:info
    /** Looks for a newer version now; one found starts downloading (see onProgress, onReady). */
    check?(): Promise<{ state: "unsupported" | "latest" | "downloading" | "ready" | "error"; version?: string; message?: string }>; // update:check
    onProgress?(cb: (percent: number) => void): () => void; // event update:progress
    /** The download of a newer version failed. */
    onFailed?(cb: () => void): () => void; // event update:failed
  };
}

declare global {
  interface Window {
    gepetta?: GepettaNative;
  }
}
