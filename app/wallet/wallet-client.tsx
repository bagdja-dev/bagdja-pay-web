'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState, type UIEvent } from 'react';
import { getLanguageFromUrl, getTranslations } from '../../src/lib/translations';
import {
  adoptLoginToken,
  errorMessage,
  format,
  formatDateTime,
  formatMoney,
  localeOf,
  payFetch,
  PayApiError,
  redirectToLogin,
} from '../../src/lib/pay-api';
import { Button, colors, Field, Muted, Notice, Panel, PayShell, TextInput } from '../../src/components/pay/ui';

/** Bentuk dompet dari `GET /wallets/me` (angka bisa datang sebagai string desimal). */
type Wallet = {
  id: string;
  currency_code: string;
  balance: number | string;
  held_balance: number | string;
  withdrawal_held_balance?: number | string | null;
  is_active: boolean;
};

type WalletTransaction = {
  id: string;
  amount: number | string;
  type: string;
  description: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string | null;
  currency: string | null;
};

type TransactionPage = {
  data: WalletTransaction[];
  meta: { totalItems: number; totalPages: number; currentPage: number };
};

type ReturnTarget = { url: string; label: string };
type BalanceTab = 'available' | 'held' | 'withdrawing';

const PAGE_SIZE = 20;
const MIN_TOPUP = 10_000;
const MAX_TOPUP = 100_000_000;
const TOPUP_PRESETS = [50_000, 100_000, 250_000, 500_000];

/**
 * Nominal yang ditampilkan: WITHDRAWAL_SETTLED mencatat pengurangan di
 * `metadata.held_delta` (dana sudah dipindah ke tertahan saat diajukan),
 * pola yang sama dengan halaman wallet admin.
 */
function displayAmount(transaction: WalletTransaction): number {
  const settled = Number(transaction.metadata?.held_delta);
  if (transaction.type === 'WITHDRAWAL_SETTLED' && Number.isFinite(settled) && settled < 0) return settled;
  return Number(transaction.amount);
}

function amountColor(transaction: WalletTransaction, amount: number): string {
  if (transaction.type === 'WITHDRAWAL_HOLD') return colors.accent;
  if (amount > 0) return colors.success;
  if (amount < 0) return colors.danger;
  return colors.muted;
}

function onlyDigits(value: string): string {
  return value.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 12);
}

