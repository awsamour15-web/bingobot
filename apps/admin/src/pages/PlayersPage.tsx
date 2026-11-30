import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import type { AdminPlayer, AdminCreditRequest } from '@mada/shared';
import {
  getPlayers,
  getPlayer,
  suspendPlayer,
  restorePlayer,
  creditPlayer,
  deleteAllPlayers,
  getPlayerTransactions,
  deletePlayerTransaction,
} from '../lib/api';
import type { AdminTransaction } from '../lib/api';
import {
  C,
  Btn,
  Badge,
  Card,
  CardHeader,
  Table,
  Th,
  Td,
  TrEmpty,
  TrLoading,
  Alert,
  Field,
  PageHeader,
  inputCss,
  selectCss,
  StatCard,
} from '../components/ui';

function PlayerDetail({ playerId, onBack }: { playerId: string; onBack: () => void }) {
  const [player, setPlayer] = useState<AdminPlayer | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [suspending, setSuspending] = useState(false);
  const [suspendMsg, setSuspendMsg] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [walletType, setWalletType] = useState<'main' | 'play'>('main');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [creditLoading, setCreditLoading] = useState(false);
  const [creditMsg, setCreditMsg] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [txData, setTxData] = useState<{
    items: AdminTransaction[];
    total: number;
    page: number;
    pageSize: number;
  } | null>(null);
  const [txPage, setTxPage] = useState(1);
  const [txLoading, setTxLoading] = useState(false);
  const [txFilter, setTxFilter] = useState<'all' | 'deposit' | 'withdrawal' | 'game' | 'win' | 'loss'>('all');
  const [deletingTxId, setDeletingTxId] = useState<string | null>(null);
  const [deleteMsg, setDeleteMsg] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    getPlayer(playerId)
      .then((p) => {
        setPlayer(p);
        setLoading(false);
      })
      .catch((e: Error) => {
        setError(e.message ?? 'Failed to load player');
        setLoading(false);
      });
  }, [playerId]);

  useEffect(() => {
    setTxLoading(true);
    getPlayerTransactions(playerId, txPage, txFilter === 'all' ? undefined : txFilter)
      .then((d) => {
        setTxData(d);
        setTxLoading(false);
      })
      .catch(() => setTxLoading(false));
  }, [playerId, txPage, txFilter]);

  async function handleSuspendToggle() {
    if (!player) return;
    const action = player.is_suspended ? 'restore' : 'suspend';
    if (!window.confirm(`${action === 'restore' ? 'Restore' : 'Suspend'} player "${player.username}"?`)) return;
    setSuspending(true);
    setSuspendMsg(null);
    try {
      player.is_suspended ? await restorePlayer(player.id) : await suspendPlayer(player.id);
      setPlayer(await getPlayer(player.id));
      setSuspendMsg({ type: 'success', text: `Player ${action}d.` });
    } catch (e: unknown) {
      setSuspendMsg({ type: 'error', text: (e as Error).message ?? `Failed to ${action}` });
    } finally {
      setSuspending(false);
    }
  }

  async function handleCredit(e: React.FormEvent) {
    e.preventDefault();
    if (!player) return;
    const parsed = parseFloat(amount);
    if (isNaN(parsed)) {
      setCreditMsg({ type: 'error', text: 'Invalid amount.' });
      return;
    }
    if (!note.trim()) {
      setCreditMsg({ type: 'error', text: 'Note is required.' });
      return;
    }
    setCreditLoading(true);
    setCreditMsg(null);
    try {
      await creditPlayer(player.id, { walletType, amount: parsed, note: note.trim() } as AdminCreditRequest);
      setPlayer(await getPlayer(player.id));
      setCreditMsg({ type: 'success', text: `Wallet updated: ${parsed > 0 ? '+' : ''}${parsed} ETB` });
      setAmount('');
      setNote('');
    } catch (e: unknown) {
      setCreditMsg({ type: 'error', text: (e as Error).message ?? 'Failed to update wallet' });
    } finally {
      setCreditLoading(false);
    }
  }

  async function handleDeleteTransaction(tx: AdminTransaction) {
    if (!player) return;
    const reversalNote = [
      'game_win',
      'admin_credit',
      'deposit',
      'bonus',
      'refund',
      'referral_commission',
      'ext_game_win',
    ].includes(tx.type)
      ? `This will DEDUCT ${tx.amount.toFixed(2)} ETB from the player's ${tx.walletType} wallet.`
      : ['game_entry', 'admin_debit', 'withdrawal', 'ext_game_bet'].includes(tx.type)
        ? `This will REFUND ${tx.amount.toFixed(2)} ETB back to the player's ${tx.walletType} wallet.`
        : 'Balance will not be changed.';

    if (
      !window.confirm(
        `Delete this transaction?\n\nType: ${tx.type}\nAmount: ${tx.amount.toFixed(2)} ETB\n\n${reversalNote}\n\nThis action cannot be undone.`,
      )
    )
      return;

    setDeletingTxId(tx.id);
    setDeleteMsg(null);
    try {
      const result = await deletePlayerTransaction(player.id, tx.id);
      const action =
        result.reversal === 'debited'
          ? `Deducted ${result.amount.toFixed(2)} ETB`
          : result.reversal === 'credited'
            ? `Refunded ${result.amount.toFixed(2)} ETB`
            : 'No balance change';
      setDeleteMsg({ type: 'success', text: `Transaction deleted. ${action}.` });
      // Refresh transactions and player balance
      const [updatedTx, updatedPlayer] = await Promise.all([
        getPlayerTransactions(player.id, txPage, txFilter === 'all' ? undefined : txFilter),
        getPlayer(player.id),
      ]);
      setTxData(updatedTx);
      setPlayer(updatedPlayer);
    } catch (e: unknown) {
      setDeleteMsg({ type: 'error', text: (e as Error).message ?? 'Failed to delete transaction' });
    } finally {
      setDeletingTxId(null);
    }
  }

  if (loading)
    return (
      <div>
        <button
          onClick={onBack}
          style={{
            background: 'none',
            border: 'none',
            color: C.primary,
            cursor: 'pointer',
            fontSize: 13,
            padding: 0,
            marginBottom: 20,
          }}
        >
          ← Back to Players
        </button>
        <p style={{ color: 'var(--c-muted)' }}>Loading…</p>
      </div>
    );

  if (error || !player)
    return (
      <div>
        <button
          onClick={onBack}
          style={{
            background: 'none',
            border: 'none',
            color: C.primary,
            cursor: 'pointer',
            fontSize: 13,
            padding: 0,
            marginBottom: 20,
          }}
        >
          ← Back to Players
        </button>
        <Alert type="error">{error ?? 'Player not found'}</Alert>
      </div>
    );

  return (
    <div className="fade-in">
      <button
        onClick={onBack}
        style={{
          background: 'none',
          border: 'none',
          color: 'var(--c-muted)',
          cursor: 'pointer',
          fontSize: 13,
          padding: 0,
          marginBottom: 20,
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          transition: 'color 0.15s',
        }}
      >
        ← Back to Players
      </button>

      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 24 }}>
        <div
          style={{
            width: 48,
            height: 48,
            borderRadius: 14,
            background: 'rgba(99,102,241,0.12)',
            border: '1px solid rgba(99,102,241,0.2)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 22,
          }}
        >
          👤
        </div>
        <div>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: 'var(--c-text)', letterSpacing: '-0.02em' }}>
            @{player.username}
          </h1>
          <p style={{ margin: 0, fontSize: 12, color: 'var(--c-muted)' }}>Telegram ID: {player.telegram_id}</p>
        </div>
        <div style={{ marginLeft: 'auto' }}>
          <Badge variant={player.is_suspended ? 'danger' : 'success'}>
            {player.is_suspended ? 'Suspended' : 'Active'}
          </Badge>
        </div>
      </div>

      {/* Stats */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))',
          gap: 14,
          marginBottom: 20,
        }}
      >
        <StatCard
          icon="💰"
          label="Main Wallet"
          value={`${Number(player.main_wallet_balance).toFixed(2)} ETB`}
          color={C.success}
        />
        <StatCard
          icon="🎮"
          label="Play Wallet"
          value={`${Number(player.play_wallet_balance).toFixed(2)} ETB`}
          color={C.primary}
        />
        <StatCard icon="🎯" label="Total Games" value={player.total_games} color={C.info} />
        <StatCard icon="👥" label="Referrals" value={player.total_referrals} color={C.warning} />
      </div>

      {/* Info + suspend */}
      <Card style={{ marginBottom: 16 }}>
        <CardHeader title="Player Info" />
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
            gap: 16,
            marginBottom: 20,
          }}
        >
          {[
            { label: 'Phone', value: player.phone ?? '—' },
            { label: 'Verified', value: player.phone_verified ? '✓ Yes' : '✗ No' },
            { label: 'Joined', value: new Date(player.created_at).toLocaleDateString() },
          ].map(({ label, value }) => (
            <div key={label}>
              <div
                style={{
                  fontSize: 11,
                  color: 'var(--c-muted)',
                  fontWeight: 600,
                  textTransform: 'uppercase',
                  letterSpacing: '0.07em',
                  marginBottom: 4,
                }}
              >
                {label}
              </div>
              <div style={{ fontSize: 14, color: 'var(--c-text)', fontWeight: 500 }}>{value}</div>
            </div>
          ))}
        </div>
        {suspendMsg && <Alert type={suspendMsg.type}>{suspendMsg.text}</Alert>}
        <Btn variant={player.is_suspended ? 'success' : 'danger'} onClick={handleSuspendToggle} disabled={suspending}>
          {suspending ? 'Working…' : player.is_suspended ? '✓ Restore Player' : '⊘ Suspend Player'}
        </Btn>
      </Card>

      {/* Credit / Debit */}
      <Card>
        <CardHeader title="Manual Credit / Debit" subtitle="Positive to credit, negative to debit" />
        {creditMsg && <Alert type={creditMsg.type}>{creditMsg.text}</Alert>}
        <form onSubmit={handleCredit} style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 380 }}>
          <Field label="Wallet">
            <select
              style={selectCss}
              value={walletType}
              onChange={(e) => setWalletType(e.target.value as 'main' | 'play')}
            >
              <option value="main">Main Wallet (winnings)</option>
              <option value="play">Play Wallet (deposits)</option>
            </select>
          </Field>
          <Field label="Amount (ETB)" hint="Positive = credit, negative = debit">
            <input
              style={inputCss}
              type="number"
              step="any"
              placeholder="e.g. 50 or -25"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
            />
          </Field>
          <Field label="Reason">
            <input
              style={inputCss}
              type="text"
              placeholder="Reason for adjustment"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              required
            />
          </Field>
          <Btn type="submit" disabled={creditLoading}>
            {creditLoading ? 'Submitting…' : 'Apply Adjustment'}
          </Btn>
        </form>
      </Card>

      {/* Transaction History */}
      <Card style={{ marginTop: 16 }}>
        <CardHeader
          title="Transaction History"
          subtitle={`${txData?.total ?? 0} total transactions`}
          action={
            <div
              style={{
                display: 'flex',
                gap: 4,
                background: 'var(--c-bg)',
                borderRadius: 8,
                padding: 3,
                border: '1px solid var(--c-border)',
              }}
            >
              {(['all', 'deposit', 'withdrawal', 'game', 'win', 'loss'] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => {
                    setTxFilter(f);
                    setTxPage(1);
                  }}
                  style={{
                    padding: '4px 12px',
                    borderRadius: 6,
                    border: 'none',
                    cursor: 'pointer',
                    fontSize: 12,
                    fontWeight: txFilter === f ? 700 : 500,
                    background:
                      txFilter === f
                        ? f === 'win'
                          ? 'rgba(34,197,94,0.18)'
                          : f === 'loss'
                            ? 'rgba(239,68,68,0.18)'
                            : 'rgba(99,102,241,0.18)'
                        : 'transparent',
                    color:
                      txFilter === f
                        ? f === 'win'
                          ? '#4ade80'
                          : f === 'loss'
                            ? '#f87171'
                            : '#a5b4fc'
                        : 'var(--c-text-secondary)',
                    transition: 'all 0.12s',
                    textTransform: 'capitalize',
                  }}
                >
                  {f === 'all'
                    ? '📋 All'
                    : f === 'deposit'
                      ? '💰 Deposits'
                      : f === 'withdrawal'
                        ? '💸 Withdrawals'
                        : f === 'game'
                          ? '🎮 Game'
                          : f === 'win'
                            ? '🏆 Wins'
                            : '💀 Losses'}
                </button>
              ))}
            </div>
          }
        />
        {deleteMsg && <Alert type={deleteMsg.type}>{deleteMsg.text}</Alert>}
        <Table>
          <thead>
            <tr>
              <Th>Type</Th>
              <Th>Wallet</Th>
              <Th>Amount (ETB)</Th>
              <Th>Reference</Th>
              <Th>Note</Th>
              <Th>Date</Th>
              <Th right>Actions</Th>
            </tr>
          </thead>
          <tbody>
            {txLoading ? (
              <TrLoading cols={7} />
            ) : !txData?.items.length ? (
              <TrEmpty cols={7} message="No transactions yet." />
            ) : (
              txData.items.map((tx) => {
                const isCredit = [
                  'deposit',
                  'game_win',
                  'admin_credit',
                  'referral_commission',
                  'refund',
                  'bonus',
                  'ext_game_win',
                ].includes(tx.type);
                const isDeleting = deletingTxId === tx.id;
                return (
                  <tr key={tx.id}>
                    <Td>
                      <Badge variant={isCredit ? 'success' : 'danger'}>{tx.type.replace(/_/g, ' ')}</Badge>
                    </Td>
                    <Td muted>{tx.walletType}</Td>
                    <Td>
                      <span style={{ fontWeight: 700, color: isCredit ? C.success : C.danger }}>
                        {isCredit ? '+' : '-'}
                        {tx.amount.toFixed(2)}
                      </span>
                    </Td>
                    <Td muted>{tx.reference_id ?? '—'}</Td>
                    <Td muted>{tx.note ?? '—'}</Td>
                    <Td muted>{new Date(tx.created_at).toLocaleString()}</Td>
                    <Td style={{ textAlign: 'right' }}>
                      <Btn
                        size="sm"
                        variant="danger"
                        disabled={isDeleting || !!deletingTxId}
                        onClick={() => handleDeleteTransaction(tx)}
                      >
                        {isDeleting ? '…' : '🗑 Delete'}
                      </Btn>
                    </Td>
                  </tr>
                );
              })
            )}
          </tbody>
        </Table>
        {txData && Math.ceil(txData.total / txData.pageSize) > 1 && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 14 }}>
            <span style={{ fontSize: 12, color: 'var(--c-muted)', fontWeight: 600 }}>
              Page {txData.page} of {Math.ceil(txData.total / txData.pageSize)}
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              <Btn
                size="sm"
                variant="outline"
                disabled={txPage <= 1 || txLoading}
                onClick={() => setTxPage((p) => p - 1)}
              >
                ← Prev
              </Btn>
              <Btn
                size="sm"
                variant="outline"
                disabled={txPage >= Math.ceil(txData.total / txData.pageSize) || txLoading}
                onClick={() => setTxPage((p) => p + 1)}
              >
                Next →
              </Btn>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

