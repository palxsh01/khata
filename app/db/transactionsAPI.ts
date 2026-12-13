import db from './database';
import { monthRange } from './budgetAPI';
import { getByTransaction, type SplitInput, type SplitWithPerson } from './splitsAPI';

export type { SplitInput };

export type TxType = 'expense' | 'income';

export interface Transaction {
  id: number;
  amount: number;
  paid_by: string;
  paid_for: string | null;
  place: string | null;
  category_id: number | null;
  account_id: number | null;
  type: TxType;
  is_split: 0 | 1;
  created_at: string;
}

export interface TransactionWithSplits extends Transaction {
  splits: SplitWithPerson[];
}

export interface TransactionInput {
  amount: number;
  paid_by?: string;
  paid_for?: string | null;
  place?: string | null;
  category_id?: number | null;
  account_id?: number | null;
  type?: TxType;
  created_at?: string; // IST 'YYYY-MM-DD HH:MM:SS'; defaults to now
  splits?: SplitInput[];
}

const UPDATABLE = ['amount', 'paid_by', 'paid_for', 'place', 'category_id', 'account_id', 'type'] as const;
type Updatable = Partial<Pick<Transaction, (typeof UPDATABLE)[number]>>;

export function getAll(limit = 50, offset = 0): Transaction[] {
  return db.getAllSync<Transaction>(
    `SELECT * FROM transactions 
    ORDER BY created_at DESC, id 
    DESC LIMIT ? OFFSET ?`,
    [limit, offset]
  );
}

export function getByMonth(month: number, year: number): Transaction[] {
  const [start, end] = monthRange(month, year);

  return db.getAllSync<Transaction>(
    `SELECT * FROM transactions
    WHERE created_at >= ? AND created_at < ?
    ORDER BY created_at DESC, id DESC`,
    [start, end]
  );
}

export function getByID(id: number): TransactionWithSplits | null {
  const tx = db.getFirstSync<Transaction>(
    `SELECT * FROM transactions 
    WHERE id = ?`, 
    [id]
  );

  if (!tx) return null;

  return { ...tx, splits: getByTransaction(id) };
}

// call inside a db transaction
function insert(input: TransactionInput, defaultType: TxType): number {
  return db.runSync(
    `INSERT INTO transactions
    (amount, paid_by, paid_for, place, category_id, account_id, type, created_at)
    VALUES(?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now', '+5 hours', '+30 minutes')))`,
    [
      input.amount,
      input.paid_by ?? 'me',
      input.paid_for ?? null,
      input.place ?? null,
      input.category_id ?? null,
      input.account_id ?? null,
      input.type ?? defaultType,
      input.created_at ?? null
    ]
  ).lastInsertRowId;
}

// call inside a db transaction
function insertSplits(id: number, splits: SplitInput[]): void {
  for (const s of splits) {
    db.runSync(
      `INSERT INTO splits
      (transaction_id, person_id, share_amount)
      VALUES(?, ?, ?)`,
      [
        id,
        s.person_id,
        s.share_amount
      ]
    );
  }

  db.runSync(
    `UPDATE transactions
    SET is_split = ?
    WHERE id = ?`,
    [
      splits.length ? 1 : 0,
      id
    ]
  );
}

export function create(input: TransactionInput): number {
  let id = 0;

  db.withTransactionSync(() => {
    id = insert(input, 'expense');
    insertSplits(id, input.splits ?? []);
  });

  return id;
}

