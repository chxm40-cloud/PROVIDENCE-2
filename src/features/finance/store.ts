/**
 * Personal finance: accounts and balance check-ins (balances only, no transactions).
 * One synced table, `finance`:
 *   parent null,        kind "account"   an account (name, type, colour slot)
 *   parent account id,  kind "balance"   the account's balance on a date
 *   id "settings",      kind "settings"  currency and savings goal
 * Everything stays on this PC (and the user's own server, if they sync).
 */
import { create } from "zustand";
import { uuidv7 } from "@/lib/ids";
import { deleteRecord, listRecords, upsertRecord, type RecordRow } from "@/lib/records";

export type AccountType = "checking" | "savings" | "investment" | "pension" | "crypto" | "cash" | "property" | "loan" | "other";

export const ACCOUNT_TYPES: { id: AccountType; label: string }[] = [
  { id: "checking", label: "Checking" },
  { id: "savings", label: "Savings" },
  { id: "investment", label: "Investments" },
  { id: "pension", label: "Pension" },
  { id: "crypto", label: "Crypto" },
  { id: "cash", label: "Cash" },
  { id: "property", label: "Property" },
  { id: "loan", label: "Loan / debt" },
  { id: "other", label: "Other" },
];

export interface Account {
  id: string;
  name: string;
  type: AccountType;
  /** Fixed colour slot 0–7, given in creation order and kept for good. */
  slot: number;
  position: number;
}
export interface Balance {
  id: string;
  accountId: string;
  /** YYYY-MM-DD */
  date: string;
  amount: number;
}
export interface FinanceSettings {
  currency: string;
  goal?: number;
  goalName?: string;
}

type Row =
  | { kind: "account"; name: string; type: AccountType; slot: number }
  | { kind: "balance"; date: string; amount: number }
  | ({ kind: "settings" } & FinanceSettings);

const SETTINGS_ID = "finance-settings";

interface Store {
  loaded: boolean;
  accounts: Account[];
  balances: Balance[];
  settings: FinanceSettings;
  load: () => Promise<void>;
  addAccount: (name: string, type: AccountType) => Promise<Account>;
  updateAccount: (a: Account) => Promise<void>;
  removeAccount: (id: string) => Promise<void>;
  /** Record balances for a date; replaces what that date already had for those accounts. */
  checkIn: (date: string, amounts: Record<string, number>) => Promise<void>;
  removeCheckIn: (date: string) => Promise<void>;
  saveSettings: (s: FinanceSettings) => Promise<void>;
}

export const useFinance = create<Store>((set, get) => ({
  loaded: false,
  accounts: [],
  balances: [],
  settings: { currency: "EUR" },

  async load() {
    const rows = (await listRecords<Row>("finance")) as RecordRow<Row>[];
    const accounts: Account[] = [];
    const balances: Balance[] = [];
    let settings: FinanceSettings = { currency: "EUR" };
    for (const r of rows) {
      const d = r.data;
      if (d.kind === "account") accounts.push({ id: r.id, name: d.name, type: d.type, slot: d.slot ?? 0, position: r.position });
      else if (d.kind === "balance" && r.parentId) balances.push({ id: r.id, accountId: r.parentId, date: d.date, amount: Number(d.amount) || 0 });
      else if (d.kind === "settings") settings = { currency: d.currency || "EUR", goal: d.goal, goalName: d.goalName };
    }
    const live = new Set(accounts.map((a) => a.id));
    set({ loaded: true, accounts: accounts.sort((a, b) => a.position - b.position), balances: balances.filter((b) => live.has(b.accountId)), settings });
  },

  async addAccount(name, type) {
    const used = new Set(get().accounts.map((a) => a.slot));
    // Next free colour slot; past eight accounts colours repeat (shown with names anyway).
    let slot = 0;
    while (used.has(slot) && slot < 7) slot++;
    if (used.has(slot)) slot = get().accounts.length % 8;
    const position = Math.max(0, ...get().accounts.map((a) => a.position)) + 1;
    const r = await upsertRecord<Row>("finance", { id: uuidv7(), parentId: null, data: { kind: "account", name, type, slot }, position });
    const a: Account = { id: r.id, name, type, slot, position };
    set((s) => ({ accounts: [...s.accounts, a] }));
    return a;
  },

  async updateAccount(a) {
    set((s) => ({ accounts: s.accounts.map((x) => (x.id === a.id ? a : x)) }));
    await upsertRecord<Row>("finance", { id: a.id, parentId: null, data: { kind: "account", name: a.name, type: a.type, slot: a.slot }, position: a.position });
  },

  async removeAccount(id) {
    const mine = get().balances.filter((b) => b.accountId === id);
    set((s) => ({ accounts: s.accounts.filter((a) => a.id !== id), balances: s.balances.filter((b) => b.accountId !== id) }));
    await Promise.all([deleteRecord("finance", id), ...mine.map((b) => deleteRecord("finance", b.id))]);
  },

  async checkIn(date, amounts) {
    const old = get().balances.filter((b) => b.date === date && b.accountId in amounts);
    const fresh: Balance[] = Object.entries(amounts).map(([accountId, amount]) => ({
      id: old.find((b) => b.accountId === accountId)?.id ?? uuidv7(),
      accountId,
      date,
      amount,
    }));
    const ids = new Set(fresh.map((b) => b.id));
    set((s) => ({ balances: [...s.balances.filter((b) => !ids.has(b.id)), ...fresh] }));
    await Promise.all(fresh.map((b) => upsertRecord<Row>("finance", { id: b.id, parentId: b.accountId, data: { kind: "balance", date, amount: b.amount }, position: 0 })));
  },

  async removeCheckIn(date) {
    const gone = get().balances.filter((b) => b.date === date);
    set((s) => ({ balances: s.balances.filter((b) => b.date !== date) }));
    await Promise.all(gone.map((b) => deleteRecord("finance", b.id)));
  },

  async saveSettings(settings) {
    set({ settings });
    await upsertRecord<Row>("finance", { id: SETTINGS_ID, parentId: null, data: { kind: "settings", ...settings }, position: 0 });
  },
}));

// ── Derived numbers ───────────────────────────────────────────────────────────

/** Loans and debt count against net worth. */
export const signOf = (a: Account) => (a.type === "loan" ? -1 : 1);

export interface Point {
  date: string;
  /** Balance per account (signed), carried forward from its last check-in. */
  byAccount: Record<string, number>;
  net: number;
}

/** One point per check-in date; an account keeps its last known balance until its next one. */
export function series(accounts: Account[], balances: Balance[]): Point[] {
  const dates = [...new Set(balances.map((b) => b.date))].sort();
  const sorted = [...balances].sort((a, b) => a.date.localeCompare(b.date));
  const last: Record<string, number> = {};
  const out: Point[] = [];
  let i = 0;
  for (const date of dates) {
    while (i < sorted.length && sorted[i].date <= date) {
      last[sorted[i].accountId] = sorted[i].amount;
      i++;
    }
    const byAccount: Record<string, number> = {};
    let net = 0;
    for (const a of accounts) {
      if (!(a.id in last)) continue;
      const v = last[a.id] * signOf(a);
      byAccount[a.id] = v;
      net += v;
    }
    out.push({ date, byAccount, net });
  }
  return out;
}

/** Net worth as it stood at the end of `date` (last point on or before it). */
export function netAt(points: Point[], date: string): number | undefined {
  let v: number | undefined;
  for (const p of points) if (p.date <= date) v = p.net;
  return v;
}

export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
