import { useMemo, useReducer, useState } from 'react';
import { Alert, Linking, StyleSheet, Text } from 'react-native';
import { expo } from '../app.json';
import * as accountsAPI from '../db/accountsAPI';
import * as budgetAPI from '../db/budgetAPI';
import * as categoriesAPI from '../db/categoriesAPI';
import { wipeAll } from '../db/database';
import * as transactionsAPI from '../db/transactionsAPI';
import { color } from '../theme';
import { Button, Card, Empty, Field, Header, Hero, IconPicker, ListRow, MonthNav, Screen, Sheet, Tile, type IconName } from '../ui';
import { Ionicons } from '@expo/vector-icons';
import { applyFilters, inr, isoDate, total } from './activity';

// no update check in-app (no network); the releases page shows what's newer than `expo.version`
const RELEASES_URL = 'https://github.com/palxsh01/khata/releases/latest';

export default function YouScreen({ onChanged }: { onChanged: () => void }) {
  const now = new Date();
  const cy = now.getFullYear();
  const cm = now.getMonth() + 1;

  // getAll(-1): SQLite reads LIMIT -1 as no limit
  const { accounts, all } = useMemo(() => ({ accounts: accountsAPI.getAll(), all: transactionsAPI.getAll(-1) }), []);
  const [monthBack, setMonthBack] = useState(0); // month to delete: 0 = this month
  const [cv, reloadCategories] = useReducer((x: number) => x + 1, 0);
  const categories = useMemo(() => categoriesAPI.getAll(), [cv]);
  const [category, setCategory] = useState<{ id: number | null; name: string; icon: string } | null>(null); // null = sheet closed; id null = new

  const saveCategory = () => {
    if (!category?.name.trim()) return;
    try {
      if (category.id === null) categoriesAPI.create(category.name, category.icon);
      else categoriesAPI.update(category.id, category.name, category.icon);
      setCategory(null);
      reloadCategories();
    } catch {
      Alert.alert('Name taken', `You already have a category called ${category.name.trim()}.`);
    }
  };

  const deleteCategory = () => {
    const id = category?.id;
    if (id == null) return;
    Alert.alert(`Delete ${category?.name}?`, 'Its transactions stay, without a category.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          categoriesAPI.remove(id);
          setCategory(null);
          reloadCategories();
        }
      }
    ]);
  };

  const totalBalance = accounts.reduce((a, x) => a + x.current_balance, 0);

  // same windows as Activity: 3M = this month + 2 before, 1Y = last 12 months incl. this one
  const since = (start: string) => all.filter((t) => t.created_at >= start);
  const totals = [
    { label: 'Last 3 months', txs: since(isoDate(new Date(cy, cm - 3, 1))) },
    { label: 'Last 12 months', txs: since(isoDate(new Date(cy, cm - 12, 1))) },
    { label: 'Lifetime', txs: all }
  ].map(({ label, txs }) => {
    const income = total(applyFilters(txs, 'income', null));
    const spent = total(applyFilters(txs, 'expense', null));
    return { label, income, spent, net: income - spent };
  });

  const picked = new Date(cy, cm - 1 - monthBack, 1);
  const [py, pm] = [picked.getFullYear(), picked.getMonth() + 1];
  const pickedName = picked.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const prefix = isoDate(picked).slice(0, 7);
  const inPicked = all.filter((t) => t.created_at.startsWith(prefix)).length;

  const deleteMonth = () => {
    const hasBudget = budgetAPI.getByMonth(pm, py) !== null;
    if (!inPicked && !hasBudget) return Alert.alert('Nothing to delete', `${pickedName} has no transactions or budget.`);
    Alert.alert(
      `Delete ${pickedName}?`,
      `${inPicked} transaction${inPicked === 1 ? '' : 's'} and their splits${hasBudget ? ', plus the budget' : ''}. This can't be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            transactionsAPI.removeMonth(pm, py);
            onChanged();
          }
        }
      ]
    );
  };

  const deleteEverything = () =>
    Alert.alert('Delete everything?', "All accounts, people, categories, budgets, transactions and splits. This can't be undone.", [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete everything',
        style: 'destructive',
        onPress: () => {
          wipeAll();
          onChanged();
        }
      }
    ]);

  return (
    <Screen>
      <Header title="You" />
      <Hero
        label="Total balance"
        value={inr(totalBalance, 0)}
        sub={`across ${accounts.length} account${accounts.length === 1 ? '' : 's'}`}
      />

      <Text style={s.section}>Accounts</Text>
      {accounts.length ? (
        <Card>
          {accounts.map((a, i) => (
            <ListRow
              key={a.id}
              first={i === 0}
              left={<Tile id={a.id} text={a.name} />}
              title={a.name}
              right={inr(a.current_balance)}
              rightColor={a.current_balance < 0 ? color.negative : undefined}
            />
          ))}
        </Card>
      ) : (
        <Empty text="No accounts yet" />
      )}

      <Text style={s.section}>Totals</Text>
      <Card>
        {totals.map((t, i) => (
          <ListRow
            key={t.label}
            first={i === 0}
            left={null}
            title={t.label}
            sub={`In ${inr(t.income, 0)} · Out ${inr(t.spent, 0)}`}
            right={`${t.net > 0 ? '+' : ''}${inr(t.net, 0)}`}
            rightSub="net"
            rightColor={t.net > 0 ? color.positive : t.net < 0 ? color.negative : undefined}
          />
        ))}
      </Card>

      <Text style={s.section}>Categories</Text>
      {categories.length > 0 && (
        <Card>
          {categories.map((c, i) => (
            <ListRow
              key={c.id}
              first={i === 0}
              left={<Ionicons name={c.icon as IconName} size={22} color={color.text} />}
              title={c.name}
              right=""
              onPress={() => setCategory({ id: c.id, name: c.name, icon: c.icon })}
            />
          ))}
        </Card>
      )}
      <Button label="Add category" onPress={() => setCategory({ id: null, name: '', icon: 'pricetag' })} />

      <Sheet visible={category !== null} title={category?.id == null ? 'New category' : 'Edit category'} onClose={() => setCategory(null)}>
        <Field
          label="Name"
          value={category?.name ?? ''}
          onChangeText={(name) => category && setCategory({ ...category, name })}
          placeholder="Food"
          autoFocus
        />
        <IconPicker value={category?.icon ?? 'pricetag'} onPick={(icon) => category && setCategory({ ...category, icon })} />
        <Button label="Save" onPress={saveCategory} disabled={!category?.name.trim()} />
        {category?.id != null && <Button label="Delete category" onPress={deleteCategory} danger />}
      </Sheet>

      <Text style={s.section}>App</Text>
      <Text style={s.version}>Version {expo.version}</Text>
      <Button label="Check for new updates" onPress={() => Linking.openURL(RELEASES_URL)} />

      <Text style={s.section}>Delete data</Text>
      <MonthNav
        label={pickedName}
        onPrev={() => setMonthBack(monthBack + 1)}
        onNext={monthBack ? () => setMonthBack(monthBack - 1) : undefined}
      />
      <Button label={`Delete ${pickedName}`} onPress={deleteMonth} danger />
      <Button label="Delete everything" onPress={deleteEverything} danger />
    </Screen>
  );
}

const s = StyleSheet.create({
  section: { color: color.textTertiary, fontSize: 13, paddingHorizontal: 4, marginBottom: 8 },
  version: { color: color.textSecondary, fontSize: 15, paddingHorizontal: 4, marginBottom: 12 }
});
