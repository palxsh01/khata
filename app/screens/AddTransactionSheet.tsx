import { useMemo, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as accountsAPI from '../db/accountsAPI';
import * as categoriesAPI from '../db/categoriesAPI';
import * as peopleAPI from '../db/peopleAPI';
import * as splitsAPI from '../db/splitsAPI';
import * as transactionsAPI from '../db/transactionsAPI';
import type { SplitInput, TransactionInput, TxType } from '../db/transactionsAPI';
import { color, radius } from '../theme';
import { Button, Field, IconPicker, Options, Sheet, parseAmount, s as ui } from '../ui';
import { dayLabel, inr, isoDate, shares } from './activity';

type NewFor = 'payer' | 'split' | 'category';
const NEW = { id: 'new', label: '+ New' };
const round2 = (x: number) => Math.round(x * 100) / 100;
// order-free fingerprint, so an edit only rewrites splits that actually changed
const splitKey = (xs: SplitInput[]) => JSON.stringify(xs.map((x) => [x.person_id, round2(x.share_amount)]).sort());

// id null = add; else view and edit that transaction
export default function TransactionSheet({ id, onClose, onSaved }: { id: number | null; onClose: () => void; onSaved: () => void }) {
  const { tx, settledBy, accounts, balances } = useMemo(() => ({
    tx: id ? transactionsAPI.getByID(id) : null,
    settledBy: id ? splitsAPI.getSettledBy(id) : [], // non-empty = this is a repayment
    accounts: accountsAPI.getAll(),
    balances: splitsAPI.getBalances()
  }), [id]);
  const [people, setPeople] = useState(peopleAPI.getAll);
  const [categories, setCategories] = useState(categoriesAPI.getAll);
  const today = isoDate(new Date());
  const origDate = tx?.created_at.slice(0, 10) ?? today;
  const origPayer = tx && tx.paid_by !== 'me' ? people.find((p) => p.name === tx.paid_by)?.id ?? null : null;

  const [type, setType] = useState<TxType>(tx?.type ?? 'expense');
  const [amount, setAmount] = useState(tx ? String(tx.amount) : '');
  const [paidFor, setPaidFor] = useState(tx?.paid_for ?? '');
  const [place, setPlace] = useState(tx?.place ?? '');
  const [categoryId, setCategoryId] = useState<number | null>(tx?.category_id ?? null);
  const [date, setDate] = useState(origDate);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [accountId, setAccountId] = useState<number | null>(
    tx ? tx.account_id : (accounts.find((a) => a.is_default) ?? accounts[0])?.id ?? null
  );
  const [payer, setPayer] = useState<number | null>(origPayer); // null = me
  // person -> typed share ('' = equal)
  const [picked, setPicked] = useState<Map<number, string>>(
    () => new Map(origPayer === null && tx ? tx.splits.map((x) => [x.person_id, String(x.share_amount)]) : [])
  );
  // my share when someone else paid ('' = all of it)
  const [mine, setMine] = useState(origPayer !== null && tx?.splits[0] ? String(-tx.splits[0].share_amount) : '');
  // settle-up: whose splits this money settles, and which are ticked
  const [from, setFrom] = useState<number | null>(settledBy[0]?.person_id ?? null);
  const [ticked, setTicked] = useState(() => new Set(settledBy.map((x) => x.id)));
  const [newName, setNewName] = useState<{ for: NewFor; name: string; icon?: string } | null>(null);

  const n = parseAmount(amount);
  const expense = type === 'expense';
  // income settles up; an expense only does when it already is a repayment (made from the People tab)
  const settling = !expense || settledBy.length > 0;
  const payerName = people.find((p) => p.id === payer)?.name;
  const fromName = people.find((p) => p.id === from)?.name;
  const ids = [...picked.keys()];
  const typed = ids.map((pid) => (picked.get(pid)!.trim() ? parseAmount(picked.get(pid)!) : null));
  const owed = shares(n > 0 ? n : 0, typed);
  const fromSplits = useMemo(() => (from === null ? [] : splitsAPI.getUnsettled(from, id ?? undefined)), [from]);
  const settleWith = people.filter((p) => p.id === from || balances.some((b) => b.person_id === p.id));

  let splits: SplitInput[] = [];
  let note = '';
  let ok = true;
  if (settling) {
    if (ticked.size) {
      const net = round2(fromSplits.filter((x) => ticked.has(x.id)).reduce((a, x) => a + x.share_amount, 0)) * (expense ? -1 : 1);
      ok = Math.abs(net - n) < 0.005;
      note = ok ? `Settles ${inr(net)} with ${fromName}` : `Ticked splits come to ${inr(net)}; the amount must match`;
    }
  } else if (payer !== null) {
    const m = mine.trim() ? parseAmount(mine) : n;
    splits = [{ person_id: payer, share_amount: -m }];
    ok = m > 0 && m <= n;
    note = ok ? `You owe ${payerName} ${inr(m)}` : `Your share must be between ₹0 and ${inr(n)}`;
  } else if (ids.length) {
    const myShare = n - owed.reduce((a, x) => a + x, 0);
    splits = ids.map((person_id, i) => ({ person_id, share_amount: owed[i] }));
    ok = owed.every((x) => x > 0) && myShare > -0.005;
    note = ok ? `Your share ${inr(Math.max(myShare, 0))}` : 'Shares must be above ₹0 and add up to the amount or less';
  }
  const valid = n > 0 && ok;

  const toggle = (pid: number) => {
    const next = new Map(picked);
    if (!next.delete(pid)) next.set(pid, '');
    setPicked(next);
  };

  const pickFrom = (pid: number | null) => {
    setFrom(pid);
    // all of their open splits ticked by default, like the People settle sheet
    setTicked(new Set(pid === null ? [] : splitsAPI.getUnsettled(pid, id ?? undefined).map((x) => x.id)));
  };

  const tick = (sid: number) => {
    const next = new Set(ticked);
    if (!next.delete(sid)) next.add(sid);
    setTicked(next);
  };

  const addNew = () => {
    if (!newName) return;
    const name = newName.name.trim();
    try {
      if (newName.for === 'category') {
        setCategoryId(categoriesAPI.create(name, newName.icon));
        setCategories(categoriesAPI.getAll());
      } else {
        const pid = peopleAPI.create(name);
        setPeople(peopleAPI.getAll());
        if (newName.for === 'payer') setPayer(pid);
        else setPicked(new Map(picked).set(pid, ''));
      }
      setNewName(null);
    } catch {
      Alert.alert('Already added', `${name} is already in your list.`);
    }
  };

  const save = () => {
    if (!valid) return;
    const settles = settling && ticked.size > 0;
    const input: TransactionInput = {
      amount: n,
      type,
      paid_for: paidFor.trim() || (settles ? `Settled with ${fromName}` : null),
      place: expense ? place.trim() || null : null,
      category_id: categoryId,
      paid_by: !settling && payerName ? payerName : 'me',
      account_id: !settling && payer !== null ? null : accountId,
      // unchanged date keeps the stored time (now, for a new one); other days are pinned to noon
      created_at: date === origDate ? undefined : `${date} 12:00:00`
    };

    try {
      if (!tx) {
        if (settles) transactionsAPI.createSettlement(input, [...ticked]);
        else transactionsAPI.create({ ...input, splits });
      } else {
        const changed = splitKey(splits) !== splitKey(tx.splits);
        transactionsAPI.edit(tx.id, { ...input, splits: changed ? splits : undefined }, settles ? [...ticked] : []);
      }
      onSaved();
    } catch (e) {
      Alert.alert("Couldn't save", String(e));
    }
  };

  const remove = () => {
    if (!tx) return;
    Alert.alert(
      'Delete this transaction?',
      `${settledBy.length ? 'The splits it settled will reopen. ' : ''}${tx.splits.length ? 'Its splits are deleted too. ' : ''}This can't be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            transactionsAPI.remove(tx.id);
            onSaved();
          }
        }
      ]
    );
  };

  // the "+ New" text box (and icon grid for a category), shown under the row it was opened from
  const newField = (f: NewFor) =>
    newName?.for === f && (
      <>
      <View style={s.newRow}>
        <View style={{ flex: 1 }}>
          <Field
            label={f === 'category' ? 'New category' : 'New person'}
            value={newName.name}
            onChangeText={(name) => setNewName({ ...newName, name })}
            placeholder={f === 'category' ? 'Food' : 'Rahul'}
            autoFocus
            onSubmitEditing={addNew}
          />
        </View>
        <Pressable onPress={addNew} disabled={!newName.name.trim()} style={s.newAdd} hitSlop={8}>
          <Ionicons name="checkmark-circle" size={32} color={newName.name.trim() ? color.positiveStrong : color.textTertiary} />
        </Pressable>
      </View>
      {f === 'category' && <IconPicker value={newName.icon ?? 'pricetag'} onPick={(icon) => setNewName({ ...newName, icon })} />}
      </>
    );

  return (
    <Sheet visible title={tx ? 'Edit transaction' : 'Add transaction'} onClose={onClose}>
      <Options
        options={[{ id: 'expense', label: 'Expense' }, { id: 'income', label: 'Income' }]}
        isOn={(t) => t === type}
        onPress={(t) => setType(t as TxType)}
      />
      <Field label="Amount" value={amount} onChangeText={setAmount} keyboardType="numeric" placeholder="0" autoFocus={!tx} />
      <Field label={expense ? 'What for' : 'From'} value={paidFor} onChangeText={setPaidFor} placeholder={expense ? 'Groceries' : 'Salary'} />
      {expense && <Field label="Spent where" value={place} onChangeText={setPlace} placeholder="DMart" />}

      <Label text="Category" />
      <Options
        options={[...categories.map((c) => ({ id: c.id, label: c.name })), NEW]}
        isOn={(c) => c === categoryId}
        onPress={(c) => (c === 'new' ? setNewName({ for: 'category', name: '' }) : setCategoryId(c === categoryId ? null : (c as number)))}
      />
      {newField('category')}

      <Label text="Date" />
      <Pressable onPress={() => setCalendarOpen(!calendarOpen)} style={[ui.input, s.dateRow]}>
        <Text style={s.dateText}>{dayLabel(date, new Date())}</Text>
        <Ionicons name={calendarOpen ? 'chevron-up' : 'calendar-outline'} size={18} color={color.textSecondary} />
      </Pressable>
      {calendarOpen && (
        <Calendar
          value={date}
          max={today}
          onPick={(d) => {
            setDate(d);
            setCalendarOpen(false);
          }}
        />
      )}

      {!settling && (
        <>
          <Label text="Paid by" />
          <Options
            options={[{ id: null, label: 'Me' }, ...people.map((p) => ({ id: p.id, label: p.name })), NEW]}
            isOn={(pid) => pid === payer}
            onPress={(pid) => (pid === 'new' ? setNewName({ for: 'payer', name: '' }) : setPayer(pid as number | null))}
          />
          {newField('payer')}

          {payer === null ? (
            <>
              <Label text="Split with" />
              <Options
                options={[...people.map((p) => ({ id: p.id, label: p.name })), NEW]}
                isOn={(pid) => picked.has(pid as number)}
                onPress={(pid) => (pid === 'new' ? setNewName({ for: 'split', name: '' }) : toggle(pid as number))}
              />
              {newField('split')}
              {ids.map((pid, i) => (
                <Field
                  key={pid}
                  label={`${people.find((p) => p.id === pid)?.name} owes`}
                  value={picked.get(pid)}
                  onChangeText={(t) => setPicked(new Map(picked).set(pid, t))}
                  keyboardType="numeric"
                  placeholder={`${owed[i]} (equal)`}
                />
              ))}
            </>
          ) : (
            <Field
              label="Your share"
              value={mine}
              onChangeText={setMine}
              keyboardType="numeric"
              placeholder={n > 0 ? `${n} (all of it)` : 'All of it'}
            />
          )}
        </>
      )}

      {settling && settleWith.length > 0 && (
        <>
          <Label text="Settles up with" />
          <Options
            options={[{ id: null, label: 'No one' }, ...settleWith.map((p) => ({ id: p.id, label: p.name }))]}
            isOn={(pid) => pid === from}
            onPress={(pid) => pickFrom(pid as number | null)}
          />
          {fromSplits.map((x) => (
            <Pressable key={x.id} onPress={() => tick(x.id)} style={s.pick}>
              <Ionicons
                name={ticked.has(x.id) ? 'checkmark-circle' : 'ellipse-outline'}
                size={22}
                color={ticked.has(x.id) ? color.positiveStrong : color.textTertiary}
              />
              <Text style={s.pickTitle}>{x.paid_for || 'Split'} · {dayLabel(x.created_at.slice(0, 10), new Date())}</Text>
              <Text style={{ color: x.share_amount > 0 ? color.positive : color.negative }}>
                {x.share_amount > 0 ? '+' : '−'}{inr(Math.abs(x.share_amount))}
              </Text>
            </Pressable>
          ))}
        </>
      )}

      {(settling || payer === null) && accounts.length > 0 && (
        <>
          <Label text="Account" />
          <Options
            options={[...accounts.map((a) => ({ id: a.id, label: a.name })), { id: null, label: 'None' }]}
            isOn={(a) => a === accountId}
            onPress={(a) => setAccountId(a as number | null)}
          />
        </>
      )}

      {n > 0 && note !== '' && <Text style={[s.note, !ok && { color: color.negative }]}>{note}</Text>}

      <Button label="Save" onPress={save} disabled={!valid} />
      {tx && <Button label="Delete transaction" onPress={remove} danger />}
    </Sheet>
  );
}

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

// in-app month grid so picking a date stays in our look; days after `max` are disabled
function Calendar({ value, max, onPick }: { value: string; max: string; onPick: (date: string) => void }) {
  const [y, m] = value.split('-').map(Number);
  const [view, setView] = useState({ y, m }); // m is 1-12
  const first = new Date(view.y, view.m - 1, 1);
  const days = new Date(view.y, view.m, 0).getDate();
  const cells = [...Array<null>(first.getDay()).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  const iso = (d: number) => isoDate(new Date(view.y, view.m - 1, d));
  const shift = (by: number) => {
    const d = new Date(view.y, view.m - 1 + by, 1);
    setView({ y: d.getFullYear(), m: d.getMonth() + 1 });
  };
  const atMax = iso(1).slice(0, 7) >= max.slice(0, 7);

  return (
    <View style={s.calendar}>
      <View style={s.calHeader}>
        <Pressable onPress={() => shift(-1)} hitSlop={12}>
          <Ionicons name="chevron-back" size={20} color={color.text} />
        </Pressable>
        <Text style={s.calTitle}>{first.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</Text>
        <Pressable onPress={() => shift(1)} hitSlop={12} disabled={atMax}>
          <Ionicons name="chevron-forward" size={20} color={atMax ? color.textTertiary : color.text} />
        </Pressable>
      </View>
      <View style={s.grid}>
        {WEEKDAYS.map((w, i) => <Text key={i} style={[s.cell, s.weekday]}>{w}</Text>)}
        {cells.map((d, i) => {
          if (d === null) return <View key={`x${i}`} style={s.cell} />;
          const date = iso(d);
          const on = date === value;
          const future = date > max;
          return (
            <Pressable key={date} onPress={() => onPick(date)} disabled={future} style={s.cell}>
              <View style={[s.day, on && s.dayOn, date === max && !on && s.dayToday]}>
                <Text style={[s.dayText, on && s.dayTextOn, future && { color: color.textTertiary }]}>{d}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const Label = ({ text }: { text: string }) => <Text style={s.label}>{text}</Text>;

const s = StyleSheet.create({
  label: { color: color.textSecondary, fontSize: 13, marginBottom: 6, marginLeft: 4 },
  note: { color: color.textSecondary, fontSize: 13, textAlign: 'center', marginBottom: 8 },
  newRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  newAdd: { paddingBottom: 26 },
  pick: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, paddingHorizontal: 4 },
  pickTitle: { flex: 1, color: color.text, fontSize: 14 },

  dateRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 },
  dateText: { color: color.text, fontSize: 16 },
  calendar: { backgroundColor: color.surfaceRaised, borderRadius: radius.tile, padding: 12, marginTop: -8, marginBottom: 16 },
  calHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4, marginBottom: 8 },
  calTitle: { color: color.text, fontSize: 15, fontWeight: '600' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: `${100 / 7}%`, height: 40, alignItems: 'center', justifyContent: 'center' },
  weekday: { color: color.textTertiary, fontSize: 12, textAlign: 'center', textAlignVertical: 'center' },
  day: { width: 34, height: 34, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
  dayOn: { backgroundColor: color.fab },
  dayToday: { borderWidth: 1, borderColor: color.textSecondary },
  dayText: { color: color.text, fontSize: 14 },
  dayTextOn: { color: color.bg, fontWeight: '600' }
});
