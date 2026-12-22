/**
 * The profile page: cover, photo and name on top, what you edited last and all your pages
 * on the left, about / email / role on the right. Opens as a lightbox from the sidebar or
 * a "Created by" value (as a plain section in overlay mode).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { AtSign, Briefcase, Camera, FileText, Image, Search, Text, Trash2 } from "lucide-react";
import { Icon } from "@/app/Icon";
import { Popover } from "@/app/Popover";
import { CoverArt } from "@/features/database/CoverArt";
import { CoverBanner, CoverPicker, coverStyle } from "@/features/database/Cover";
import type { Ctx } from "@/features/database/compute";
import { Lightbox } from "@/features/database/Lightbox";
import { useDb } from "@/features/database/store";
import type { Page } from "@/features/database/types";
import { ago } from "@/features/planning/tracking/model";
import { MyAvatar, toAvatar, updateProfile, useProfile } from "./me";

const FIRST = 12;

export function ProfilePage() {
  const p = useProfile();
  const { databases, properties, pages, loaded, load } = useDb();
  const ctx: Ctx = useMemo(() => ({ databases, properties, pages }), [databases, properties, pages]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [coverOpen, setCoverOpen] = useState(false);
  const [q, setQ] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const coverBtn = useRef<HTMLButtonElement>(null);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!loaded) load();
  }, [loaded, load]);

  const recent = useMemo(() => [...pages].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [pages]);
  const found = q?.trim() ? recent.filter((x) => x.title.toLowerCase().includes(q.trim().toLowerCase())) : recent;
  const shown = all || q?.trim() ? found : found.slice(0, FIRST);
  const name = p.name?.trim();
  const iconOf = (x: Page) => <Icon icon={x.icon ?? databases.find((d) => d.id === x.databaseId)?.icon} fallback={<FileText size="1em" />} />;

  const pickPhoto = async (f?: File) => {
    if (!f) return;
    setError(null);
    try {
      await updateProfile({ avatar: await toAvatar(f) });
    } catch {
      setError("That file isn't a picture this app can read.");
    }
  };

  return (
    <div className="profile">
      {p.cover ? <CoverBanner cover={p.cover} onChange={(cover) => updateProfile({ cover })} /> : <div className="profile-nocover" />}
      <div className="profile-body">
        <div className="profile-head">
          <div className="profile-photo">
            <button onClick={() => file.current?.click()} title={p.avatar ? "Change photo" : "Add a photo"} aria-label={p.avatar ? "Change photo" : "Add a photo"}>
              <MyAvatar size={112} />
              <span className="profile-photo-hint">
                <Camera size={20} />
              </span>
            </button>
            <input
              ref={file}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                void pickPhoto(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>
          <div className="profile-actions">
            {!p.cover && (
              <button ref={coverBtn} className="btn ghost small" onClick={() => setCoverOpen(true)}>
                <Image size={14} /> Add cover
              </button>
            )}
            {p.avatar && (
              <button className="btn ghost small" onClick={() => updateProfile({ avatar: undefined })}>
                <Trash2 size={13} /> Remove photo
              </button>
            )}
          </div>
          <Popover anchor={coverBtn} open={coverOpen} onClose={() => setCoverOpen(false)} width={320}>
            <CoverPicker
              onPick={(cover) => {
                void updateProfile({ cover });
                setCoverOpen(false);
              }}
            />
          </Popover>
          {error && <div className="mono err">{error}</div>}
          <div className="profile-name">
            <input
              key={p.name}
              className="page-title"
              defaultValue={p.name ?? ""}
              size={Math.max(8, (p.name ?? "Your name").length + 1)}
              placeholder="Your name"
              aria-label="Your name"
              maxLength={80}
              onBlur={(e) => e.target.value.trim() !== (p.name ?? "") && updateProfile({ name: e.target.value.trim() || undefined })}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            />
            {name && <span className="profile-you">(You)</span>}
          </div>
        </div>

        <div className="profile-cols">
          <div className="profile-main">
            <div className="profile-label">Recent activity</div>
            <div className="profile-recent card">
              {recent.slice(0, 5).map((x) => (
                <button key={x.id} className="profile-act" onClick={() => setOpenId(x.id)}>
                  <span className="muted">{x.createdAt === x.updatedAt ? "Created" : "Edited"}</span>
                  {iconOf(x)}
                  <span className="profile-act-title">{x.title || "Untitled"}</span>
                  <span className="mono muted">{ago(x.updatedAt)}</span>
                </button>
              ))}
              {loaded && !recent.length && <div className="mono muted">Pages you make or edit show up here.</div>}
            </div>

            <div className="profile-label">
              <span>{name ? `${name}'s pages` : "Your pages"}</span>
              <span className="mono">{pages.length}</span>
              <span className="te-spacer" />
              {q !== null && (
                <input
                  className="input"
                  autoFocus
                  placeholder="Search your pages"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  onBlur={() => !q && setQ(null)}
                />
              )}
              <button className="icon-btn" title="Search your pages" onClick={() => setQ(q === null ? "" : null)}>
                <Search size={14} />
              </button>
            </div>
            <div className="profile-grid">
              {shown.map((x) => (
                <button key={x.id} className="profile-card" data-zoom-origin onClick={() => setOpenId(x.id)}>
                  <span className="profile-card-cover" style={x.cover ? coverStyle(x.cover) : undefined}>
                    {x.cover?.kind === "art" && <CoverArt id={x.cover.value} />}
                  </span>
                  <span className="profile-card-icon">{iconOf(x)}</span>
                  <span className="profile-card-title">{x.title || "Untitled"}</span>
                  <span className="profile-card-foot muted">
                    <MyAvatar size={16} /> {ago(x.updatedAt)}
                  </span>
                </button>
              ))}
            </div>
            {q?.trim() && !found.length && <div className="mono muted">No page matches “{q}”</div>}
            {shown.length < found.length && (
              <button className="btn ghost small" onClick={() => setAll(true)}>
                Show all {found.length}
              </button>
            )}
          </div>

          <div className="profile-side">
            <label>
              <span className="profile-label">
                <Text size={14} /> About
              </span>
              <textarea
                key={p.about}
                className="input"
                rows={3}
                defaultValue={p.about ?? ""}
                placeholder="A line about you"
                maxLength={2000}
                onBlur={(e) => e.target.value.trim() !== (p.about ?? "") && updateProfile({ about: e.target.value.trim() || undefined })}
              />
            </label>
            <SideField icon={<AtSign size={14} />} label="Email" value={p.email} placeholder="you@example.com" onSave={(email) => updateProfile({ email })} />
            <SideField icon={<Briefcase size={14} />} label="Role" value={p.role} placeholder="What you do" onSave={(role) => updateProfile({ role })} />
            <p className="mono muted dev-note">Only on this PC. Your name and photo show wherever a page says who made it.</p>
          </div>
        </div>
      </div>
      {openId && <Lightbox pageId={openId} ctx={ctx} order={shown.map((x) => x.id)} onNavigate={setOpenId} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function SideField({ icon, label, value, placeholder, onSave }: { icon: React.ReactNode; label: string; value?: string; placeholder: string; onSave: (v: string | undefined) => void }) {
  return (
    <label>
      <span className="profile-label">
        {icon} {label}
      </span>
      <input
        key={value}
        className="input"
        defaultValue={value ?? ""}
        placeholder={placeholder}
        maxLength={200}
        onBlur={(e) => e.target.value.trim() !== (value ?? "") && onSave(e.target.value.trim() || undefined)}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      />
    </label>
  );
}
