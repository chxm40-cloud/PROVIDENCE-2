import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CalendarCheck, Pencil, Plus, Target, Trash2, Wallet } from "lucide-react";
import { PageHeader } from "@/app/ui";
import { Popover } from "@/app/Popover";
import { askConfirm } from "@/app/Confirm";
import { ACCOUNT_TYPES, netAt, series, signOf, today, useFinance, type Account, type AccountType } from "./store";
import { FinanceChart } from "./FinanceChart";

type Range = "6m" | "1y" | "all";

function useMoney(currency: string) {
  return useMemo(() => {
    const full = new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 2 });
    const whole = new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 0 });
    const short = new Intl.NumberFormat(undefined, { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 });
    const signed = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + whole.format(Math.abs(n));
    return { fmt: (n: number) => full.format(n), whole: (n: number) => whole.format(n), short: (n: number) => short.format(n), signed };
  }, [currency]);
}

const color = (a: Account) => `var(--series-${(a.slot % 8) + 1})`;
const typeLabel = (t: AccountType) => ACCOUNT_TYPES.find((x) => x.id === t)?.label ?? t;
const fmtDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { dateStyle: "medium" });

export const CHECKIN_ASK = "providence.finance.checkin";

export function FinancePage() {
  const { loaded, load, accounts, balances, settings, removeAccount, removeCheckIn, saveSettings } = useFinance();
  const [mode, setMode] = useState<"net" | "accounts">("net");
  const [range, setRange] = useState<Range>("1y");
  const [checkIn, setCheckIn] = useState<string | null>(null);
  const [editing, setEditing] = useState<Account | "new" | null>(null);
  const addBtn = useRef<HTMLButtonElement>(null);
  const goalBtn = useRef<HTMLButtonElement>(null);
  const [goalOpen, setGoalOpen] = useState(false);
  const money = useMoney(settings.currency);

  useEffect(() => {
    if (!loaded) load();
  }, [loaded, load]);

  const points = useMemo(() => series(accounts, balances), [accounts, balances]);
  const latest = points[points.length - 1];
  const net = latest?.net ?? 0;
  const t = today();
  // Ctrl+K "Finance check-in" lands here with the check-in already open.
  const [askRev, setAskRev] = useState(0);
  useEffect(() => {
    const on = () => setAskRev((n) => n + 1);
    window.addEventListener("providence:finance-checkin", on);
    return () => window.removeEventListener("providence:finance-checkin", on);
  }, []);
  useEffect(() => {
    if (!loaded || !accounts.length || !sessionStorage.getItem(CHECKIN_ASK)) return;
    sessionStorage.removeItem(CHECKIN_ASK);
    setCheckIn(t);
  }, [loaded, accounts.length, askRev, t]);
  const monthStart = `${t.slice(0, 7)}-01`;
  const yearStart = `${t.slice(0, 4)}-01-01`;
  const before = (d: string) => netAt(points.filter((p) => p.date < d), "9999");
  const prevMonth = before(monthStart);
  const prevYear = before(yearStart);
  const cut = range === "all" ? "" : (() => {
    const d = new Date();
    d.setMonth(d.getMonth() - (range === "6m" ? 6 : 12));
    return d.toISOString().slice(0, 10);
  })();
  // Keep the last point before the window so the line starts at the window's edge value.
  const firstIn = points.findIndex((p) => p.date >= cut);
  const inRange = firstIn <= 0 ? points : points.slice(firstIn - 1);

  const lastOf = (id: string) => [...balances].filter((b) => b.accountId === id).sort((a, b) => b.date.localeCompare(a.date));
  const assets = accounts.filter((a) => signOf(a) > 0).map((a) => ({ a, v: Math.max(0, latest?.byAccount[a.id] ?? 0) }));
  const assetTotal = assets.reduce((s, x) => s + x.v, 0);
  const checkIns = [...new Set(balances.map((b) => b.date))].sort().reverse();

  const Delta = ({ from, since }: { from: number | undefined; since: string }) => {
    if (from === undefined || !latest) return <div className="sub mono muted">no earlier check-in</div>;
    const d = net - from;
    const pct = from !== 0 ? `${d >= 0 ? "+" : "−"}${Math.abs((d / Math.abs(from)) * 100).toFixed(1)}% · ` : "";
    return <div className={`sub mono ${d > 0 ? "fin-up" : d < 0 ? "fin-down" : "muted"}`}>{`${pct}since ${since}`}</div>;
  };

  return (
    <div className="page finance">
      <PageHeader
        title="Finance"
        description="accounts · balances · net worth"
        actions={
          <div className="fin-actions">
            <button ref={addBtn} className="btn" onClick={() => setEditing("new")}>
              <Plus size={14} /> Add account
            </button>
            <button className="btn primary" disabled={!accounts.length} onClick={() => setCheckIn(t)}>
              <CalendarCheck size={14} /> Check in
            </button>
          </div>
        }
      />

      {loaded && accounts.length === 0 && (
        <div className="card fin-empty">
          <Wallet size={28} />
          <h3>Start with your accounts</h3>
          <p className="muted">
            Add each account you want to follow (checking, savings, investments, a loan). Then check in now and then, say once a month: type in
            each balance, and the graphs fill in from there. Nothing leaves this PC.
          </p>
          <button className="btn primary" onClick={() => setEditing("new")}>
            <Plus size={14} /> Add your first account
          </button>
        </div>
      )}

      {accounts.length > 0 && (
        <>
          <div className="grid tiles fin-tiles">
            <div className="card tile">
              <div className="label">Net worth</div>
              <div className="value">{money.whole(net)}</div>
              <div className="sub mono muted">{latest ? `as of ${fmtDate(latest.date)}` : "no check-ins yet"}</div>
            </div>
            <div className="card tile">
              <div className="label">This month</div>
              <div className="value">{prevMonth === undefined || !latest ? "–" : money.signed(net - prevMonth)}</div>
              <Delta from={prevMonth} since="last month" />
            </div>
            <div className="card tile">
              <div className="label">This year</div>
              <div className="value">{prevYear === undefined || !latest ? "–" : money.signed(net - prevYear)}</div>
              <Delta from={prevYear} since="last year" />
            </div>
            <button ref={goalBtn} className="card tile fin-goal" onClick={() => setGoalOpen(true)}>
              <div className="label">
                <Target size={11} /> {settings.goalName || "Goal"}
              </div>
              {settings.goal ? (
                <>
                  <div className="value">{Math.max(0, Math.min(100, Math.round((net / settings.goal) * 100)))}%</div>
                  <div className="fin-goal-bar">
                    <span style={{ width: `${Math.max(0, Math.min(100, (net / settings.goal) * 100))}%` }} />
                  </div>
                  <div className="sub mono muted">
                    {net >= settings.goal ? "reached" : `${money.whole(settings.goal - net)} to go`} of {money.whole(settings.goal)}
                  </div>
                </>
              ) : (
                <div className="sub mono muted fin-goal-set">Set a savings goal</div>
              )}
            </button>
          </div>

          <div className="card fin-card">
            <div className="fin-card-head">
              <div className="seg small">
                <button className={mode === "net" ? "on" : ""} onClick={() => setMode("net")}>
                  Net worth
                </button>
                <button className={mode === "accounts" ? "on" : ""} onClick={() => setMode("accounts")}>
                  Per account
                </button>
              </div>
              <div className="seg small">
                {(["6m", "1y", "all"] as Range[]).map((r) => (
                  <button key={r} className={range === r ? "on" : ""} onClick={() => setRange(r)}>
                    {r === "6m" ? "6 months" : r === "1y" ? "1 year" : "All"}
                  </button>
                ))}
              </div>
            </div>
            <FinanceChart points={inRange} accounts={accounts} mode={mode} fmt={money.fmt} fmtShort={money.short} />
          </div>

          <div className="home-cols fin-cols">
            <div>
              <div className="section-label">Accounts</div>
              <div className="card fin-accounts">
                {accounts.map((a) => {
                  const hist = lastOf(a.id);
                  const cur = hist[0];
                  const prev = hist[1];
                  const share = signOf(a) > 0 && assetTotal > 0 && cur ? (Math.max(0, cur.amount) / assetTotal) * 100 : null;
                  return (
                    <div key={a.id} className="row fin-acc">
                      <div className="fin-acc-name">
                        <span className="fin-swatch" style={{ background: color(a) }} />
                        <div>
                          <div className="row-label">{a.name}</div>
                          <div className="mono muted fin-acc-type">
                            {typeLabel(a.type)}
                            {cur && ` · ${fmtDate(cur.date)}`}
                          </div>
                          {share !== null && (
                            <div className="fin-share" title={`${share.toFixed(1)}% of assets`}>
                              <span style={{ width: `${share}%`, background: color(a) }} />
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="fin-acc-num">
                        <div className="mono">{cur ? money.fmt(cur.amount * signOf(a)) : "–"}</div>
                        {cur && prev && (
                          <div className={`mono fin-acc-delta ${(cur.amount - prev.amount) * signOf(a) > 0 ? "fin-up" : (cur.amount - prev.amount) * signOf(a) < 0 ? "fin-down" : "muted"}`}>
                            {money.signed((cur.amount - prev.amount) * signOf(a))}
                          </div>
                        )}
                      </div>
                      <div className="fin-acc-actions">
                        <button className="icon-btn tiny" title="Edit account" onClick={() => setEditing(a)}>
                          <Pencil size={12} />
                        </button>
                        <button
                          className="icon-btn tiny"
                          title="Delete account"
                          onClick={async () => {
                            if (await askConfirm({ title: `Delete “${a.name}”?`, body: "Its balance history goes with it. This can't be undone." })) removeAccount(a.id);
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            <div>
              <div className="section-label">Check-ins</div>
              <div className="card fin-history">
                {checkIns.length === 0 && <div className="mono muted home-empty">No check-ins yet. Press Check in to record today's balances.</div>}
                {checkIns.slice(0, 12).map((d) => (
                  <div key={d} className="row fin-hist">
                    <span>{fmtDate(d)}</span>
                    <span className="mono muted">{money.whole(netAt(points, d) ?? 0)}</span>
                    <span className="fin-acc-actions">
                      <button className="icon-btn tiny" title="Edit this check-in" onClick={() => setCheckIn(d)}>
                        <Pencil size={12} />
                      </button>
                      <button
                        className="icon-btn tiny"
                        title="Delete this check-in"
                        onClick={async () => {
                          if (await askConfirm({ title: `Delete the check-in of ${fmtDate(d)}?`, body: "Its balances are removed from the history." })) removeCheckIn(d);
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}

      {checkIn && <CheckInDialog date={checkIn} onClose={() => setCheckIn(null)} />}
      {editing && <AccountPopover anchor={addBtn} account={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      <Popover anchor={goalBtn} open={goalOpen} onClose={() => setGoalOpen(false)} width={280}>
        <GoalForm
          name={settings.goalName ?? ""}
          goal={settings.goal}
          currency={settings.currency}
          onSave={(goalName, goal, currency) => {
            saveSettings({ ...settings, goalName, goal, currency });
            setGoalOpen(false);
          }}
        />
      </Popover>
    </div>
  );
}

function GoalForm({ name, goal, currency, onSave }: { name: string; goal?: number; currency: string; onSave: (name: string, goal: number | undefined, currency: string) => void }) {
  const [n, setN] = useState(name);
  const [g, setG] = useState(goal ? String(goal) : "");
  const [c, setC] = useState(currency);
  const save = () => onSave(n.trim(), g.trim() && Number.isFinite(Number(g)) ? Number(g) : undefined, /^[A-Z]{3}$/.test(c.trim().toUpperCase()) ? c.trim().toUpperCase() : currency);
  return (
    <div className="fin-form" onKeyDown={(e) => e.key === "Enter" && save()}>
      <label>
        <span className="menu-hint mono">Goal name</span>
        <input className="input" autoFocus placeholder="Emergency fund, house, …" value={n} onChange={(e) => setN(e.target.value)} />
      </label>
      <label>
        <span className="menu-hint mono">Net worth to reach (empty: no goal)</span>
        <input className="input mono" inputMode="decimal" value={g} onChange={(e) => setG(e.target.value.replace(",", "."))} />
      </label>
      <label>
        <span className="menu-hint mono">Currency (ISO code)</span>
        <input className="input mono" maxLength={3} value={c} onChange={(e) => setC(e.target.value.toUpperCase())} />
      </label>
      <button className="btn primary small" onClick={save}>
        Save
      </button>
    </div>
  );
}

function AccountPopover({ anchor, account, onClose }: { anchor: React.RefObject<HTMLButtonElement | null>; account: Account | null; onClose: () => void }) {
  const { addAccount, updateAccount } = useFinance();
  const [name, setName] = useState(account?.name ?? "");
  const [type, setType] = useState<AccountType>(account?.type ?? "checking");
  const save = async () => {
    if (!name.trim()) return;
    if (account) await updateAccount({ ...account, name: name.trim(), type });
    else await addAccount(name.trim(), type);
    onClose();
  };
  return (
    <Popover anchor={anchor} open onClose={onClose} width={300} align="end">
      <div className="fin-form" onKeyDown={(e) => e.key === "Enter" && save()}>
        <div className="menu-hint mono">{account ? "Edit account" : "New account"}</div>
        <input className="input" autoFocus placeholder="Name, e.g. ING checking" value={name} onChange={(e) => setName(e.target.value)} />
        <div className="fin-types">
          {ACCOUNT_TYPES.map((t) => (
            <button key={t.id} className={`btn-chip ${type === t.id ? "on" : ""}`} onClick={() => setType(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        {type === "loan" && <p className="fin-note">Enter what you still owe as a positive number; it counts against your net worth.</p>}
        <button className="btn primary small" disabled={!name.trim()} onClick={save}>
          {account ? "Save" : "Add account"}
        </button>
      </div>
    </Popover>
  );
}

function CheckInDialog({ date: initial, onClose }: { date: string; onClose: () => void }) {
  const { accounts, balances, checkIn } = useFinance();
  const [date, setDate] = useState(initial);
  const prefill = (d: string) =>
    Object.fromEntries(
      accounts.map((a) => {
        // That date's value when editing, else the latest one before it.
        const hist = balances.filter((b) => b.accountId === a.id && b.date <= d).sort((x, y) => y.date.localeCompare(x.date));
        return [a.id, hist[0] ? String(hist[0].amount) : ""];
      }),
    );
  const [vals, setVals] = useState<Record<string, string>>(() => prefill(initial));
  const save = async () => {
    const amounts: Record<string, number> = {};
    for (const [id, v] of Object.entries(vals)) {
      const n = Number(v.replace(/\s/g, "").replace(",", "."));
      if (v.trim() !== "" && Number.isFinite(n)) amounts[id] = n;
    }
    if (Object.keys(amounts).length) await checkIn(date, amounts);
    onClose();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div className="confirm-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="fin-dialog" role="dialog" aria-label="Check in balances">
        <div className="fin-dialog-head">
          <CalendarCheck size={16} />
          <span>Check in balances</span>
          <input type="date" className="input mono" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </div>
        <div className="fin-dialog-list">
          {accounts.map((a, i) => (
            <label key={a.id} className="fin-dialog-row">
              <span className="fin-swatch" style={{ background: color(a) }} />
              <span className="fin-dialog-name">
                {a.name}
                <span className="mono muted"> · {typeLabel(a.type)}</span>
              </span>
              <input
                className="input mono"
                inputMode="decimal"
                autoFocus={i === 0}
                placeholder="skip"
                value={vals[a.id] ?? ""}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setVals((v) => ({ ...v, [a.id]: e.target.value }))}
                onKeyDown={(e) => e.key === "Enter" && save()}
              />
            </label>
          ))}
        </div>
        <p className="fin-note">Filled in with the last known balances; change what moved. Leave a field empty to skip that account.</p>
        <div className="confirm-actions">
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={save}>
            Save check-in
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
