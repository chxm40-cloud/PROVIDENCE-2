import { useEffect, useRef, useState } from "react";
import { ChevronDown, FileText, LayoutTemplate, Plus, Trash2 } from "lucide-react";
import { Popover } from "@/app/Popover";
import { Icon } from "@/app/Icon";
import { askConfirm } from "@/app/Confirm";
import type { Page } from "@/features/database/types";
import { useTemplates, type Template } from "./store";

/** The database's "New" button, with a menu of templates beside it. */
export function NewButton({ databaseId, onCreated }: { databaseId: string; onCreated: (pageId: string) => void }) {
  const { loaded, load, forDb, createFrom, remove } = useTemplates();
  useTemplates((s) => s.saved); // re-render when templates change
  const anchor = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!loaded) load();
  }, [loaded, load]);
  const templates = forDb(databaseId);
  const make = async (t: Template | null) => {
    setOpen(false);
    onCreated((await createFrom(databaseId, t)).id);
  };
  return (
    <div className="split-btn" ref={anchor}>
      <button className="btn primary" onClick={() => make(null)}>
        <Plus size={14} /> New
      </button>
      <button className="btn primary split-caret" title="New from a template" aria-label="New from a template" onClick={() => setOpen((o) => !o)}>
        <ChevronDown size={14} />
      </button>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={280} align="end">
        <button className="menu-item" onClick={() => make(null)}>
          <span className="mi-icon">
            <FileText size={14} />
          </span>
          <span className="mi-label">Empty page</span>
        </button>
        <div className="menu-sep" />
        <div className="menu-hint mono">Templates</div>
        {templates.map((t) => (
          <div key={t.id} className="tpl-row">
            <button className="menu-item" onClick={() => make(t)}>
              <span className="mi-icon">
                <Icon icon={t.data.icon} fallback={<LayoutTemplate size={14} />} />
              </span>
              <span className="mi-label">{t.data.name}</span>
              {t.builtin && <span className="mono muted tpl-tag">starter</span>}
            </button>
            {!t.builtin && (
              <button
                className="icon-btn tiny tpl-del"
                title="Delete template"
                onClick={async () => {
                  if (await askConfirm({ title: `Delete the template “${t.data.name}”?`, body: "Pages made from it stay as they are." })) remove(t.id);
                }}
              >
                <Trash2 size={12} />
              </button>
            )}
          </div>
        ))}
        <div className="menu-hint mono tpl-help">Save any page as a template with the template button at the top of the page.</div>
      </Popover>
    </div>
  );
}

/** Lightbox header button: save the open page (canvas included) as a template. */
export function SaveTemplateButton({ page }: { page: Page }) {
  const saveFromPage = useTemplates((s) => s.saveFromPage);
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [saved, setSaved] = useState(false);
  const save = async () => {
    await saveFromPage(page, name);
    setSaved(true);
    setTimeout(() => {
      setOpen(false);
      setSaved(false);
    }, 900);
  };
  return (
    <>
      <button
        ref={btn}
        className="icon-btn"
        title="Save as template"
        onClick={() => {
          setName(page.title || "");
          setOpen(true);
        }}
      >
        <LayoutTemplate size={15} />
      </button>
      <Popover anchor={btn} open={open} onClose={() => setOpen(false)} width={280} align="end">
        <div className="tpl-save">
          <div className="menu-hint mono">Save as template</div>
          <input
            className="input"
            autoFocus
            placeholder="Template name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save()}
          />
          <p className="tpl-note">Copies the icon, cover, properties and everything on the canvas. New pages pick it from the arrow next to New.</p>
          <button className="btn primary small" onClick={save} disabled={saved}>
            {saved ? "Saved" : "Save template"}
          </button>
        </div>
      </Popover>
    </>
  );
}
