import { useMemo, useState } from 'react';
import { Alert, Linking, StyleSheet, Text } from 'react-native';
import { expo } from '../app.json';
import * as accountsAPI from '../db/accountsAPI';
import * as budgetAPI from '../db/budgetAPI';
import { wipeAll } from '../db/database';
import * as transactionsAPI from '../db/transactionsAPI';
import { color } from '../theme';
import { Button, Card, Empty, Header, Hero, ListRow, MonthNav, Screen, Tile } from '../ui';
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
    Alert.alert('Delete everything?', "All accounts, people, budgets, transactions and splits. This can't be undone.", [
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
