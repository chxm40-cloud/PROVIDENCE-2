import { useMemo, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { compileNumeric } from "@/lib/math";
import { useCanvas, type Block } from "../store";
import { useVars } from "../signals";
import { fmtNum } from "./live";

export const TABLE_INIT = () => ({
  header: true,
  rows: [
    ["Dimension", "Value", "Unit"],
    ["Length", "120", "mm"],
    ["Area", "= a * 2", "mm²"],
  ],
});

/** A cell starting with "=" is a math.js expression over the canvas variables. */
const isFormula = (s: string) => s.trimStart().startsWith("=");

/**
 * A simple table for dimensions and values. Click a cell to edit it; Tab and Enter move
 * on. Cells that start with "=" show the result of the expression after it, so
 * `= a * 2` follows the slider `a` and `= plc1_temp` a PLC tag.
 */
export function TableBlock({ block, canvasId }: { block: Block; canvasId: string }) {
  const setData = useCanvas((s) => s.setData);
  const rows = (Array.isArray(block.data.rows) ? block.data.rows : TABLE_INIT().rows) as string[][];
  const header = block.data.header !== false;
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const vars = useVars(canvasId);
  const [editing, setEditing] = useState<string | null>(null);

  const compiled = useMemo(() => {
    const m = new Map<string, ReturnType<typeof compileNumeric>>();
    rows.forEach((r) => r.forEach((c) => isFormula(c ?? "") && !m.has(c) && m.set(c, compileNumeric(c.trimStart().slice(1)))));
    return m;
  }, [rows]);

  const shown = (raw: string) => {
    if (!isFormula(raw)) return { text: raw };
    const fn = compiled.get(raw);
    if (!fn) return { text: "" };
    if ("error" in fn) return { text: "error", error: fn.error };
    try {
      const v = fn(vars);
      return { text: Number.isInteger(v) ? String(v) : fmtNum(v), num: true };
    } catch (e) {
      return { text: "error", error: (e as Error).message.replace(/^Undefined symbol /, "unknown: ") };
    }
  };

  const save = (next: string[][], debounce = false) => setData(block.id, { rows: next }, debounce);
  const setCell = (r: number, c: number, v: string) => {
    const next = rows.map((row) => [...row]);
    while (next[r].length < cols) next[r].push("");
    next[r][c] = v;
    save(next, true);
  };
  const addRow = () => save([...rows, Array(cols).fill("")]);
  const addCol = () => save(rows.map((r) => [...r, ...Array(cols - r.length + 1).fill("")]));
  const delRow = () => rows.length > 1 && save(rows.slice(0, -1));
  const delCol = () => cols > 1 && save(rows.map((r) => r.slice(0, cols - 1)));

  const focusCell = (r: number, c: number) => {
    if (r >= rows.length) return;
    setEditing(`${r}:${c}`);
  };

  return (
    <div className="blk-pad table-block">
      <div className="tb-scroll">
        <table className="tb">
          <tbody>
            {rows.map((row, r) => (
              <tr key={r} className={header && r === 0 ? "tb-head" : ""}>
                {Array.from({ length: cols }, (_, c) => {
                  const raw = row[c] ?? "";
                  const key = `${r}:${c}`;
                  if (editing === key)
                    return (
                      <td key={c} className="tb-edit">
                        <input
                          autoFocus
                          defaultValue={raw}
                          aria-label={`Row ${r + 1}, column ${c + 1}`}
                          onBlur={(e) => {
                            if (e.target.value !== raw) setCell(r, c, e.target.value);
                            setEditing((k) => (k === key ? null : k));
                          }}
                          onKeyDown={(e) => {
                            const t = e.currentTarget;
                            if (e.key === "Escape") {
                              t.value = raw;
                              t.blur();
                            } else if (e.key === "Enter") {
                              e.preventDefault();
                              t.blur();
                              focusCell(r + 1, c);
                            } else if (e.key === "Tab") {
                              e.preventDefault();
                              t.blur();
                              const n = r * cols + c + (e.shiftKey ? -1 : 1);
                              if (n >= 0) focusCell(Math.floor(n / cols), n % cols);
                            }
                          }}
                        />
                      </td>
                    );
                  const s = shown(raw);
                  return (
                    <td
                      key={c}
                      className={`${s.num ? "tb-num" : ""} ${s.error ? "tb-err" : ""} ${isFormula(raw) ? "tb-fx" : ""}`}
                      title={s.error ?? (isFormula(raw) ? raw : undefined)}
                      onClick={() => setEditing(key)}
                    >
                      {s.text || "\u00a0"}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="tb-tools">
        <button className="icon-btn tiny" title="Add a row" onClick={addRow}>
          <Plus size={11} /> row
        </button>
        <button className="icon-btn tiny" title="Remove the last row" onClick={delRow} disabled={rows.length < 2}>
          <Minus size={11} /> row
        </button>
        <button className="icon-btn tiny" title="Add a column" onClick={addCol}>
          <Plus size={11} /> col
        </button>
        <button className="icon-btn tiny" title="Remove the last column" onClick={delCol} disabled={cols < 2}>
          <Minus size={11} /> col
        </button>
        <label className="tb-hdr mono muted" title="Show the first row as a header">
          <input type="checkbox" checked={header} onChange={(e) => setData(block.id, { header: e.target.checked })} /> header
        </label>
        <span className="mono muted tb-hint">=expr uses canvas variables</span>
      </div>
    </div>
  );
}
