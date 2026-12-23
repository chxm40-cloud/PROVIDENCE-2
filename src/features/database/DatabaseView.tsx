import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, Star, Trash2 } from "lucide-react";
import { MenuItem, Popover } from "@/app/Popover";
import { NewButton } from "@/features/templates/TemplateUi";
import { useSubView } from "@/lib/nav";
import { takeStartPage } from "@/lib/windows";
import { Lightbox } from "./Lightbox";
import { nest } from "./nesting";
import { useDb } from "./store";
import type { View } from "./types";
import { useViewData, VIEW_HINT, VIEW_ICON, VIEW_NAME, VIEW_TYPES, ViewBody, ViewTools, type ViewToolsProps } from "./ViewPane";

/** A database rendered through one of its views, with toolbar and page lightbox. */
export function DatabaseView({ databaseId }: { databaseId: string }) {
  const { views, pages } = useDb();
  const dbViews = useMemo(
    () =>
      views
        .filter((v) => v.databaseId === databaseId)
        .sort((a, b) => a.position - b.position),
    [views, databaseId],
  );
  const [viewId, setViewId] = useState<string | null>(null);
  const view =
    dbViews.find((v) => v.id === viewId) ??
    dbViews.find((v) => v.isDefault) ??
    dbViews[0];
  useSubView(`db.${databaseId}.view`, view?.id ?? "", setViewId);
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  // A window opened on a page shows it straight away, once its database has loaded.
  useEffect(() => {
    const id = takeStartPage((pid) => pages.some((p) => p.id === pid && p.databaseId === databaseId));
    if (id) setOpenId(id);
  }, [pages, databaseId]);

  const data = useViewData(databaseId, view, search);
  const { ctx, dbProps, rows, groups } = data;
  // The lightbox steps through pages in the order they are on screen; one in two groups counts once.
  const order = useMemo(() => {
    const nested = view?.type === "table" || view?.type === "list";
    const lists = groups ? groups.map((g) => g.pages) : [rows];
    return [...new Set(lists.flatMap((l) => (nested ? nest(l, pages).map((r) => r.page) : l)).map((p) => p.id))];
  }, [groups, rows, pages, view?.type]);

  if (!view) return null;

  return (
    <div className="dbv">
      <Toolbar
        views={dbViews}
        view={view}
        props={dbProps}
        onView={setViewId}
        search={search}
        onSearch={setSearch}
        newButton={<NewButton databaseId={databaseId} onCreated={setOpenId} />}
      />
      <ViewBody view={view} data={data} search={search} onClearSearch={() => setSearch("")} onOpen={setOpenId} />
      {openId && (
        <Lightbox
          pageId={openId}
          ctx={ctx}
          order={order}
          onNavigate={setOpenId}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
  );
}

interface ToolbarProps extends ViewToolsProps {
  views: View[];
  onView: (id: string) => void;
}

function Toolbar({ views, view, props, onView, ...tools }: ToolbarProps) {
  const { addView, updateView, deleteView } = useDb();
  const addRef = useRef<HTMLButtonElement>(null);
  const [adding, setAdding] = useState(false);
  return (
    <div className="db-toolbar">
      <div className="view-tabs" role="tablist">
        {views.map((v) => (
          <ViewTab
            key={v.id}
            view={v}
            active={v.id === view.id}
            onClick={() => onView(v.id)}
            canDelete={views.length > 1}
            onDelete={() => deleteView(v.id)}
            isDefault={
              views.some((x) => x.isDefault)
                ? !!v.isDefault
                : v.id === views[0]?.id
            }
            onMakeDefault={() =>
              views.forEach(
                (x) =>
                  !!x.isDefault !== (x.id === v.id) &&
                  updateView({ ...x, isDefault: x.id === v.id }),
              )
            }
          />
        ))}
        <button
          ref={addRef}
          className="icon-btn"
          onClick={() => setAdding(true)}
          title="Add a view"
        >
          <Plus size={15} />
        </button>
      </div>

      <ViewTools view={view} props={props} {...tools} />

      <Popover
        anchor={addRef}
        open={adding}
        onClose={() => setAdding(false)}
        width={300}
      >
        {VIEW_TYPES.map((t) => {
          const Icon = VIEW_ICON[t];
          return (
            <MenuItem
              key={t}
              icon={<Icon size={14} />}
              onClick={async () => {
                let v = await addView(view.databaseId, t, VIEW_NAME[t]);
                // A feed already says when each post changed; the date columns would repeat it.
                if (t === "feed") {
                  v = { ...v, hidden: props.filter((p) => p.type === "created_time" || p.type === "last_edited_time").map((p) => p.id) };
                  await updateView(v);
                }
                onView(v.id);
                setAdding(false);
              }}
            >
              {VIEW_NAME[t]} <span className="mono muted view-hint">{VIEW_HINT[t]}</span>
            </MenuItem>
          );
        })}
      </Popover>
    </div>
  );
}

function ViewTab({
  view,
  active,
  onClick,
  canDelete,
  onDelete,
  isDefault,
  onMakeDefault,
}: {
  view: View;
  active: boolean;
  onClick: () => void;
  canDelete: boolean;
  onDelete: () => void;
  isDefault: boolean;
  onMakeDefault: () => void;
}) {
  const updateView = useDb((s) => s.updateView);
  const ref = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false);
  const [name, setName] = useState(view.name);
  const Icon = VIEW_ICON[view.type];
  return (
    <>
      <button
        ref={ref}
        role="tab"
        aria-selected={active}
        className={`view-tab ${active ? "active" : ""}`}
        onClick={() => (active ? setMenu(true) : onClick())}
        title={active ? "View options" : view.name}
      >
        <Icon size={14} /> {view.name}
        {isDefault && (
          <Star size={11} className="view-default" aria-label="Default view" />
        )}
      </button>
      <Popover
        anchor={ref}
        open={menu}
        onClose={() => setMenu(false)}
        width={240}
      >
        <div className="prop-menu-head">
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() =>
              name.trim() && updateView({ ...view, name: name.trim() })
            }
            onKeyDown={(e) =>
              e.key === "Enter" && (e.target as HTMLInputElement).blur()
            }
          />
        </div>
        <MenuItem
          icon={<Star size={14} />}
          onClick={() => {
            setMenu(false);
            if (!isDefault) onMakeDefault();
          }}
        >
          {isDefault ? "Default view" : "Make default view"}
        </MenuItem>
        {canDelete && (
          <MenuItem
            icon={<Trash2 size={14} />}
            danger
            onClick={() => {
              setMenu(false);
              onDelete();
            }}
          >
            Delete view
          </MenuItem>
        )}
      </Popover>
    </>
  );
}
