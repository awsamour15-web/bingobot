import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { ConfigEntry, AdminAccount, CreateAdminRequest, UpdateAdminRequest, AdminRole } from '@mada/shared';
import {
  getConfig,
  updateConfig,
  getAdmins,
  createAdmin,
  updateAdmin,
  getDepositAccounts,
  createDepositAccount,
  updateDepositAccount,
  deleteDepositAccount,
  triggerBackup,
  previewCleanup,
  runCleanup,
  getJackpotStakes,
  setJackpotStakes,
} from '../lib/api';
import type { DepositAccount, CleanupPreview, CleanupResult } from '../lib/api';
import {
  Btn,
  Badge,
  Card,
  CardHeader,
  Table,
  Th,
  Td,
  TrEmpty,
  Alert,
  Field,
  PageHeader,
  inputCss,
  selectCss,
} from '../components/ui';

// ─── Shared styles ────────────────────────────────────────────────────────────

const sectionTitle: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  textTransform: 'uppercase',
  letterSpacing: '0.1em',
  color: 'var(--c-muted)',
  marginBottom: 12,
};

const statBox = (color: string): React.CSSProperties => ({
  flex: 1,
  minWidth: 120,
  padding: '14px 18px',
  borderRadius: 12,
  background: `${color}12`,
  border: `1px solid ${color}30`,
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
});

// ─── House Edge ───────────────────────────────────────────────────────────────

function HouseEdgeSection() {
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(false);
  }, []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <p style={{ fontSize: 13, color: 'var(--c-muted)', margin: 0 }}>
        Only Bingo is active. Other games have been removed.
      </p>
      {loading ? (
        <p style={{ color: 'var(--c-muted)', fontSize: 13 }}>Loading…</p>
      ) : (
        <p style={{ fontSize: 13, color: 'var(--c-muted)' }}>No configurable house edge for the remaining games.</p>
      )}
    </div>
  );
}

// ─── Cartela Settings ─────────────────────────────────────────────────────────

