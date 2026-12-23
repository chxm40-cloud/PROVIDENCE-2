import { useMemo, useState } from "react";
import { Database as DatabaseIcon, Repeat } from "lucide-react";
import { Icon } from "@/app/Icon";
import { linkedTitle, linkedView, startFrom } from "@/features/database/linked";
import { useViewData, VIEW_ICON, VIEW_NAME, VIEW_TYPES, ViewBody, ViewTools } from "@/features/database/ViewPane";
import { useDb } from "@/features/database/store";
import type { View, ViewType } from "@/features/database/types";
import { NewButton } from "@/features/templates/TemplateUi";
import { useEditing } from "../editing";
import { useCanvas, type Block } from "../store";

interface Props {
  block: Block;
  onOpenPage: (id: string) => void;
}

/** A view of Projects, Pages or the Library on a canvas, with its own filters and layout. */
export function DatabaseBlock({ block, onOpenPage }: Props) {
  const view = useMemo(() => linkedView(block), [block]);
  const known = useDb((s) => s.databases.some((d) => d.id === view?.databaseId));
  const [picking, setPicking] = useState(false);
  if (!view || !known || picking) return <Picker block={block} onDone={() => setPicking(false)} />;
  return <Linked key={view.databaseId} block={block} view={view} onOpenPage={onOpenPage} onRepick={() => setPicking(true)} />;
}

function Picker({ block, onDone }: { block: Block; onDone: () => void }) {
  const { databases, views, loaded } = useDb();
  const setData = useCanvas((s) => s.setData);
  const pick = (v: View) => {
    setData(block.id, { title: undefined, ...startFrom(v) });
    onDone();
  };
  return (
    <div className="blk-pad page-pick">
      <div className="menu-hint mono">Start from a view. Changes here don't touch the original.</div>
      <div className="menu-scroll">
        {loaded && databases.length === 0 && <div className="menu-hint mono">Nothing to show yet. Open Projects or Pages once first.</div>}
        {[...databases]
          .sort((a, b) => a.position - b.position)
          .map((d) => (
            <div key={d.id}>
              <div className="menu-label">{d.name}</div>
              {views
                .filter((v) => v.databaseId === d.id)
                .sort((a, b) => a.position - b.position)
                .map((v) => {
                  const ViewIcon = VIEW_ICON[v.type];
                  return (
                    <button key={v.id} className="menu-item" onClick={() => pick(v)}>
                      <span className="mi-icon">
                        <ViewIcon size={14} />
                      </span>
                      <span className="mi-label">{v.name}</span>
                    </button>
                  );
                })}
            </div>
          ))}
      </div>
    </div>
  );
}

function Linked({ block, view, onOpenPage, onRepick }: { block: Block; view: View; onOpenPage: (id: string) => void; onRepick: () => void }) {
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useEditing(block.id);
  const setData = useCanvas((s) => s.setData);
  const updateView = useDb((s) => s.updateView);
  const data = useViewData(view.databaseId, view, search);
  const icon = data.ctx.databases.find((d) => d.id === view.databaseId)?.icon;
  const title = linkedTitle(block, data.ctx);

  return (
    <div className="dbv ldb">
      <div className="ldb-head">
        <span className="ldb-icon">
          <Icon icon={icon} fallback={<DatabaseIcon size={14} />} />
        </span>
        {editing ? (
          <input
            className="input ldb-name"
            aria-label="Block title"
            placeholder={linkedTitle({ ...block, data: { ...block.data, title: undefined } }, data.ctx)}
            value={String(block.data.title ?? "")}
            onChange={(e) => setData(block.id, { title: e.target.value || undefined }, true)}
          />
        ) : (
          <span className="ldb-title">{title}</span>
        )}
        <span className="mono muted">{data.rows.length}</span>
        <span className="te-spacer" />
        <span className="ldb-new">
          <NewButton databaseId={view.databaseId} onCreated={onOpenPage} />
        </span>
      </div>
      {editing && (
        <div className="ldb-tools">
          <select className="input" aria-label="Layout" value={view.type} onChange={(e) => updateView({ ...view, type: e.target.value as ViewType })}>
            {VIEW_TYPES.map((t) => (
              <option key={t} value={t}>
                {VIEW_NAME[t]}
              </option>
            ))}
          </select>
          <ViewTools view={view} props={data.dbProps} search={search} onSearch={setSearch} />
          <span className="te-spacer" />
          <button className="btn ghost small" onClick={onRepick} title="Show another database or start from another view">
            <Repeat size={12} /> Change
          </button>
          <button className="btn small" onClick={() => setEditing(false)}>
            Done
          </button>
        </div>
      )}
      <ViewBody view={view} data={data} search={search} onClearSearch={() => setSearch("")} onOpen={onOpenPage} />
    </div>
  );
}