// full edit from the transaction sheet. created_at omitted = keep it.
// input.splits given = replace the splits (new ones start unsettled); omitted = keep them as they are.
// settleIds: splits this transaction repays. What it settled before reopens first, then these are settled.
export function edit(id: number, input: TransactionInput, settleIds: number[] = []): void {
  db.withTransactionSync(() => {
    db.runSync(
      `UPDATE transactions
      SET amount = ?, paid_by = ?, paid_for = ?, place = ?, category_id = ?, account_id = ?, type = ?,
        created_at = COALESCE(?, created_at)
      WHERE id = ?`,
      [
        input.amount,
        input.paid_by ?? 'me',
        input.paid_for ?? null,
        input.place ?? null,
        input.category_id ?? null,
        input.account_id ?? null,
        input.type ?? 'expense',
        input.created_at ?? null,
        id
      ]
    );

    if (input.splits) {
      db.runSync(
        `DELETE FROM splits
        WHERE transaction_id = ?`,
        [id]
      );
      insertSplits(id, input.splits);
    }

    db.runSync(
      `UPDATE splits
      SET settled = 0, settled_at = NULL, source_transaction_id = NULL
      WHERE source_transaction_id = ?`,
      [id]
    );
    if (settleIds.length) markSettled(id, settleIds);
  });
}

export function update(id: number, fields: Updatable): void {
  const keys = UPDATABLE.filter((k) => fields[k] !== undefined);
  if (!keys.length) return;

  db.runSync(
    `UPDATE transactions 
    SET ${keys.map((k) => `${k} = ?`).join(', ')}
    WHERE id = ?`,
    [
      ...keys.map((k) => fields[k] as any),
      id
    ]
  );
}

export function remove(id: number): void {
  db.runSync(
    `DELETE FROM transactions
    WHERE id = ?`,
    [id]
  );
}

// irreversible: the month's transactions (splits cascade) and its budget; accounts and people stay.
// splits settled by a deleted repayment reopen via the trigger
export function removeMonth(month: number, year: number): void {
  const [start, end] = monthRange(month, year);

  db.withTransactionSync(() => {
    db.runSync(
      `DELETE FROM transactions
      WHERE created_at >= ? AND created_at < ?`,
      [start, end]
    );

    db.runSync(
      `DELETE FROM budgets
      WHERE month = ? AND year = ?`,
      [month, year]
    );
  });
}

export function createSettlement(
  input: Omit<TransactionInput, 'splits'>,
  splitIds: number[]
): number {
  if (!splitIds.length) throw new Error('No splits to settle');

  let id = 0;
  db.withTransactionSync(() => {
    // not create(): it opens its own transaction, and SQLite can't nest BEGIN
    id = insert(input, 'income');

    markSettled(id, splitIds);
  });

  return id;
}

// sourceId null = the splits cancelled out, so no money moved
function markSettled(sourceId: number | null, splitIds: number[]): void {
  const ph = splitIds.map(() => '?').join(', ');

  const { changes } = db.runSync(
    `UPDATE splits
    SET settled = 1, settled_at = datetime('now', '+5 hours', '+30 minutes'), source_transaction_id = ?
    WHERE id IN (${ph}) AND settled = 0`,
    [
      sourceId,
      ...splitIds
    ]
  );

  // throwing rolls back the caller's transaction, so no orphan repayment is left behind
  if (changes !== splitIds.length) throw new Error('Some splits are missing or already settled');
}

// the net of the chosen splits decides direction: +ve they pay me (income), -ve I pay them (expense),
// zero = they cancel out (e.g. they bought me something instead of paying back): settled, returns 0
export function settleSplits(
  splitIds: number[],
  input: Pick<TransactionInput, 'paid_for' | 'account_id'> = {}
): number {
  if (!splitIds.length) throw new Error('Nothing to settle');

  const ph = splitIds.map(() => '?').join(', ');
  const raw = db.getFirstSync<{ net: number | null }>(
    `SELECT SUM(share_amount) AS net FROM splits
    WHERE id IN (${ph}) AND settled = 0`,
    splitIds
  )?.net ?? 0;
  const net = Math.round(raw * 100) / 100; // 33.33 + 33.33 - 66.66 must be exactly 0

  if (!net) {
    db.withTransactionSync(() => markSettled(null, splitIds));
    return 0;
  }

  return createSettlement(
    {
      ...input,
      amount: Math.abs(net),
      type: net > 0 ? 'income' : 'expense'
    },
    splitIds
  );
}
