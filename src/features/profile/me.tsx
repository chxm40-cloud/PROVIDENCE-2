/**
 * The user's own profile (Settings → `profile`): the name and photo behind "Created by",
 * and behind any Person whose name matches it.
 */
import { CircleUser } from "lucide-react";
import { useApp } from "@/lib/store";
import type { Profile } from "@/lib/types";

const EMPTY: Profile = {};
export const useProfile = (): Profile => useApp((s) => s.settings.profile) ?? EMPTY;

/** The user's name outside React (sorting, filters, formulas). */
export const myName = () => useApp.getState().settings.profile?.name?.trim() || "Me";

export function updateProfile(patch: Partial<Profile>) {
  const { settings, update } = useApp.getState();
  return update("profile", { ...settings.profile, ...patch });
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

/** The photo, else the initials, else a person icon. */
export function MyAvatar({ size = 18 }: { size?: number }) {
  const p = useProfile();
  const style = { width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.4)) };
  if (p.avatar) return <img className="avatar photo" src={p.avatar} alt="" style={style} />;
  if (p.name?.trim()) return <span className="avatar" style={style}>{initials(p.name.trim())}</span>;
  return <CircleUser size={size} strokeWidth={1.6} />;
}

/** Someone's name with their photo (the user's own) or initials. */
export function PersonTag({ name }: { name?: string }) {
  const mine = useProfile().name?.trim();
  const me = name === undefined || (!!mine && name.trim().toLowerCase() === mine.toLowerCase());
  return (
    <span className="person">
      {me ? <MyAvatar /> : <span className="avatar">{initials(name)}</span>}
      {name ?? (mine || "Me")}
    </span>
  );
}

/** A picked picture → a 256 px square JPEG data URL, cropped around the middle. */
export async function toAvatar(file: File): Promise<string> {
  const img = await createImageBitmap(file);
  const side = Math.min(img.width, img.height);
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, 256, 256);
  g.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 256, 256);
  img.close();
  return c.toDataURL("image/jpeg", 0.88);
}