function WalletClientContent() {
  const searchParams = useSearchParams();
  const lang = getLanguageFromUrl(searchParams);
  const translations = getTranslations(lang).wallet;
  const t = translations.dashboard;
  const common = translations.common;
  const locale = localeOf(lang);

  const [authRequired, setAuthRequired] = useState(false);
  const [wallet, setWallet] = useState<Wallet | null | undefined>(undefined);
  const [fatal, setFatal] = useState<string | null>(null);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [meta, setMeta] = useState<TransactionPage['meta'] | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [balanceTab, setBalanceTab] = useState<BalanceTab>('available');
  const [topupOpen, setTopupOpen] = useState(false);
  const [topupDigits, setTopupDigits] = useState('');
  const [busy, setBusy] = useState<'topup' | 'withdraw' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [returnTarget, setReturnTarget] = useState<ReturnTarget | null>(null);

  const handleError = useCallback(
    (err: unknown): string | null => {
      if (err instanceof PayApiError && err.status === 401) {
        setAuthRequired(true);
        return null;
      }
      return errorMessage(err, translations.errors, common.genericError);
    },
    [common.genericError, translations.errors],
  );

  const load = useCallback(async () => {
    setFatal(null);
    try {
      const [wallets, page] = await Promise.all([
        payFetch<Wallet[]>('/api/wallet/balance'),
        payFetch<TransactionPage>(`/api/wallet/transactions?page=1&size=${PAGE_SIZE}`),
      ]);
      const idr = Array.isArray(wallets) ? wallets.find((item) => item.currency_code === 'IDR') ?? null : null;
      setWallet(idr);
      setTransactions(page.data ?? []);
      setMeta(page.meta ?? null);
    } catch (err) {
      const message = handleError(err);
      if (message) setFatal(message);
    }
  }, [handleError]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        await adoptLoginToken();
      } catch {
        /* token login tidak valid: load() akan meminta login ulang */
      }
      if (!cancelled) await load();
    })();
    return () => {
      cancelled = true;
    };
  }, [load]);

  // Tombol kembali opsional untuk app pemanggil — URL divalidasi ke redirect URI app.
  useEffect(() => {
    const clientId = searchParams.get('client_id');
    const returnUrl = searchParams.get('returnUrl');
    if (!clientId || !returnUrl) return;
    void payFetch<{ valid: boolean; appName?: string }>(
      `/api/apps/return-url?clientId=${encodeURIComponent(clientId)}&url=${encodeURIComponent(returnUrl)}`,
    )
      .then((result) => {
        if (result.valid) setReturnTarget({ url: returnUrl, label: format(common.backToApp, { app: result.appName || clientId }) });
      })
      .catch(() => undefined);
  }, [searchParams, common.backToApp]);

  const loadMore = async () => {
    if (loadingMore || !meta || meta.currentPage >= meta.totalPages) return;
    setLoadingMore(true);
    try {
      const page = await payFetch<TransactionPage>(
        `/api/wallet/transactions?page=${meta.currentPage + 1}&size=${PAGE_SIZE}`,
      );
      setTransactions((current) => [...current, ...(page.data ?? [])]);
      setMeta(page.meta ?? null);
    } catch (err) {
      const message = handleError(err);
      if (message) setActionError(message);
    } finally {
      setLoadingMore(false);
    }
  };

  const submitTopup = async () => {
    const amount = Number(topupDigits);
    if (!Number.isSafeInteger(amount) || amount < MIN_TOPUP || amount > MAX_TOPUP) {
      setActionError(t.topupInvalid);
      return;
    }
    setBusy('topup');
    setActionError(null);
    try {
      const result = await payFetch<{ checkoutUrl?: string }>('/api/wallet/topup', {
        method: 'POST',
        body: { amount, lang },
      });
      if (!result.checkoutUrl) throw new Error(common.genericError);
      window.location.assign(result.checkoutUrl);
    } catch (err) {
      const message = handleError(err);
      if (message) setActionError(message);
      setBusy(null);
    }
  };

  const openWithdraw = async () => {
    setBusy('withdraw');
    setActionError(null);
    try {
      const session = await payFetch<{ url?: string }>('/api/wallet/withdraw', { method: 'POST', body: { lang } });
      if (!session.url) throw new Error(common.genericError);
      window.location.assign(session.url);
    } catch (err) {
      const message = handleError(err);
      if (message) setActionError(message);
      setBusy(null);
    }
  };

  const money = (value: number | string) => formatMoney(Number(value), 'IDR', locale);
  const topupStatus = searchParams.get('topup');
  const withdrawalStatus = searchParams.get('withdrawal');
  const held = wallet ? Number(wallet.held_balance) : 0;
  const withdrawing = wallet ? Number(wallet.withdrawal_held_balance ?? 0) : 0;
  const typeLabels = t.types as Record<string, string>;
  const balanceTabs: Array<{ key: BalanceTab; label: string; amount: number; hint: string }> = [
    { key: 'available', label: t.tabAvailable, amount: wallet ? Number(wallet.balance) : 0, hint: t.availableHint },
    { key: 'held', label: t.tabHeld, amount: held, hint: t.heldHint },
    { key: 'withdrawing', label: t.tabWithdrawing, amount: withdrawing, hint: t.withdrawingHint },
  ];
  const activeBalance = balanceTabs.find((tab) => tab.key === balanceTab) ?? balanceTabs[0];
  const activeTitle = { available: t.balance, held: t.held, withdrawing: t.withdrawing }[activeBalance.key];

  // Muat halaman berikutnya otomatis saat daftar riwayat di-scroll mendekati bawah.
  const onHistoryScroll = (event: UIEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 120) void loadMore();
  };

  return (
    <PayShell title={t.title} maxWidth={560} fitViewport>
      {topupStatus === 'success' && <Notice tone="success">{t.topupSuccess}</Notice>}
      {topupStatus === 'failure' && <Notice tone="error">{t.topupFailure}</Notice>}
      {withdrawalStatus === 'complete' && <Notice tone="success">{t.withdrawalComplete}</Notice>}
      {fatal && <Notice tone="error">{fatal}</Notice>}

      {authRequired ? (
        <>
          <Muted>{common.loginRequired}</Muted>
          <Button onClick={redirectToLogin}>{common.loginWithBagdja}</Button>
        </>
      ) : wallet === undefined ? (
        !fatal && <Muted>{common.loading}</Muted>
      ) : (
        <>
          <Panel>
            <div
              role="tablist"
              aria-label={t.balance}
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: 4,
                padding: 4,
                borderRadius: 10,
                backgroundColor: colors.field,
              }}
            >
              {balanceTabs.map((tab) => {
                const active = tab.key === activeBalance.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setBalanceTab(tab.key)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 6,
                      padding: '0.45rem 0.5rem',
                      border: 'none',
                      borderRadius: 7,
                      backgroundColor: active ? colors.panel : 'transparent',
                      boxShadow: active ? `inset 0 0 0 1px ${colors.border}` : 'none',
                      color: active ? colors.text : colors.muted,
                      fontSize: '0.8rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {tab.label}
                    {tab.key !== 'available' && tab.amount > 0 && (
                      <span aria-hidden style={{ width: 6, height: 6, borderRadius: 999, backgroundColor: colors.accent }} />
                    )}
                  </button>
                );
              })}
            </div>
            <div role="tabpanel" style={{ display: 'grid', gap: '0.35rem', marginTop: '0.5rem' }}>
              <span style={{ fontSize: '0.75rem', fontWeight: 600, color: colors.muted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                {activeTitle}
              </span>
              <span style={{ fontSize: '2rem', fontWeight: 700, color: colors.text, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }}>
                {money(activeBalance.amount)}
              </span>
              <span style={{ fontSize: '0.8rem', color: colors.muted }}>{activeBalance.hint}</span>
            </div>
            {!wallet && <Muted>{t.noWallet}</Muted>}
          </Panel>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
            <Button
              disabled={busy !== null}
              onClick={() => {
                setActionError(null);
                setTopupOpen((open) => !open);
              }}
            >
              {t.topup}
            </Button>
            <Button variant="secondary" disabled={busy !== null || !wallet || Number(wallet.balance) <= 0} onClick={() => void openWithdraw()}>
              {busy === 'withdraw' ? t.opening : t.withdraw}
            </Button>
          </div>

          {topupOpen && (
            <Panel>
              <strong style={{ color: colors.text, fontSize: '0.95rem' }}>{t.topupTitle}</strong>
              <Field label={t.topupAmount} hint={t.topupHint}>
                <TextInput
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="100.000"
                  value={topupDigits ? Number(topupDigits).toLocaleString('id-ID') : ''}
                  onChange={(event) => setTopupDigits(onlyDigits(event.target.value))}
                  disabled={busy !== null}
                />
              </Field>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                {TOPUP_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    disabled={busy !== null}
                    onClick={() => setTopupDigits(String(preset))}
                    style={{
                      padding: '0.35rem 0.75rem',
                      borderRadius: 999,
                      border: `1px solid ${topupDigits === String(preset) ? colors.accent : colors.border}`,
                      backgroundColor: colors.field,
                      color: colors.text,
                      fontSize: '0.8rem',
                      cursor: 'pointer',
                    }}
                  >
                    {money(preset)}
                  </button>
                ))}
              </div>
              <Button disabled={busy !== null || !topupDigits} onClick={() => void submitTopup()}>
                {busy === 'topup' ? t.opening : t.topupSubmit}
              </Button>
            </Panel>
          )}

          {actionError && <Notice tone="error">{actionError}</Notice>}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem' }}>
            <strong style={{ color: colors.text, fontSize: '0.95rem' }}>{t.history}</strong>
            <Button variant="link" onClick={() => window.location.assign(`/wallet/pin?lang=${lang}&returnTo=${encodeURIComponent(`/wallet?lang=${lang}`)}`)}>
              {t.pin}
            </Button>
          </div>

          {transactions.length === 0 ? (
            <Muted>{t.historyEmpty}</Muted>
          ) : (
            <div
              onScroll={onHistoryScroll}
              style={{
                // Mengisi sisa tinggi kartu (PayShell fitViewport); min 160px di layar pendek.
                flex: '1 1 auto',
                minHeight: 160,
                overflowY: 'auto',
                scrollbarWidth: 'thin',
                scrollbarColor: `${colors.border} transparent`,
                overscrollBehavior: 'contain',
                paddingRight: 6,
                marginRight: -6,
                borderTop: `1px solid ${colors.border}`,
                borderBottom: `1px solid ${colors.border}`,
              }}
            >
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid' }}>
              {transactions.map((transaction) => {
                const amount = displayAmount(transaction);
                const typeLabel = typeLabels[transaction.type] ?? transaction.type;
                return (
                  <li
                    key={transaction.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                      gap: '0.75rem',
                      padding: '0.7rem 0',
                      borderBottom: `1px solid ${colors.border}`,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ color: colors.text, fontSize: '0.875rem', fontWeight: 600, overflowWrap: 'anywhere' }}>
                        {transaction.description || typeLabel}
                      </div>
                      <div style={{ color: colors.muted, fontSize: '0.75rem', marginTop: 2 }}>
                        {transaction.description ? `${typeLabel} · ` : ''}
                        {transaction.created_at ? formatDateTime(transaction.created_at, locale) : '—'}
                      </div>
                    </div>
                    <div
                      style={{
                        color: amountColor(transaction, amount),
                        fontSize: '0.875rem',
                        fontWeight: 700,
                        whiteSpace: 'nowrap',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {amount > 0 ? '+' : ''}
                      {formatMoney(amount, transaction.currency ?? 'IDR', locale)}
                    </div>
                  </li>
                );
              })}
            </ul>
              {meta && meta.currentPage < meta.totalPages && (
                <div style={{ padding: '0.75rem 0' }}>
                  <Button variant="secondary" disabled={loadingMore} onClick={() => void loadMore()}>
                    {loadingMore ? common.loading : t.loadMore}
                  </Button>
                </div>
              )}
            </div>
          )}

          <Muted>{t.allApps}</Muted>
          {returnTarget && (
            <Button variant="secondary" onClick={() => window.location.assign(returnTarget.url)}>
              {returnTarget.label}
            </Button>
          )}
        </>
      )}
    </PayShell>
  );
}

export function WalletClient() {
  return (
    <Suspense
      fallback={
        <div style={{ minHeight: '100vh', backgroundColor: colors.page, color: colors.muted, padding: '2rem' }}>…</div>
      }
    >
      <WalletClientContent />
    </Suspense>
  );
}