function PlayerList({ onView }: { onView: (id: string) => void }) {
  const [players, setPlayers] = useState<AdminPlayer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [sortBy, setSortBy] = useState<'created_at' | 'balance'>('created_at');
  const [mockFilter, setMockFilter] = useState<'all' | 'mock' | 'regular'>('all');
  const [deletingAll, setDeletingAll] = useState(false);
  const [deleteAllMsg, setDeleteAllMsg] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchPlayers = useCallback((p: number, q: string, sort: string, mock: 'all' | 'mock' | 'regular') => {
    setLoading(true);
    setError(null);
    getPlayers(p, q || undefined, sort, mock)
      .then((res: any) => {
        setPlayers(res.items ?? res.players ?? []);
        setTotal(res.total ?? 0);
        setPageSize(res.pageSize ?? 20);
        setLoading(false);
      })
      .catch((e: Error) => {
        setError(e.message ?? 'Failed to load');
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    fetchPlayers(1, '', sortBy, mockFilter);
  }, [fetchPlayers, sortBy]);

  function handleSearch(e: React.ChangeEvent<HTMLInputElement>) {
    const val = e.target.value;
    setSearch(val);
    setPage(1);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => fetchPlayers(1, val, sortBy, mockFilter), 380);
  }

  function handleSortToggle() {
    const next = sortBy === 'created_at' ? 'balance' : 'created_at';
    setSortBy(next);
    setPage(1);
    fetchPlayers(1, search, next, mockFilter);
  }

  function handleMockFilter(f: 'all' | 'mock' | 'regular') {
    setMockFilter(f);
    setPage(1);
    fetchPlayers(1, search, sortBy, f);
  }

  async function handleDeleteAll() {
    const count = total;
    if (
      !window.confirm(
        `Delete ALL ${count} player${count === 1 ? '' : 's'}?\n\nThis permanently removes every player and their wallet history. This cannot be undone.`,
      )
    )
      return;
    setDeletingAll(true);
    setDeleteAllMsg(null);
    try {
      const res = await deleteAllPlayers(mockFilter === 'mock');
      setDeleteAllMsg({ type: 'success', text: `Deleted ${res.deleted} player(s).` });
      setPage(1);
      fetchPlayers(1, search, sortBy, mockFilter);
    } catch (e: unknown) {
      setDeleteAllMsg({ type: 'error', text: (e as Error).message ?? 'Failed to delete players' });
    } finally {
      setDeletingAll(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const suspendedCount = players.filter((p) => p.is_suspended).length;

  return (
    <div className="fade-in">
      <PageHeader title="Players" />

      {/* Mock / Regular filter */}
      <div style={{ display: 'flex', gap: 6, marginBottom: 16 }}>
        {(
          [
            ['all', '👥 All Players'],
            ['regular', '🧑 Regular'],
            ['mock', '🤖 Mock'],
          ] as const
        ).map(([f, label]) => (
          <button
            key={f}
            onClick={() => handleMockFilter(f)}
            style={{
              padding: '6px 16px',
              borderRadius: 8,
              border: '1px solid',
              cursor: 'pointer',
              fontSize: 13,
              fontWeight: mockFilter === f ? 700 : 500,
              background: mockFilter === f ? 'rgba(99,102,241,0.18)' : 'transparent',
              borderColor: mockFilter === f ? 'rgba(99,102,241,0.4)' : 'var(--c-border)',
              color: mockFilter === f ? '#a5b4fc' : 'var(--c-text-secondary)',
              transition: 'all 0.12s',
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
          gap: 14,
          marginBottom: 20,
        }}
      >
        <StatCard icon="👥" label="Total Players" value={total} color={C.primary} />
        <StatCard icon="✅" label="Active" value={players.length - suspendedCount} color={C.success} />
        <StatCard icon="🚫" label="Suspended" value={suspendedCount} color={C.danger} />
        <StatCard icon="📄" label="Page Size" value={pageSize} color={C.info} />
      </div>

      {error && <Alert type="error">{error}</Alert>}

      <Card>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 16,
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <span style={{ fontSize: 12, color: 'var(--c-muted)', fontWeight: 600 }}>
            {players.length} of {total} players
          </span>
          {deleteAllMsg && <Alert type={deleteAllMsg.type}>{deleteAllMsg.text}</Alert>}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ position: 'relative', flex: '1 1 260px', maxWidth: 300 }}>
              <span
                style={{
                  position: 'absolute',
                  left: 11,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  fontSize: 13,
                  pointerEvents: 'none',
                  color: 'var(--c-muted)',
                }}
              >
                🔍
              </span>
              <input
                type="search"
                placeholder="Search username or Telegram ID…"
                value={search}
                onChange={handleSearch}
                style={{ ...inputCss, paddingLeft: 34 }}
              />
            </div>
            <Btn size="sm" variant="danger" onClick={handleDeleteAll} disabled={deletingAll || !total}>
              {deletingAll ? 'Deleting…' : '🗑 Delete All Users'}
            </Btn>
          </div>
        </div>

        <Table>
          <thead>
            <tr>
              <Th>Player</Th>
              <Th>Telegram ID</Th>
              <Th>Phone</Th>
              <Th>
                <button
                  onClick={handleSortToggle}
                  style={{
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    padding: 0,
                    color: sortBy === 'balance' ? 'var(--c-primary, #6366f1)' : 'inherit',
                    fontWeight: sortBy === 'balance' ? 800 : 600,
                    fontSize: 'inherit',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  Main Wallet {sortBy === 'balance' ? '↓' : '↕'}
                </button>
              </Th>
              <Th>Play Wallet</Th>
              <Th>Status</Th>
              <Th>Joined</Th>
              <Th right>Actions</Th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <TrLoading cols={8} />
            ) : !players.length ? (
              <TrEmpty cols={8} message="No players found." />
            ) : (
              players.map((p) => (
                <tr key={p.id}>
                  <Td>
                    <span style={{ fontWeight: 600 }}>@{p.username}</span>
                    {p.is_mock && (
                      <span
                        style={{
                          marginLeft: 6,
                          fontSize: 10,
                          fontWeight: 700,
                          padding: '2px 6px',
                          borderRadius: 4,
                          background: 'rgba(234,179,8,0.12)',
                          color: '#facc15',
                          border: '1px solid rgba(234,179,8,0.2)',
                        }}
                      >
                        mock
                      </span>
                    )}
                  </Td>
                  <Td mono>{p.telegram_id}</Td>
                  <Td muted={!p.phone}>{p.phone ?? '—'}</Td>
                  <Td>
                    <span style={{ fontWeight: 600, color: '#4ade80' }}>
                      {Number(p.main_wallet_balance).toFixed(2)}
                    </span>
                  </Td>
                  <Td>
                    <span style={{ fontWeight: 600, color: '#818cf8' }}>
                      {Number(p.play_wallet_balance).toFixed(2)}
                    </span>
                  </Td>
                  <Td>
                    <Badge variant={p.is_suspended ? 'danger' : 'success'}>
                      {p.is_suspended ? 'Suspended' : 'Active'}
                    </Badge>
                  </Td>
                  <Td muted>{new Date(p.created_at).toLocaleDateString()}</Td>
                  <Td style={{ textAlign: 'right' }}>
                    <Btn size="sm" variant="ghost" onClick={() => onView(p.id)}>
                      View →
                    </Btn>
                  </Td>
                </tr>
              ))
            )}
          </tbody>
        </Table>

        {totalPages > 1 && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingTop: 14,
              flexWrap: 'wrap',
              gap: 10,
            }}
          >
            <span style={{ fontSize: 12, color: 'var(--c-muted)', fontWeight: 600 }}>
              Page {page} of {totalPages}
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              <Btn
                size="sm"
                variant="outline"
                disabled={page <= 1 || loading}
                onClick={() => {
                  const p = page - 1;
                  setPage(p);
                  fetchPlayers(p, search, sortBy, mockFilter);
                }}
              >
                ← Prev
              </Btn>
              <Btn
                size="sm"
                variant="outline"
                disabled={page >= totalPages || loading}
                onClick={() => {
                  const p = page + 1;
                  setPage(p);
                  fetchPlayers(p, search, sortBy, mockFilter);
                }}
              >
                Next →
              </Btn>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

export function PlayersPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  if (id) return <PlayerDetail playerId={id} onBack={() => navigate('/players')} />;
  return <PlayerList onView={(pid) => navigate(`/players/${pid}`)} />;
}
