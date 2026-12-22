/** Stored files: what kind they are, and opening them outside PROVIDENCE. */
import { invoke } from "@tauri-apps/api/core";
import { File, FileArchive, FileAudio, FileBox, FileCode, FileImage, FileSpreadsheet, FileText, FileType, FileVideo, Presentation, type LucideIcon } from "lucide-react";
import { isTauri } from "@/lib/backend";
import { uuidv7 } from "@/lib/ids";
import { assetUrl, saveAsset } from "@/lib/records";

/** What a File block and a document in the library both keep about a file. */
export interface StoredFile {
  src: string;
  name: string;
  size: number;
}

/** How the app shows a file; "other" has no preview and opens in its own program. */
export type FileKind = "pdf" | "image" | "text" | "audio" | "video" | "other";

export const extOf = (name: string) => (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? "").toLowerCase();

const KINDS: Record<Exclude<FileKind, "other">, string> = {
  pdf: "pdf",
  image: "png jpg jpeg gif webp bmp svg avif ico",
  text: "txt md csv tsv log json xml yaml yml ini cfg conf toml st scl awl lua py js ts c h cpp cs rs sql gcode nc",
  audio: "mp3 wav ogg m4a flac",
  video: "mp4 webm mov m4v",
};
const KIND_BY_EXT = new Map(Object.entries(KINDS).flatMap(([k, exts]) => exts.split(" ").map((e) => [e, k as FileKind])));
export const kindOf = (name: string): FileKind => KIND_BY_EXT.get(extOf(name)) ?? "other";

const ICONS: [LucideIcon, string][] = [
  [FileType, "pdf"],
  [FileText, "doc docx odt rtf txt md"],
  [FileSpreadsheet, "xls xlsx xlsm ods csv tsv"],
  [Presentation, "ppt pptx odp"],
  [FileArchive, "zip 7z rar tar gz"],
  [FileBox, "step stp stl 3mf iges igs sldprt sldasm slddrw dwg dxf f3d ipt iam"],
  [FileImage, KINDS.image],
  [FileAudio, KINDS.audio],
  [FileVideo, KINDS.video],
];
const ICON_BY_EXT = new Map(ICONS.flatMap(([icon, exts]) => exts.split(" ").map((e) => [e, icon])));
export const fileIcon = (name: string): LucideIcon => ICON_BY_EXT.get(extOf(name)) ?? (kindOf(name) === "text" ? FileCode : File);

export function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

export async function storeFile(f: globalThis.File): Promise<StoredFile> {
  return { src: await saveAsset(f, uuidv7(), true), name: f.name, size: f.size };
}

/** Files stay on the PC they were added on; records about them may come from another one. */
export const MISSING = "This file is not on this PC. Files stay on the PC they were added on.";

export async function readFile(src: string): Promise<Blob> {
  const res = await fetch(assetUrl(src)).catch(() => null);
  if (!res?.ok) throw new Error(MISSING);
  return res.blob();
}

/** Open in the program Windows uses for it, or (`reveal`) show it in its folder. */
export async function openFile(file: Pick<StoredFile, "src">, reveal = false): Promise<void> {
  if (isTauri) return invoke("asset_open", { path: file.src, reveal });
  const url = URL.createObjectURL(await readFile(file.src));
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