function CartelaLimitSection() {
  const [limit, setLimit] = useState('2');
  const [poolSize, setPoolSize] = useState('800');
  const [loading, setLoading] = useState(true);
  const [savingLimit, setSavingLimit] = useState(false);
  const [savingPool, setSavingPool] = useState(false);
  const [fbLimit, setFbLimit] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const [fbPool, setFbPool] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  useEffect(() => {
    getConfig()
      .then((data) => {
        setLimit(data.find((e) => e.key === 'max_cartelas_per_player')?.value ?? '2');
        setPoolSize(data.find((e) => e.key === 'active_cartela_count')?.value ?? '800');
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  async function saveLimit() {
    const n = parseInt(limit, 10);
    if (isNaN(n) || n < 1 || n > 10) {
      setFbLimit({ type: 'error', msg: 'Must be 1–10' });
      return;
    }
    setSavingLimit(true);
    setFbLimit(null);
    try {
      await updateConfig('max_cartelas_per_player', String(n));
      setFbLimit({ type: 'success', msg: `Max set to ${n} per player` });
    } catch (e: unknown) {
      setFbLimit({ type: 'error', msg: (e as Error).message ?? 'Failed' });
    } finally {
      setSavingLimit(false);
    }
  }

  async function savePool() {
    const n = parseInt(poolSize, 10);
    if (isNaN(n) || n < 1 || n > 800) {
      setFbPool({ type: 'error', msg: 'Must be 1–800' });
      return;
    }
    setSavingPool(true);
    setFbPool(null);
    try {
      await updateConfig('active_cartela_count', String(n));
      setFbPool({ type: 'success', msg: `Players see cartelas 1–${n}` });
    } catch (e: unknown) {
      setFbPool({ type: 'error', msg: (e as Error).message ?? 'Failed' });
    } finally {
      setSavingPool(false);
    }
  }

  if (loading) return <p style={{ color: 'var(--c-muted)', fontSize: 13 }}>Loading…</p>;

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16 }}>
      {[
        {
          label: 'Available Cartela Pool',
          icon: '🎴',
          color: '#f59e0b',
          hint: 'Players only see cartelas 1 through this number. Max 800.',
          val: poolSize,
          set: setPoolSize,
          min: 1,
          max: 800,
          saving: savingPool,
          fb: fbPool,
          onSave: savePool,
        },
        {
          label: 'Max Per Player / Round',
          icon: '👤',
          color: '#3b82f6',
          hint: 'How many cartelas one player can hold in a single round.',
          val: limit,
          set: setLimit,
          min: 1,
          max: 10,
          saving: savingLimit,
          fb: fbLimit,
          onSave: saveLimit,
        },
      ].map((item) => (
        <div
          key={item.label}
          style={{
            background: 'var(--c-bg-card)',
            border: '1px solid var(--c-border)',
            borderRadius: 14,
            padding: 20,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span
              style={{
                fontSize: 20,
                width: 38,
                height: 38,
                borderRadius: 10,
                background: `${item.color}18`,
                border: `1px solid ${item.color}30`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {item.icon}
            </span>
            <div>
              <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--c-text)' }}>{item.label}</div>
              <div style={{ fontSize: 12, color: 'var(--c-muted)', marginTop: 2 }}>{item.hint}</div>
            </div>
          </div>
          {item.fb && <Alert type={item.fb.type}>{item.fb.msg}</Alert>}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              type="number"
              min={item.min}
              max={item.max}
              value={item.val}
              onChange={(e) => item.set(e.target.value)}
              disabled={item.saving}
              style={{ ...inputCss, width: 90, fontWeight: 700, textAlign: 'center' }}
            />
            <Btn onClick={item.onSave} disabled={item.saving} fullWidth>
              {item.saving ? 'Saving…' : 'Save'}
            </Btn>
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── Channel Gate ─────────────────────────────────────────────────────────────

function ChannelSettingsSection() {
  const [channelId, setChannelId] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [fb, setFb] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  useEffect(() => {
    getConfig()
      .then((data) => {
        setChannelId(data.find((e) => e.key === 'required_channel')?.value ?? '');
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  async function handleSave() {
    setFb(null);
    const trimmed = channelId.trim();
    if (trimmed && !trimmed.startsWith('@') && !trimmed.startsWith('-100')) {
      setFb({ type: 'error', msg: 'Must start with @ (public) or -100 (private)' });
      return;
    }
    setSaving(true);
    try {
      await updateConfig('required_channel', trimmed);
      setFb({ type: 'success', msg: trimmed ? 'Channel gate enabled.' : 'Channel gate disabled.' });
    } catch (e: unknown) {
      setFb({ type: 'error', msg: (e as Error).message ?? 'Failed' });
    } finally {
      setSaving(false);
    }
  }

  const isEnabled = channelId.trim() !== '';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: 16,
          borderRadius: 12,
          border: `1px solid ${isEnabled ? 'rgba(34,197,94,0.3)' : 'rgba(100,116,139,0.2)'}`,
          background: isEnabled ? 'rgba(34,197,94,0.07)' : 'rgba(100,116,139,0.07)',
        }}
      >
        <span style={{ fontSize: 24 }}>{isEnabled ? '✅' : '⚠️'}</span>
        <div>
          <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--c-text)' }}>
            Status: {isEnabled ? 'Enabled' : 'Disabled'}
          </div>
          <div style={{ fontSize: 12, color: 'var(--c-muted)', marginTop: 2 }}>
            {isEnabled ? `Required channel: ${channelId}` : 'No membership requirement active'}
          </div>
        </div>
      </div>

      <Alert type="info">
        Make sure <strong>@f_bingobot</strong> is an admin in the channel before enabling this.
      </Alert>

      {fb && <Alert type={fb.type}>{fb.msg}</Alert>}

      {loading ? (
        <p style={{ color: 'var(--c-muted)', fontSize: 13 }}>Loading…</p>
      ) : (
        <>
          <Field label="Channel ID or Username">
            <input
              style={{ ...inputCss, fontFamily: 'monospace' }}
              type="text"
              placeholder="@YourChannel or -1001234567890"
              value={channelId}
              onChange={(e) => setChannelId(e.target.value)}
              disabled={saving}
            />
            <div style={{ fontSize: 12, color: 'var(--c-muted)', marginTop: 6, lineHeight: 1.6 }}>
              Public:{' '}
              <code style={{ background: 'var(--c-bg-secondary)', padding: '1px 5px', borderRadius: 4 }}>
                @ChannelUsername
              </code>
              {'  '}·{'  '}
              Private:{' '}
              <code style={{ background: 'var(--c-bg-secondary)', padding: '1px 5px', borderRadius: 4 }}>
                -1001234567890
              </code>
              {'  '}·{'  '}Leave empty to disable.
            </div>
          </Field>
          <div style={{ display: 'flex', gap: 10 }}>
            <Btn onClick={handleSave} disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </Btn>
            {isEnabled && (
              <Btn
                variant="danger"
                onClick={() => {
                  setChannelId('');
                  setFb(null);
                }}
                disabled={saving}
              >
                Clear
              </Btn>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ─── Access Control ───────────────────────────────────────────────────────────

function AccessControlSection({
  configKey,
  idType,
  placeholder,
}: {
  configKey: string;
  idType: 'ids' | 'usernames';
  placeholder: string;
}) {
  const [mode, setMode] = useState<'all' | 'allowlist'>('all');
  const [value, setValue] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [fb, setFb] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  useEffect(() => {
    getConfig()
      .then((data) => {
        const val = data.find((e) => e.key === configKey)?.value?.trim() ?? '';
        if (val && val !== 'all') {
          setMode('allowlist');
          setValue(val);
        } else setMode('all');
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [configKey]);

  async function save() {
    setSaving(true);
    setFb(null);
    try {
      await updateConfig(configKey, mode === 'all' ? 'all' : value.trim());
      setFb({ type: 'success', msg: mode === 'all' ? 'Open to all players.' : 'Allowlist saved.' });
    } catch (e: unknown) {
      setFb({ type: 'error', msg: (e as Error).message ?? 'Failed' });
    } finally {
      setSaving(false);
    }
  }

  const tags = value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (loading) return <p style={{ color: 'var(--c-muted)', fontSize: 13 }}>Loading…</p>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {fb && <Alert type={fb.type}>{fb.msg}</Alert>}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        {(['all', 'allowlist'] as const).map((m) => (
          <label
            key={m}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              cursor: 'pointer',
              padding: '10px 18px',
              borderRadius: 10,
              fontSize: 13,
              fontWeight: 600,
              border: `1px solid ${mode === m ? 'rgba(99,102,241,0.5)' : 'var(--c-border)'}`,
              background: mode === m ? 'rgba(99,102,241,0.1)' : 'transparent',
              color: mode === m ? '#818cf8' : 'var(--c-muted)',
              transition: 'all 0.15s',
            }}
          >
            <input type="radio" checked={mode === m} onChange={() => setMode(m)} style={{ display: 'none' }} />
            {m === 'all' ? '🌍 Open to all' : '🔒 Allowlist only'}
          </label>
        ))}
      </div>

      {mode === 'allowlist' && (
        <div>
          <Field label={idType === 'ids' ? 'Telegram IDs (comma-separated)' : 'Usernames (comma-separated)'}>
            <input
              style={inputCss}
              type="text"
              placeholder={placeholder}
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                setFb(null);
              }}
              disabled={saving}
            />
          </Field>
          {tags.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
              {tags.map((t) => (
                <span
                  key={t}
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    padding: '3px 10px',
                    borderRadius: 20,
                    background: 'rgba(129,140,248,0.12)',
                    border: '1px solid rgba(129,140,248,0.3)',
                    color: '#818cf8',
                  }}
                >
                  {idType === 'usernames' ? `@${t}` : t}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
      <div>
        <Btn onClick={save} disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </Btn>
      </div>
    </div>
  );
}

// ─── Config Table ─────────────────────────────────────────────────────────────

function ConfigSection() {
  const [entries, setEntries] = useState<ConfigEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rowStates, setRowStates] = useState<
    Record<
      string,
      {
        value: string;
        saving: boolean;
        feedback: { type: 'success' | 'error'; msg: string } | null;
      }
    >
  >({});

  useEffect(() => {
    setLoading(true);
    getConfig()
      .then((data) => {
        setEntries(data);
        const init: typeof rowStates = {};
        data.forEach((e) => {
          init[e.key] = { value: e.value, saving: false, feedback: null };
        });
        setRowStates(init);
        setLoading(false);
      })
      .catch((e: Error) => {
        setError(e.message ?? 'Failed');
        setLoading(false);
      });
  }, []);

  function setVal(key: string, value: string) {
    setRowStates((p) => (p[key] ? { ...p, [key]: { ...p[key], value, feedback: null } } : p));
  }

  async function handleSave(key: string) {
    const row = rowStates[key];
    if (!row) return;
    if (['claim_window_ms', 'call_interval_ms'].includes(key)) {
      const n = parseInt(row.value, 10);
      if (isNaN(n) || n < 1000 || n > 30000) {
        setRowStates((p) =>
          p[key] ? { ...p, [key]: { ...p[key], feedback: { type: 'error', msg: '1000–30000ms' } } } : p,
        );
        return;
      }
    }
    setRowStates((p) => (p[key] ? { ...p, [key]: { ...p[key], saving: true } } : p));
    try {
      const updated = await updateConfig(key, row.value);
      setEntries((prev) => prev.map((e) => (e.key === key ? updated : e)));
      setRowStates((p) =>
        p[key] ? { ...p, [key]: { ...p[key], saving: false, feedback: { type: 'success', msg: 'Saved' } } } : p,
      );
    } catch (e: unknown) {
      setRowStates((p) =>
        p[key]
          ? {
              ...p,
              [key]: { ...p[key], saving: false, feedback: { type: 'error', msg: (e as Error).message ?? 'Failed' } },
            }
          : p,
      );
    }
  }

  return (
    <div>
      {error && <Alert type="error">{error}</Alert>}
      {loading ? (
        <p style={{ color: 'var(--c-muted)', fontSize: 13 }}>Loading…</p>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Key</Th>
              <Th>Value</Th>
              <Th>Updated</Th>
              <Th>Action</Th>
            </tr>
          </thead>
          <tbody>
            {!entries.length ? (
              <TrEmpty cols={4} />
            ) : (
              entries.map((entry) => {
                const row = rowStates[entry.key];
                if (!row) return null;
                const isMs = ['claim_window_ms', 'call_interval_ms'].includes(entry.key);
                return (
                  <tr key={entry.key}>
                    <Td mono style={{ fontWeight: 600 }}>
                      {entry.key}
                    </Td>
                    <Td style={{ minWidth: 220 }}>
                      <input
                        style={{ ...inputCss, maxWidth: 260 }}
                        type={isMs ? 'number' : 'text'}
                        min={isMs ? 1000 : undefined}
                        max={isMs ? 30000 : undefined}
                        value={row.value}
                        onChange={(e) => setVal(entry.key, e.target.value)}
                        disabled={row.saving}
                      />
                      {row.feedback && (
                        <span
                          style={{
                            display: 'block',
                            fontSize: 11,
                            marginTop: 3,
                            color: row.feedback.type === 'success' ? '#4ade80' : '#f87171',
                          }}
                        >
                          {row.feedback.type === 'success' ? '✓' : '✗'} {row.feedback.msg}
                        </span>
                      )}
                    </Td>
                    <Td muted>{new Date(entry.updated_at).toLocaleString()}</Td>
                    <Td>
                      <Btn size="sm" onClick={() => handleSave(entry.key)} disabled={row.saving}>
                        {row.saving ? '…' : 'Save'}
                      </Btn>
                    </Td>
                  </tr>
                );
              })
            )}
          </tbody>
        </Table>
      )}
    </div>
  );
}

// ─── Admin Accounts ───────────────────────────────────────────────────────────

function AdminAccountsSection() {
  const [admins, setAdmins] = useState<AdminAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rowActions, setRowActions] = useState<Record<string, { saving: boolean; error: string | null }>>({});
  const [createUsername, setCreateUsername] = useState('');
  const [createPassword, setCreatePassword] = useState('');
  const [createRole, setCreateRole] = useState<AdminRole>('admin');
  const [creating, setCreating] = useState(false);
  const [createMsg, setCreateMsg] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  function loadAdmins() {
    setLoading(true);
    setError(null);
    getAdmins()
      .then((data) => {
        setAdmins(data);
        const init: typeof rowActions = {};
        data.forEach((a) => {
          init[a.id] = { saving: false, error: null };
        });
        setRowActions(init);
        setLoading(false);
      })
      .catch((e: Error) => {
        setError(e.message ?? 'Failed');
        setLoading(false);
      });
  }
  useEffect(() => {
    loadAdmins();
  }, []);

  async function handleToggle(admin: AdminAccount) {
    setRowActions((p) => ({ ...p, [admin.id]: { saving: true, error: null } }));
    try {
      const updated = await updateAdmin(admin.id, { is_active: !admin.is_active } as UpdateAdminRequest);
      setAdmins((p) => p.map((a) => (a.id === admin.id ? updated : a)));
      setRowActions((p) => ({ ...p, [admin.id]: { saving: false, error: null } }));
    } catch (e: unknown) {
      setRowActions((p) => ({ ...p, [admin.id]: { saving: false, error: (e as Error).message ?? 'Failed' } }));
    }
  }

  async function handleRoleChange(admin: AdminAccount, role: AdminRole) {
    setRowActions((p) => ({ ...p, [admin.id]: { saving: true, error: null } }));
    try {
      const updated = await updateAdmin(admin.id, { role } as UpdateAdminRequest);
      setAdmins((p) => p.map((a) => (a.id === admin.id ? updated : a)));
      setRowActions((p) => ({ ...p, [admin.id]: { saving: false, error: null } }));
    } catch (e: unknown) {
      setRowActions((p) => ({ ...p, [admin.id]: { saving: false, error: (e as Error).message ?? 'Failed' } }));
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!createUsername.trim() || !createPassword.trim()) {
      setCreateMsg({ type: 'error', text: 'Username and password required.' });
      return;
    }
    setCreating(true);
    setCreateMsg(null);
    try {
      const newAdmin = await createAdmin({
        username: createUsername.trim(),
        password: createPassword.trim(),
        role: createRole,
      } as CreateAdminRequest);
      setAdmins((p) => [...p, newAdmin]);
      setRowActions((p) => ({ ...p, [newAdmin.id]: { saving: false, error: null } }));
      setCreateUsername('');
      setCreatePassword('');
      setCreateRole('admin');
      setCreateMsg({ type: 'success', text: `Admin "${newAdmin.username}" created.` });
    } catch (e: unknown) {
      setCreateMsg({ type: 'error', text: (e as Error).message ?? 'Failed' });
    } finally {
      setCreating(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <Alert type="info">Role changes and deactivation require super_admin access.</Alert>
      {error && <Alert type="error">{error}</Alert>}
      {loading ? (
        <p style={{ color: 'var(--c-muted)', fontSize: 13 }}>Loading…</p>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Username</Th>
              <Th>Role</Th>
              <Th>Status</Th>
              <Th>Created</Th>
              <Th>Actions</Th>
            </tr>
          </thead>
          <tbody>
            {!admins.length ? (
              <TrEmpty cols={5} />
            ) : (
              admins.map((admin) => {
                const ra = rowActions[admin.id] ?? { saving: false, error: null };
                return (
                  <tr key={admin.id}>
                    <Td>
                      <span style={{ fontWeight: 600 }}>{admin.username}</span>
                    </Td>
                    <Td>
                      <Badge variant={admin.role === 'super_admin' ? 'primary' : 'neutral'}>
                        {admin.role === 'super_admin' ? 'Super Admin' : 'Admin'}
                      </Badge>
                    </Td>
                    <Td>
                      <Badge variant={admin.is_active ? 'success' : 'danger'}>
                        {admin.is_active ? 'Active' : 'Inactive'}
                      </Badge>
                    </Td>
                    <Td muted>{new Date(admin.created_at).toLocaleDateString()}</Td>
                    <Td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                        <select
                          style={{ ...selectCss, width: 'auto', padding: '4px 8px', fontSize: 12 }}
                          value={admin.role}
                          disabled={ra.saving}
                          onChange={(e) => handleRoleChange(admin, e.target.value as AdminRole)}
                        >
                          <option value="admin">Admin</option>
                          <option value="super_admin">Super Admin</option>
                        </select>
                        <Btn
                          size="sm"
                          variant={admin.is_active ? 'danger' : 'success'}
                          onClick={() => handleToggle(admin)}
                          disabled={ra.saving}
                        >
                          {ra.saving ? '…' : admin.is_active ? 'Deactivate' : 'Activate'}
                        </Btn>
                        {ra.error && <span style={{ fontSize: 12, color: '#f87171' }}>{ra.error}</span>}
                      </div>
                    </Td>
                  </tr>
                );
              })
            )}
          </tbody>
        </Table>
      )}

      <div style={{ borderTop: '1px solid var(--c-border)', paddingTop: 20 }}>
        <p style={sectionTitle}>Create New Admin</p>
        {createMsg && <Alert type={createMsg.type}>{createMsg.text}</Alert>}
        <form
          onSubmit={handleCreate}
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))',
            gap: 12,
            maxWidth: 680,
          }}
        >
          <Field label="Username">
            <input
              style={inputCss}
              type="text"
              placeholder="johndoe"
              value={createUsername}
              onChange={(e) => setCreateUsername(e.target.value)}
              disabled={creating}
              required
            />
          </Field>
          <Field label="Password">
            <input
              style={inputCss}
              type="password"
              placeholder="Secure password"
              value={createPassword}
              onChange={(e) => setCreatePassword(e.target.value)}
              disabled={creating}
              required
            />
          </Field>
          <Field label="Role">
            <select
              style={selectCss}
              value={createRole}
              onChange={(e) => setCreateRole(e.target.value as AdminRole)}
              disabled={creating}
            >
              <option value="admin">Admin</option>
              <option value="super_admin">Super Admin</option>
            </select>
          </Field>
          <Field label=" ">
            <Btn type="submit" disabled={creating} fullWidth>
              {creating ? 'Creating…' : '+ Create Admin'}
            </Btn>
          </Field>
        </form>
      </div>
    </div>
  );
}

// ─── Deposit Accounts ─────────────────────────────────────────────────────────

function DepositAccountsSection() {
  const [accounts, setAccounts] = useState<DepositAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newPhone, setNewPhone] = useState('');
  const [newName, setNewName] = useState('');
  const [newBank, setNewBank] = useState<'telebirr' | 'cbebirr'>('telebirr');
  const [creating, setCreating] = useState(false);
  const [createMsg, setCreateMsg] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [saving, setSaving] = useState<Record<string, boolean>>({});

  useEffect(() => {
    getDepositAccounts()
      .then((data) => {
        setAccounts(data);
        setLoading(false);
      })
      .catch((e: Error) => {
        setError(e.message);
        setLoading(false);
      });
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!newPhone.trim() || !newName.trim()) {
      setCreateMsg({ type: 'error', text: 'Phone and name required.' });
      return;
    }
    setCreating(true);
    setCreateMsg(null);
    try {
      const account = await createDepositAccount(newPhone.trim(), newName.trim(), newBank);
      setAccounts((p) => [account, ...p]);
      setNewPhone('');
      setNewName('');
      setNewBank('telebirr');
      setCreateMsg({ type: 'success', text: 'Account added.' });
    } catch (e: unknown) {
      setCreateMsg({ type: 'error', text: (e as Error).message ?? 'Failed' });
    } finally {
      setCreating(false);
    }
  }

  async function handleToggle(account: DepositAccount) {
    setSaving((p) => ({ ...p, [account.id]: true }));
    try {
      const updated = await updateDepositAccount(account.id, { is_active: !account.is_active });
      setAccounts((p) => p.map((a) => (a.id === account.id ? updated : a)));
    } finally {
      setSaving((p) => ({ ...p, [account.id]: false }));
    }
  }

  async function handleDelete(id: string) {
    if (!window.confirm('Delete this deposit account?')) return;
    setSaving((p) => ({ ...p, [id]: true }));
    try {
      await deleteDepositAccount(id);
      setAccounts((p) => p.filter((a) => a.id !== id));
    } finally {
      setSaving((p) => ({ ...p, [id]: false }));
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <p style={{ fontSize: 13, color: 'var(--c-muted)', margin: 0 }}>
        Active accounts are shown to players at random when they deposit.
      </p>
      {error && <Alert type="error">{error}</Alert>}
      {loading ? (
        <p style={{ color: 'var(--c-muted)', fontSize: 13 }}>Loading…</p>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Phone</Th>
              <Th>Name</Th>
              <Th>Status</Th>
              <Th>Actions</Th>
            </tr>
          </thead>
          <tbody>
            {!accounts.length ? (
              <TrEmpty cols={4} />
            ) : (
              accounts.map((a) => (
                <tr key={a.id}>
                  <Td mono>{a.phone}</Td>
                  <Td>{a.name}</Td>
                  <Td>
                    <Badge variant={a.is_active ? 'success' : 'neutral'}>{a.is_active ? 'Active' : 'Inactive'}</Badge>
                  </Td>
                  <Td>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <Btn
                        size="sm"
                        variant={a.is_active ? 'danger' : 'success'}
                        onClick={() => handleToggle(a)}
                        disabled={saving[a.id] ?? false}
                      >
                        {saving[a.id] ? '…' : a.is_active ? 'Deactivate' : 'Activate'}
                      </Btn>
                      <Btn
                        size="sm"
                        variant="danger"
                        onClick={() => handleDelete(a.id)}
                        disabled={saving[a.id] ?? false}
                      >
                        Delete
                      </Btn>
                    </div>
                  </Td>
                </tr>
              ))
            )}
          </tbody>
        </Table>
      )}

      <div style={{ borderTop: '1px solid var(--c-border)', paddingTop: 20 }}>
        <p style={sectionTitle}>Add Deposit Account</p>
        {createMsg && <Alert type={createMsg.type}>{createMsg.text}</Alert>}
        <form
          onSubmit={handleCreate}
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))',
            gap: 12,
            maxWidth: 700,
          }}
        >
          <Field label="Phone">
            <input
              style={inputCss}
              type="text"
              placeholder="0912345678"
              value={newPhone}
              onChange={(e) => setNewPhone(e.target.value)}
              disabled={creating}
              required
            />
          </Field>
          <Field label="Account Name">
            <input
              style={inputCss}
              type="text"
              placeholder="Abebe Zewude"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              disabled={creating}
              required
            />
          </Field>
          <Field label="Bank">
            <select
              style={selectCss}
              value={newBank}
              onChange={(e) => setNewBank(e.target.value as 'telebirr' | 'cbebirr')}
              disabled={creating}
            >
              <option value="telebirr">Telebirr</option>
              <option value="cbebirr">CBE Birr</option>
            </select>
          </Field>
          <Field label=" ">
            <Btn type="submit" disabled={creating} fullWidth>
              {creating ? 'Adding…' : '+ Add'}
            </Btn>
          </Field>
        </form>
      </div>
    </div>
  );
}

// ─── Cashback Settings ────────────────────────────────────────────────────────

function CashbackSection() {
  type GameCfg = {
    key: string;
    label: string;
    icon: string;
    color: string;
    enabled: boolean;
    pct: string;
    setEnabled: (v: boolean) => void;
    setPct: (v: string) => void;
  };

  const [bingo, setBingo] = useState({ enabled: false, pct: '5' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [fb, setFb] = useState<Record<string, { type: 'success' | 'error'; msg: string } | null>>({});

  const setters: Record<string, (v: { enabled: boolean; pct: string }) => void> = {
    bingo: setBingo,
  };

  useEffect(() => {
    getConfig()
      .then((data) => {
        const get = (key: string, fallback: string) => data.find((e) => e.key === key)?.value ?? fallback;
        setBingo({ enabled: get('cashback_bingo_enabled', 'false') === 'true', pct: get('cashback_bingo_pct', '5') });
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  async function save(gameKey: string, enabled: boolean, pct: string) {
    const n = parseFloat(pct);
    if (isNaN(n) || n < 0 || n > 50) {
      setFb((p) => ({ ...p, [gameKey]: { type: 'error', msg: 'Percentage must be 0–50' } }));
      return;
    }
    setSaving((p) => ({ ...p, [gameKey]: true }));
    setFb((p) => ({ ...p, [gameKey]: null }));
    try {
      await Promise.all([
        updateConfig(`cashback_${gameKey}_enabled`, String(enabled)),
        updateConfig(`cashback_${gameKey}_pct`, String(n)),
      ]);
      setFb((p) => ({
        ...p,
        [gameKey]: { type: 'success', msg: enabled ? `Enabled — ${n}% cashback on losses` : 'Disabled' },
      }));
    } catch (e: unknown) {
      setFb((p) => ({ ...p, [gameKey]: { type: 'error', msg: (e as Error).message ?? 'Failed' } }));
    } finally {
      setSaving((p) => ({ ...p, [gameKey]: false }));
    }
  }

  const states: Record<string, { enabled: boolean; pct: string }> = {
    bingo: bingo,
  };

  const games: Array<{ key: string; label: string; icon: string; color: string }> = [
    { key: 'bingo', label: 'Bingo', icon: '🎯', color: '#6366f1' },
  ];

  if (loading) return <p style={{ color: 'var(--c-muted)', fontSize: 13 }}>Loading…</p>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <p style={{ fontSize: 13, color: 'var(--c-muted)', margin: 0 }}>
        Cashback returns a % of each losing bet to the player's play wallet. Credited automatically after each loss.
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 16 }}>
        {games.map((g) => {
          const state = states[g.key]!;
          const setter = setters[g.key]!;
          return (
            <div
              key={g.key}
              style={{
                background: 'var(--c-bg-card)',
                border: `1px solid ${state.enabled ? g.color + '40' : 'var(--c-border)'}`,
                borderRadius: 14,
                padding: 20,
                display: 'flex',
                flexDirection: 'column',
                gap: 14,
                transition: 'border-color 0.2s',
              }}
            >
              {/* Header */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span
                    style={{
                      fontSize: 20,
                      width: 38,
                      height: 38,
                      borderRadius: 10,
                      background: `${g.color}18`,
                      border: `1px solid ${g.color}30`,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {g.icon}
                  </span>
                  <span style={{ fontWeight: 700, fontSize: 15, color: 'var(--c-text)' }}>{g.label}</span>
                </div>
                {/* Toggle */}
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <div
                    onClick={() => setter({ ...state, enabled: !state.enabled })}
                    style={{
                      width: 44,
                      height: 24,
                      borderRadius: 12,
                      position: 'relative',
                      cursor: 'pointer',
                      background: state.enabled ? g.color : 'var(--c-border)',
                      transition: 'background 0.2s',
                    }}
                  >
                    <div
                      style={{
                        position: 'absolute',
                        top: 3,
                        left: state.enabled ? 23 : 3,
                        width: 18,
                        height: 18,
                        borderRadius: '50%',
                        background: '#fff',
                        transition: 'left 0.2s',
                      }}
                    />
                  </div>
                  <span style={{ fontSize: 12, fontWeight: 600, color: state.enabled ? g.color : 'var(--c-muted)' }}>
                    {state.enabled ? 'ON' : 'OFF'}
                  </span>
                </label>
              </div>

              {/* Cashback % */}
              <div>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 11,
                    color: 'var(--c-muted)',
                    marginBottom: 6,
                  }}
                >
                  <span>0% (none)</span>
                  <span>50% (max)</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={50}
                  step={1}
                  value={state.pct}
                  onChange={(e) => setter({ ...state, pct: e.target.value })}
                  disabled={!state.enabled || saving[g.key]}
                  style={{ width: '100%', accentColor: g.color, opacity: state.enabled ? 1 : 0.4 }}
                />
              </div>

              {fb[g.key] && <Alert type={fb[g.key]!.type}>{fb[g.key]!.msg}</Alert>}

              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <div style={{ ...statBox(g.color) }}>
                  <span style={{ fontSize: 9, color: 'var(--c-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                    Cashback
                  </span>
                  <span style={{ fontSize: 18, fontWeight: 900, color: g.color }}>{state.pct}%</span>
                </div>
                <input
                  type="number"
                  min={0}
                  max={50}
                  step={0.5}
                  value={state.pct}
                  onChange={(e) => setter({ ...state, pct: e.target.value })}
                  disabled={!state.enabled || saving[g.key]}
                  style={{
                    ...inputCss,
                    width: 72,
                    textAlign: 'center',
                    fontWeight: 700,
                    opacity: state.enabled ? 1 : 0.5,
                  }}
                />
                <span style={{ fontSize: 12, color: 'var(--c-muted)' }}>%</span>
                <Btn onClick={() => save(g.key, state.enabled, state.pct)} disabled={!!saving[g.key]} fullWidth>
                  {saving[g.key] ? 'Saving…' : 'Save'}
                </Btn>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── Backup ───────────────────────────────────────────────────────────────────

const BACKUP_INTERVAL_MS = 5 * 60 * 60 * 1000; // 5 hours
const LAST_BACKUP_KEY = 'lastAutoBackupAt';

function BackupSection() {
  const [status, setStatus] = useState<'idle' | 'running' | 'success' | 'error'>('idle');
  const [msg, setMsg] = useState<string | null>(null);
  const [lastBackup, setLastBackup] = useState<Date | null>(() => {
    const v = localStorage.getItem(LAST_BACKUP_KEY);
    return v ? new Date(v) : null;
  });
  const [nextIn, setNextIn] = useState<string>('');
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const doBackup = useCallback(async (auto = false) => {
    setStatus('running');
    setMsg(auto ? 'Auto-backup running…' : 'Creating backup…');
    try {
      const blob = await triggerBackup();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
      a.href = url;
      a.download = `backup_${ts}.json`;
      a.click();
      URL.revokeObjectURL(url);
      const now = new Date();
      localStorage.setItem(LAST_BACKUP_KEY, now.toISOString());
      setLastBackup(now);
      setStatus('success');
      setMsg(auto ? 'Auto-backup downloaded successfully.' : 'Backup downloaded.');
      setTimeout(() => {
        setStatus('idle');
        setMsg(null);
      }, 4000);
    } catch (e: unknown) {
      setStatus('error');
      setMsg((e as Error).message ?? 'Backup failed');
      setTimeout(() => {
        setStatus('idle');
        setMsg(null);
      }, 5000);
    }
  }, []);

  // Auto-backup every 5 hours
  useEffect(() => {
    // Schedule next backup relative to last backup time
    const scheduleNext = () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
      const last = localStorage.getItem(LAST_BACKUP_KEY);
      const delay = last
        ? Math.max(0, BACKUP_INTERVAL_MS - (Date.now() - new Date(last).getTime()))
        : BACKUP_INTERVAL_MS;

      intervalRef.current = setInterval(() => {
        doBackup(true);
        scheduleNext();
      }, delay);
    };
    scheduleNext();

    // Countdown display
    countdownRef.current = setInterval(() => {
      const last = localStorage.getItem(LAST_BACKUP_KEY);
      if (!last) {
        setNextIn('in 5h 0m');
        return;
      }
      const elapsed = Date.now() - new Date(last).getTime();
      const remaining = Math.max(0, BACKUP_INTERVAL_MS - elapsed);
      const h = Math.floor(remaining / 3600000);
      const m = Math.floor((remaining % 3600000) / 60000);
      setNextIn(`in ${h}h ${m}m`);
    }, 10000);

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
      if (countdownRef.current) clearInterval(countdownRef.current);
    };
  }, [doBackup]);

  // Init countdown display
  useEffect(() => {
    const last = localStorage.getItem(LAST_BACKUP_KEY);
    if (!last) {
      setNextIn('in 5h 0m');
      return;
    }
    const elapsed = Date.now() - new Date(last).getTime();
    const remaining = Math.max(0, BACKUP_INTERVAL_MS - elapsed);
    const h = Math.floor(remaining / 3600000);
    const m = Math.floor((remaining % 3600000) / 60000);
    setNextIn(`in ${h}h ${m}m`);
  }, []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <p style={{ fontSize: 13, color: 'var(--c-muted)', margin: 0 }}>
        Downloads a full JSON snapshot of all database tables. Auto-backup runs every 5 hours while this page is open.
      </p>

      {/* Status cards */}
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
        <div style={statBox('#6366f1')}>
          <span style={{ fontSize: 9, color: 'var(--c-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
            Auto-backup
          </span>
          <span style={{ fontSize: 15, fontWeight: 800, color: '#818cf8' }}>Every 5h</span>
        </div>
        <div style={statBox('#4ade80')}>
          <span style={{ fontSize: 9, color: 'var(--c-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
            Next backup
          </span>
          <span style={{ fontSize: 15, fontWeight: 800, color: '#4ade80' }}>{nextIn || '—'}</span>
        </div>
        <div style={statBox('#f59e0b')}>
          <span style={{ fontSize: 9, color: 'var(--c-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
            Last backup
          </span>
          <span style={{ fontSize: 13, fontWeight: 700, color: '#fbbf24' }}>
            {lastBackup ? lastBackup.toLocaleString() : 'Never'}
          </span>
        </div>
      </div>

      {msg && <Alert type={status === 'error' ? 'error' : status === 'success' ? 'success' : 'info'}>{msg}</Alert>}

      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <Btn onClick={() => doBackup(false)} disabled={status === 'running'}>
          {status === 'running' ? '⏳ Backing up…' : '⬇️ Backup Now'}
        </Btn>
        {status === 'success' && <span style={{ fontSize: 13, color: '#4ade80', fontWeight: 600 }}>✓ Done</span>}
      </div>

      <div
        style={{
          padding: 16,
          borderRadius: 12,
          background: 'rgba(99,102,241,0.06)',
          border: '1px solid rgba(99,102,241,0.2)',
          fontSize: 13,
          color: 'var(--c-muted)',
          lineHeight: 1.7,
        }}
      >
        <strong style={{ color: 'var(--c-text)' }}>Note:</strong> The auto-backup only runs while this admin panel is
        open in a browser tab. For off-platform backups that run regardless, use the GitHub Actions workflow at{' '}
        <code style={{ background: 'var(--c-bg-secondary)', padding: '1px 5px', borderRadius: 4, fontSize: 12 }}>
          .github/workflows/backup-database.yml
        </code>
      </div>
    </div>
  );
}

// ─── Database Cleanup ─────────────────────────────────────────────────────────

const CLEANUP_LABELS: Record<string, string> = {
  expired_reservations: 'Expired cartela reservations',
  promotion_logs: 'Promotion logs',
  deposit_attempts: 'Deposit attempts',
  gregmorn_transactions: 'Gregmorn transactions',
  gregmorn_sessions: 'Gregmorn sessions',
  round_entries: 'Bingo round entries',
  called_numbers: 'Called numbers',
  round_winners: 'Round winners',
  bingo_rounds: 'Bingo rounds',
};

function CleanupSection() {
  const [days, setDays] = useState(30);
  const [preview, setPreview] = useState<CleanupPreview | null>(null);
  const [result, setResult] = useState<CleanupResult | null>(null);
  const [phase, setPhase] = useState<'idle' | 'previewing' | 'confirming' | 'running' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function handlePreview() {
    setPhase('previewing');
    setError(null);
    setResult(null);
    setPreview(null);
    try {
      const data = await previewCleanup(days);
      setPreview(data);
      setPhase('confirming');
    } catch (e: unknown) {
      setError((e as Error).message ?? 'Preview failed');
      setPhase('idle');
    }
  }

  async function handleRun() {
    setPhase('running');
    setError(null);
    try {
      const data = await runCleanup(days);
      setResult(data);
      setPhase('done');
    } catch (e: unknown) {
      setError((e as Error).message ?? 'Cleanup failed');
      setPhase('confirming');
    }
  }

  const totalPreview = preview ? Object.values(preview.counts).reduce((a, b) => a + b, 0) : 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <p style={{ fontSize: 13, color: 'var(--c-muted)', margin: 0 }}>
        Safely delete old game history and logs to free up database storage. Financial records (wallets, transactions,
        players) are never touched.
      </p>

      {/* Warning */}
      <div
        style={{
          padding: 14,
          borderRadius: 12,
          background: 'rgba(251,191,36,0.07)',
          border: '1px solid rgba(251,191,36,0.3)',
          fontSize: 13,
          color: 'var(--c-muted)',
          lineHeight: 1.7,
          display: 'flex',
          gap: 10,
        }}
      >
        <span style={{ fontSize: 18, flexShrink: 0 }}>⚠️</span>
        <div>
          <strong style={{ color: '#fbbf24' }}>Irreversible.</strong> Take a backup before running cleanup. Deleted
          records cannot be recovered.
        </div>
      </div>

      {/* Days selector */}
      <div
        style={{
          background: 'var(--c-bg-secondary)',
          borderRadius: 12,
          padding: '16px 20px',
          display: 'flex',
          alignItems: 'center',
          gap: 16,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              textTransform: 'uppercase',
              color: 'var(--c-muted)',
              letterSpacing: '0.08em',
            }}
          >
            Keep data from last
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              type="number"
              min={7}
              max={365}
              value={days}
              onChange={(e) => {
                setDays(Math.max(7, parseInt(e.target.value) || 30));
                setPhase('idle');
                setPreview(null);
                setResult(null);
              }}
              style={{ ...inputCss, width: 80, fontWeight: 800, fontSize: 18, textAlign: 'center' }}
            />
            <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--c-text)' }}>days</span>
          </div>
        </div>
        {[7, 14, 30, 60, 90].map((d) => (
          <button
            key={d}
            onClick={() => {
              setDays(d);
              setPhase('idle');
              setPreview(null);
              setResult(null);
            }}
            style={{
              padding: '6px 14px',
              borderRadius: 8,
              border: `1px solid ${days === d ? '#6366f1' : 'var(--c-border)'}`,
              background: days === d ? 'rgba(99,102,241,0.15)' : 'transparent',
              color: days === d ? '#818cf8' : 'var(--c-muted)',
              fontWeight: 600,
              fontSize: 12,
              cursor: 'pointer',
              transition: 'all 0.15s',
            }}
          >
            {d}d
          </button>
        ))}
      </div>

      {error && <Alert type="error">{error}</Alert>}

      {/* Preview results */}
      {preview && phase !== 'done' && (
        <div
          style={{
            background: 'var(--c-bg-card)',
            border: '1px solid var(--c-border)',
            borderRadius: 14,
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              padding: '14px 20px',
              borderBottom: '1px solid var(--c-border)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <span style={{ fontWeight: 700, fontSize: 14, color: 'var(--c-text)' }}>
              Preview — records to be deleted
            </span>
            <span
              style={{
                fontSize: 12,
                fontWeight: 700,
                padding: '3px 10px',
                borderRadius: 20,
                background: totalPreview > 0 ? 'rgba(239,68,68,0.1)' : 'rgba(74,222,128,0.1)',
                color: totalPreview > 0 ? '#f87171' : '#4ade80',
                border: `1px solid ${totalPreview > 0 ? 'rgba(239,68,68,0.3)' : 'rgba(74,222,128,0.3)'}`,
              }}
            >
              {totalPreview.toLocaleString()} total rows
            </span>
          </div>
          <div
            style={{
              padding: '12px 20px',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
              gap: 8,
            }}
          >
            {Object.entries(preview.counts).map(([key, count]) => (
              <div
                key={key}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '6px 10px',
                  borderRadius: 8,
                  background: count > 0 ? 'rgba(239,68,68,0.05)' : 'rgba(74,222,128,0.04)',
                  border: `1px solid ${count > 0 ? 'rgba(239,68,68,0.15)' : 'rgba(74,222,128,0.1)'}`,
                }}
              >
                <span style={{ fontSize: 12, color: 'var(--c-muted)' }}>{CLEANUP_LABELS[key] ?? key}</span>
                <span style={{ fontSize: 13, fontWeight: 700, color: count > 0 ? '#f87171' : '#4ade80' }}>
                  {count.toLocaleString()}
                </span>
              </div>
            ))}
          </div>
          <div
            style={{
              padding: '10px 20px',
              borderTop: '1px solid var(--c-border)',
              fontSize: 12,
              color: 'var(--c-muted)',
            }}
          >
            Cutoff date: {new Date(preview.cutoff).toLocaleString()}
          </div>
        </div>
      )}

      {/* Done results */}
      {result && phase === 'done' && (
        <div
          style={{
            padding: 20,
            borderRadius: 14,
            background: 'rgba(74,222,128,0.06)',
            border: '1px solid rgba(74,222,128,0.25)',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 24 }}>✅</span>
            <div>
              <div style={{ fontWeight: 800, fontSize: 16, color: '#4ade80' }}>
                Cleanup complete — {result.totalDeleted.toLocaleString()} rows deleted
              </div>
              <div style={{ fontSize: 12, color: 'var(--c-muted)', marginTop: 2 }}>
                Kept data from the last {result.daysToKeep} days
              </div>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 6 }}>
            {Object.entries(result.deleted)
              .filter(([, v]) => v > 0)
              .map(([key, count]) => (
                <div
                  key={key}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    padding: '5px 10px',
                    borderRadius: 8,
                    background: 'rgba(74,222,128,0.07)',
                    border: '1px solid rgba(74,222,128,0.15)',
                  }}
                >
                  <span style={{ fontSize: 12, color: 'var(--c-muted)' }}>{CLEANUP_LABELS[key] ?? key}</span>
                  <span style={{ fontSize: 12, fontWeight: 700, color: '#4ade80' }}>–{count.toLocaleString()}</span>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* Action buttons */}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        {(phase === 'idle' || phase === 'previewing') && (
          <Btn onClick={handlePreview} disabled={phase === 'previewing'}>
            {phase === 'previewing' ? '⏳ Scanning…' : '🔍 Preview Cleanup'}
          </Btn>
        )}
        {phase === 'confirming' && (
          <>
            <Btn variant="danger" onClick={handleRun}>
              🗑️ Delete {totalPreview.toLocaleString()} rows
            </Btn>
            <Btn
              onClick={() => {
                setPhase('idle');
                setPreview(null);
              }}
            >
              Cancel
            </Btn>
          </>
        )}
        {phase === 'running' && <Btn disabled>⏳ Deleting…</Btn>}
        {phase === 'done' && (
          <Btn
            onClick={() => {
              setPhase('idle');
              setPreview(null);
              setResult(null);
            }}
          >
            Run Again
          </Btn>
        )}
      </div>
    </div>
  );
}

// ─── Daily Spin Bonus ─────────────────────────────────────────────────────────

function DailySpinSection() {
  const [amount, setAmount] = useState('5');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [fb, setFb] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  useEffect(() => {
    getConfig()
      .then((data) => {
        setAmount(data.find((e) => e.key === 'daily_spin_amount')?.value ?? '5');
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  async function handleSave() {
    const n = parseFloat(amount);
    if (isNaN(n) || n < 1 || n > 10000) {
      setFb({ type: 'error', msg: 'Amount must be between 1 and 10,000 ETB' });
      return;
    }
    setSaving(true);
    setFb(null);
    try {
      await updateConfig('daily_spin_amount', String(n));
      setFb({ type: 'success', msg: `Daily spin bonus set to ${n} ETB` });
    } catch (e: unknown) {
      setFb({ type: 'error', msg: (e as Error).message ?? 'Failed' });
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p style={{ color: 'var(--c-muted)', fontSize: 13 }}>Loading…</p>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 420 }}>
      <p style={{ fontSize: 13, color: 'var(--c-muted)', margin: 0 }}>
        Every player gets this fixed amount added to their play wallet when they spin once per day. Changes take effect
        immediately on the next spin.
      </p>

      <div
        style={{
          background: 'var(--c-bg-card)',
          border: '1px solid var(--c-border)',
          borderRadius: 14,
          padding: 20,
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span
            style={{
              fontSize: 22,
              width: 44,
              height: 44,
              borderRadius: 12,
              background: 'rgba(245,158,11,0.12)',
              border: '1px solid rgba(245,158,11,0.25)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            🎡
          </span>
          <div>
            <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--c-text)' }}>Spin Prize Amount</div>
            <div style={{ fontSize: 12, color: 'var(--c-muted)', marginTop: 2 }}>
              All players receive the same fixed prize per spin
            </div>
          </div>
          <div
            style={{
              marginLeft: 'auto',
              padding: '10px 16px',
              borderRadius: 10,
              background: 'rgba(245,158,11,0.1)',
              border: '1px solid rgba(245,158,11,0.25)',
            }}
          >
            <span
              style={{
                fontSize: 9,
                display: 'block',
                color: 'var(--c-muted)',
                fontWeight: 700,
                textTransform: 'uppercase',
              }}
            >
              Current
            </span>
            <span style={{ fontSize: 20, fontWeight: 900, color: '#f59e0b' }}>{parseFloat(amount) || 5} ETB</span>
          </div>
        </div>

        {fb && <Alert type={fb.type}>{fb.msg}</Alert>}

        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input
            type="number"
            min={1}
            max={10000}
            step={1}
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              setFb(null);
            }}
            disabled={saving}
            style={{ ...inputCss, width: 100, fontWeight: 700, textAlign: 'center' }}
          />
          <span style={{ fontSize: 13, color: 'var(--c-muted)' }}>ETB</span>
          <Btn onClick={handleSave} disabled={saving} fullWidth>
            {saving ? 'Saving…' : 'Save'}
          </Btn>
        </div>
      </div>
    </div>
  );
}

// ─── Jackpot Stakes ───────────────────────────────────────────────────────────

const KNOWN_STAKES = [10, 20, 50, 100, 500];

function JackpotSection() {
  const [enabled, setEnabled] = useState<number[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [fb, setFb] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  useEffect(() => {
    getJackpotStakes()
      .then((r) => {
        setEnabled(r.stakes);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  function toggle(stake: number) {
    setEnabled((prev) => (prev.includes(stake) ? prev.filter((s) => s !== stake) : [...prev, stake]));
    setFb(null);
  }

  async function handleSave() {
    setSaving(true);
    setFb(null);
    try {
      await setJackpotStakes(enabled);
      setFb({
        type: 'success',
        msg: `Saved — jackpot enabled for: ${enabled.length ? enabled.map((s) => `${s} ብር`).join(', ') : 'none'}`,
      });
    } catch (e: unknown) {
      setFb({ type: 'error', msg: (e as Error).message ?? 'Failed' });
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p style={{ color: 'var(--c-muted)', fontSize: 13 }}>Loading…</p>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 480 }}>
      <p style={{ fontSize: 13, color: 'var(--c-muted)', margin: 0 }}>
        Toggle the progressive jackpot banner for each stake level. Only enabled stakes will show the jackpot banner to
        players.
      </p>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {KNOWN_STAKES.map((stake) => {
          const isOn = enabled.includes(stake);
          return (
            <div
              key={stake}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '14px 18px',
                borderRadius: 12,
                background: isOn ? 'rgba(124,58,237,0.1)' : 'var(--c-bg-card)',
                border: `1px solid ${isOn ? 'rgba(124,58,237,0.4)' : 'var(--c-border)'}`,
                transition: 'all 0.15s',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span style={{ fontSize: 18 }}>🎁</span>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--c-text)' }}>{stake} ብር stake</div>
                  <div style={{ fontSize: 11, color: 'var(--c-muted)', marginTop: 1 }}>
                    {isOn ? 'Jackpot banner visible to players' : 'No jackpot banner shown'}
                  </div>
                </div>
              </div>
              <button
                onClick={() => toggle(stake)}
                style={{
                  width: 48,
                  height: 26,
                  borderRadius: 999,
                  border: 'none',
                  cursor: 'pointer',
                  background: isOn ? '#7c3aed' : 'rgba(148,163,184,0.2)',
                  position: 'relative',
                  transition: 'background 0.2s',
                }}
                aria-label={`Toggle jackpot for ${stake} birr`}
              >
                <span
                  style={{
                    position: 'absolute',
                    top: 3,
                    left: isOn ? 'calc(100% - 22px)' : 3,
                    width: 20,
                    height: 20,
                    borderRadius: '50%',
                    background: '#fff',
                    transition: 'left 0.2s',
                    boxShadow: '0 1px 4px rgba(0,0,0,0.25)',
                  }}
                />
              </button>
            </div>
          );
        })}
      </div>

      {fb && <Alert type={fb.type}>{fb.msg}</Alert>}
      <div>
        <Btn onClick={handleSave} disabled={saving}>
          {saving ? 'Saving…' : 'Save Changes'}
        </Btn>
      </div>
    </div>
  );
}

// ─── Maintenance Mode ─────────────────────────────────────────────────────────

function MaintenanceSection() {
  const [enabled, setEnabled] = useState(false);
  const [bypassId, setBypassId] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [fb, setFb] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  useEffect(() => {
    getConfig()
      .then((data) => {
        setEnabled(data.find((e) => e.key === 'maintenance_enabled')?.value === 'true');
        setBypassId(data.find((e) => e.key === 'maintenance_bypass_player_id')?.value ?? '');
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  async function handleSave() {
    setSaving(true);
    setFb(null);
    try {
      await updateConfig('maintenance_enabled', enabled ? 'true' : 'false');
      await updateConfig('maintenance_bypass_player_id', bypassId.trim());
      setFb({ type: 'success', msg: 'Maintenance settings saved' });
    } catch (e: unknown) {
      setFb({ type: 'error', msg: (e as Error).message ?? 'Failed to save' });
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p style={{ color: 'var(--c-muted)', fontSize: 13 }}>Loading…</p>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24, maxWidth: 480 }}>
      {fb && <Alert type={fb.type}>{fb.msg}</Alert>}

      <div
        style={{
          background: enabled ? 'rgba(239,68,68,0.08)' : 'rgba(34,197,94,0.08)',
          border: `1px solid ${enabled ? 'rgba(239,68,68,0.3)' : 'rgba(34,197,94,0.3)'}`,
          borderRadius: 12,
          padding: '16px 20px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
        }}
      >
        <div>
          <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--c-text)' }}>Maintenance Mode</div>
          <div style={{ fontSize: 12, color: 'var(--c-muted)', marginTop: 4 }}>
            {enabled ? '🔴 All users see the maintenance screen (except bypass user)' : '🟢 App is live for all users'}
          </div>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', cursor: 'pointer', gap: 8 }}>
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            style={{ width: 18, height: 18, cursor: 'pointer' }}
          />
          <span style={{ fontSize: 13, color: 'var(--c-text)', fontWeight: 600 }}>
            {enabled ? 'Enabled' : 'Disabled'}
          </span>
        </label>
      </div>

      <Field
        label="Bypass Player ID"
        hint="This player will still see the app during maintenance. Paste their player UUID from the Players page."
      >
        <input
          style={inputCss}
          value={bypassId}
          onChange={(e) => setBypassId(e.target.value)}
          placeholder="e.g. a1b2c3d4-..."
        />
      </Field>

      <div>
        <Btn onClick={handleSave} disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </Btn>
      </div>
    </div>
  );
}

// ─── Bonus / Feature Toggles ─────────────────────────────────────────────────

function FeatureToggleSection() {
  const [cartelaBonus, setCartelaBonus] = useState(false);
  const [spinEnabled, setSpinEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [fb, setFb] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  useEffect(() => {
    getConfig()
      .then((data) => {
        // Backend treats a missing key as enabled (default true); only 'false' disables.
        setCartelaBonus(data.find((e) => e.key === 'cartela_bonus_enabled')?.value !== 'false');
        setSpinEnabled(data.find((e) => e.key === 'spin_enabled')?.value !== 'false');
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  async function save() {
    setSaving(true);
    setFb(null);
    try {
      await updateConfig('cartela_bonus_enabled', cartelaBonus ? 'true' : 'false');
      await updateConfig('spin_enabled', spinEnabled ? 'true' : 'false');
      setFb({ type: 'success', msg: 'Feature toggles saved' });
    } catch (e: unknown) {
      setFb({ type: 'error', msg: (e as Error).message ?? 'Failed to save' });
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p style={{ color: 'var(--c-muted)', fontSize: 13 }}>Loading…</p>;

  const ToggleCard = ({
    label,
    hint,
    icon,
    color,
    bgColor,
    enabled,
    onToggle,
  }: {
    label: string;
    hint: string;
    icon: string;
    color: string;
    bgColor: string;
    enabled: boolean;
    onToggle: () => void;
  }) => (
    <div
      style={{
        background: 'var(--c-bg-card)',
        border: '1px solid var(--c-border)',
        borderRadius: 14,
        padding: 20,
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        flex: 1,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span
          style={{
            fontSize: 20,
            width: 38,
            height: 38,
            borderRadius: 10,
            background: bgColor,
            border: `1px solid ${color}30`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {icon}
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--c-text)' }}>{label}</div>
          <div style={{ fontSize: 12, color: 'var(--c-muted)', marginTop: 2 }}>{hint}</div>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', cursor: 'pointer', gap: 8, flexShrink: 0 }}>
          <input
            type="checkbox"
            checked={enabled}
            onChange={onToggle}
            style={{ width: 18, height: 18, cursor: 'pointer' }}
          />
          <span style={{ fontSize: 13, fontWeight: 600 }}>{enabled ? 'Enabled' : 'Disabled'}</span>
        </label>
      </div>
    </div>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 900 }}>
      <p style={{ fontSize: 13, color: 'var(--c-muted)', margin: 0 }}>
        Enable or disable bonus features across the app. Changes take effect immediately.
      </p>

      {fb && <Alert type={fb.type}>{fb.msg}</Alert>}

      <div style={{ display: 'flex', gap: 16 }}>
        <ToggleCard
          label="Free Cartela Bonus"
          hint="Award a free cartela (stake returned) to a random player on stake-10 rounds with more than 10 players."
          icon="🎫"
          color="#3b82f6"
          bgColor="rgba(59,130,246,0.14)"
          enabled={cartelaBonus}
          onToggle={() => setCartelaBonus((v) => !v)}
        />
        <ToggleCard
          label="Daily Spin"
          hint="Allow players to claim their once-per-day spin prize. When disabled, spin is hidden and claims are rejected."
          icon="🎡"
          color="#f59e0b"
          bgColor="rgba(245,158,11,0.14)"
          enabled={spinEnabled}
          onToggle={() => setSpinEnabled((v) => !v)}
        />
      </div>

      <div>
        <Btn onClick={save} disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </Btn>
      </div>
    </div>
  );
}

// ─── Settings Page — tabbed layout ───────────────────────────────────────────

const TABS = [
  { key: 'house_edge', label: 'House Edge', icon: '🎰' },
  { key: 'cashback', label: 'Cashback', icon: '💰' },
  { key: 'daily_spin', label: 'Daily Spin', icon: '🎡' },
  { key: 'bonus_toggles', label: 'Bonuses', icon: '🏆' },
  { key: 'jackpot', label: 'Jackpot', icon: '🎁' },
  { key: 'cartela', label: 'Cartela', icon: '🎴' },
  { key: 'channel', label: 'Channel Gate', icon: '📢' },
  { key: 'access', label: 'Access Control', icon: '🔒' },
  { key: 'deposits', label: 'Deposit Accounts', icon: '💳' },
  { key: 'config', label: 'Raw Config', icon: '⚙️' },
  { key: 'admins', label: 'Admin Accounts', icon: '👤' },
  { key: 'backup', label: 'Backup', icon: '💾' },
  { key: 'cleanup', label: 'DB Cleanup', icon: '🧹' },
  { key: 'maintenance', label: 'Maintenance', icon: '🔧' },
] as const;

type TabKey = (typeof TABS)[number]['key'];

export function SettingsPage() {
  const [activeTab, setActiveTab] = useState<TabKey>('house_edge');

  return (
    <div className="fade-in" style={{ display: 'flex', flexDirection: 'column', width: '100%', margin: 0 }}>
      <style>{`
        .settings-layout { width: 100%; }
        /* Override Layout's .main-content > * max-width constraint */
        .main-content .fade-in { max-width: 100% !important; margin: 0 !important; }
        @media (max-width: 640px) {
          .settings-layout { flex-direction: column !important; }
          .settings-sidebar { flex-direction: row !important; overflow-x: auto; border-right: none !important; border-bottom: 1px solid var(--c-border) !important; padding: 8px !important; gap: 4px !important; }
          .settings-tab-btn { flex-direction: row !important; padding: 8px 12px !important; white-space: nowrap; border-radius: 8px !important; }
          .settings-tab-icon { font-size: 14px !important; }
          .settings-tab-label { font-size: 12px !important; }
        }
      `}</style>

      <PageHeader title="Settings" />

      <div
        className="settings-layout"
        style={{
          display: 'flex',
          gap: 0,
          width: '100%',
          background: 'var(--c-bg-card)',
          border: '1px solid var(--c-border)',
          borderRadius: 16,
          overflow: 'hidden',
          minHeight: 'calc(100vh - 160px)',
        }}
      >
        {/* Sidebar */}
        <nav
          className="settings-sidebar"
          style={{
            width: 200,
            flexShrink: 0,
            display: 'flex',
            flexDirection: 'column',
            borderRight: '1px solid var(--c-border)',
            padding: 12,
            gap: 2,
            background: 'rgba(0,0,0,0.15)',
          }}
        >
          {TABS.map((tab) => {
            const isActive = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                className="settings-tab-btn"
                onClick={() => setActiveTab(tab.key)}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  gap: 4,
                  padding: '10px 14px',
                  borderRadius: 10,
                  border: 'none',
                  cursor: 'pointer',
                  transition: 'all 0.15s',
                  textAlign: 'left',
                  background: isActive ? 'rgba(99,102,241,0.15)' : 'transparent',
                  borderLeft: isActive ? '3px solid #6366f1' : '3px solid transparent',
                }}
              >
                <span className="settings-tab-icon" style={{ fontSize: 16 }}>
                  {tab.icon}
                </span>
                <span
                  className="settings-tab-label"
                  style={{
                    fontSize: 12,
                    fontWeight: isActive ? 700 : 500,
                    color: isActive ? '#818cf8' : 'var(--c-muted)',
                    lineHeight: 1.2,
                  }}
                >
                  {tab.label}
                </span>
              </button>
            );
          })}
        </nav>

        {/* Content */}
        <div style={{ flex: 1, padding: 28, overflowY: 'auto', minWidth: 0, width: '100%' }}>
          {/* Section header */}
          {(() => {
            const tab = TABS.find((t) => t.key === activeTab)!;
            return (
              <div style={{ marginBottom: 24, paddingBottom: 16, borderBottom: '1px solid var(--c-border)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span
                    style={{
                      fontSize: 22,
                      width: 44,
                      height: 44,
                      borderRadius: 12,
                      background: 'rgba(99,102,241,0.12)',
                      border: '1px solid rgba(99,102,241,0.25)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {tab.icon}
                  </span>
                  <div>
                    <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: 'var(--c-text)' }}>{tab.label}</h2>
                  </div>
                </div>
              </div>
            );
          })()}

          {activeTab === 'house_edge' && <HouseEdgeSection />}
          {activeTab === 'cashback' && <CashbackSection />}
          {activeTab === 'daily_spin' && <DailySpinSection />}
          {activeTab === 'bonus_toggles' && <FeatureToggleSection />}
          {activeTab === 'jackpot' && <JackpotSection />}
          {activeTab === 'cartela' && <CartelaLimitSection />}
          {activeTab === 'channel' && <ChannelSettingsSection />}
          {activeTab === 'access' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 32 }}>
              <p style={{ fontSize: 13, color: 'var(--c-muted)', margin: 0 }}>
                Only Bingo and Bonus Spin are active. No additional access controls required.
              </p>
            </div>
          )}
          {activeTab === 'deposits' && <DepositAccountsSection />}
          {activeTab === 'config' && <ConfigSection />}
          {activeTab === 'admins' && <AdminAccountsSection />}
          {activeTab === 'backup' && <BackupSection />}
          {activeTab === 'cleanup' && <CleanupSection />}
          {activeTab === 'maintenance' && <MaintenanceSection />}
        </div>
      </div>
    </div>
  );
}
