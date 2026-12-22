'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Download, Filter, Search, X } from 'lucide-react';
import { PaymentStatusConfirmDialog } from '@/components/JobDialogs';
import { PaymentsTable, sortPayments, type PaymentSort } from '@/components/PaymentsTable';
import { useToast } from '@/components/Toast';
import { Button, Card, PageShell, PageTitle, cn, ui } from '@/components/ui';
import {
  PAYMENT_STATUSES,
  formatMoney,
  getPaymentTransactions,
  subscribePaymentTransactions,
  syncLateCancelPenalties,
  paymentStats,
  paymentStatusLabel,
  paymentTypeLabel,
  updatePaymentStatus,
  type PaymentStatus,
  type PaymentTransaction,
  type PaymentType,
} from '@/lib/payments';

type QuickFilter = 'all' | 'penalties' | 'payouts' | 'pending' | 'pendingPenalties';

const PAGE_SIZE = 10;

/** Prev / page numbers / next under the table. */
function Pagination({ page, pages, total, onPage }: { page: number; pages: number; total: number; onPage: (p: number) => void }) {
  if (total === 0) return null;
  const from = (page - 1) * PAGE_SIZE + 1;
  const to = Math.min(page * PAGE_SIZE, total);
  // Numbers around the current page, with the first and last always shown.
  const nums: (number | '…')[] = [];
  for (let n = 1; n <= pages; n++) {
    if (n === 1 || n === pages || Math.abs(n - page) <= 1) nums.push(n);
    else if (nums[nums.length - 1] !== '…') nums.push('…');
  }
  const btn = 'grid h-9 min-w-9 place-items-center rounded-control border px-2 text-[14px] font-medium transition';
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-4">
      <p className="text-[13.5px] text-muted">
        Showing {from}–{to} of {total}
      </p>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onPage(page - 1)}
          disabled={page <= 1}
          aria-label="Previous page"
          className={cn(btn, 'border-line text-ink hover:bg-page disabled:opacity-40')}
        >
          <ChevronLeft className="size-4" />
        </button>
        {nums.map((n, i) =>
          n === '…' ? (
            <span key={`gap${i}`} className="px-1 text-muted">
              …
            </span>
          ) : (
            <button
              key={n}
              type="button"
              onClick={() => onPage(n)}
              aria-current={n === page ? 'page' : undefined}
              className={cn(btn, n === page ? 'border-brand bg-brand text-white' : 'border-line text-ink hover:bg-page')}
            >
              {n}
            </button>
          ),
        )}
        <button
          type="button"
          onClick={() => onPage(page + 1)}
          disabled={page >= pages}
          aria-label="Next page"
          className={cn(btn, 'border-line text-ink hover:bg-page disabled:opacity-40')}
        >
          <ChevronRight className="size-4" />
        </button>
      </div>
    </div>
  );
}

function StatTile({
  label,
  value,
  note,
  tone,
  active,
  onClick,
}: {
  label: string;
  value: string;
  note?: string;
  tone: string;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex h-[92px] flex-col justify-center gap-1.5 rounded-card border bg-white px-4 text-left transition hover:border-brand/40 sm:h-[110px] sm:gap-2 sm:px-6',
        active ? 'border-brand' : 'border-line',
      )}
    >
      <span className="text-[13.5px] text-muted">{label}</span>
      <span
        title={value}
        className={cn(
          'max-w-full truncate text-[clamp(1.0625rem,0.75rem+1.4vw,1.6875rem)] leading-9 font-bold',
          tone,
        )}
      >
        {value}
      </span>
      {note ? <span className="text-[12.5px] text-muted">{note}</span> : null}
    </button>
  );
}

export default function PaymentPage() {
  const toast = useToast();
  const [list, setList] = useState<PaymentTransaction[]>(() => getPaymentTransactions());
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'all' | PaymentStatus>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | PaymentType>('all');
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all');
  const [filterOpen, setFilterOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [statusBusy, setStatusBusy] = useState<string | null>(null);
  const [statusConfirm, setStatusConfirm] = useState<{ transaction: PaymentTransaction; next: PaymentStatus } | null>(
    null,
  );
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<PaymentSort>({ key: 'lastUpdate', dir: -1 });
  const filterRef = useRef<HTMLDivElement>(null);

  const stats = useMemo(() => paymentStats(list), [list]);
  // Payouts still to be paid: drafts (job closed, not checked yet) and pending (checked, not paid).
  const pendingPayouts = useMemo(
    () => list.filter((t) => t.type === 'payout' && (t.status === 'draft' || t.status === 'pending')),
    [list],
  );
  // Penalties not settled yet (Draft + Pending).
  const pendingPenalties = useMemo(
    () => list.filter((t) => t.type === 'penalty' && (t.status === 'draft' || t.status === 'pending')),
    [list],
  );
  const pendingPenaltyTotal = pendingPenalties.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

  // Live from Firestore; also creates any missing late-cancel penalties (safe to repeat).
  useEffect(() => {
    const off = subscribePaymentTransactions(setList, (e) => toast.error(e.message || 'Could not load payments.'));
    void syncLateCancelPenalties().catch(() => undefined);
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!filterOpen) return;
    const close = (e: MouseEvent) => !filterRef.current?.contains(e.target as Node) && setFilterOpen(false);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [filterOpen]);

  const applyQuickFilter = (key: QuickFilter) => {
    setQuickFilter(key);
    setSelected(new Set());
    if (key === 'all') {
      setStatus('all');
      setTypeFilter('all');
      return;
    }
    if (key === 'penalties') {
      setStatus('all');
      setTypeFilter('penalty');
      return;
    }
    if (key === 'payouts') {
      setStatus('completed');
      setTypeFilter('payout');
      return;
    }
    if (key === 'pendingPenalties') {
      // Pending penalties: every penalty not settled yet (Draft + Pending).
      setStatus('all');
      setTypeFilter('penalty');
      return;
    }
    // Pending payouts: every payout not paid yet (Draft + Pending).
    setStatus('all');
    setTypeFilter('payout');
  };

  const setStatusFilter = (next: 'all' | PaymentStatus) => {
    setStatus(next);
    setQuickFilter('all');
    if (next === 'all') setTypeFilter('all');
    setFilterOpen(false);
    setSelected(new Set());
  };

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return list.filter(
      (t) =>
        ((quickFilter !== 'pending' && quickFilter !== 'pendingPenalties') || t.status === 'draft' || t.status === 'pending') &&
        (status === 'all' || t.status === status) &&
        (typeFilter === 'all' || t.type === typeFilter) &&
        (!needle ||
          [t.txnId, t.userName, t.jobIdLabel, t.method, paymentTypeLabel(t.type), paymentStatusLabel(t.status), formatMoney(t.amount)]
            .join(' ')
            .toLowerCase()
            .includes(needle)),
    );
  }, [list, q, status, typeFilter, quickFilter]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  // Back to page 1 when the search or filters change; stay in range when rows disappear.
  useEffect(() => setPage(1), [q, status, typeFilter, quickFilter]);
  useEffect(() => setPage((p) => Math.min(p, pages)), [pages]);
  const pageRows = useMemo(
    () => sortPayments(filtered, sort).slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [filtered, sort, page],
  );

  const requestStatusChange = (t: PaymentTransaction, next: PaymentStatus) => {
    if (next === t.status) return;
    setStatusConfirm({ transaction: t, next });
  };

  const applyStatusChange = async () => {
    if (!statusConfirm) return;
    const { transaction, next } = statusConfirm;
    setStatusBusy(transaction.id);
    try {
      await updatePaymentStatus(transaction.id, next);
      toast.success(`Transaction ${transaction.txnId} updated to ${paymentStatusLabel(next)}.`);
    } catch (e) {
      toast.error((e as Error).message || 'Could not update the payment.');
    } finally {
      setStatusBusy(null);
    }
  };

  const exportCsv = () => {
    const pick = selected.size ? filtered.filter((r) => selected.has(r.id)) : filtered;
    if (pick.length === 0) {
      toast.error('No transactions to export.');
      return;
    }
    const esc = (v: string) => `"${(v ?? '').replace(/"/g, '""')}"`;
    const head = ['Transaction ID', 'User', 'Job ID', 'Type', 'Amount', 'Method', 'Status', 'Last Update'];
    const lines = pick.map((t) =>
      [
        t.txnId,
        t.userName,
        t.jobIdLabel,
        paymentTypeLabel(t.type),
        formatMoney(t.amount),
        t.method,
        paymentStatusLabel(t.status),
        t.lastUpdate,
      ]
        .map(esc)
        .join(','),
    );
    const blob = new Blob([[head.map(esc).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kd-ascend-payments-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(
      selected.size
        ? `Exported ${pick.length} selected transaction${pick.length === 1 ? '' : 's'} to CSV.`
        : `Exported ${pick.length} transaction${pick.length === 1 ? '' : 's'} to CSV.`,
    );
  };

  return (
    <PageShell>
      <PageTitle
        title="Payment Management"
        subtitle="Payouts when a job is closed; $50 penalties when a member cancels within 24h of the shift."
      />

      <div className="grid grid-cols-1 gap-3 sm:gap-[22.5px] sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          label="Total Penalties"
          value={formatMoney(stats.totalPenalties)}
          tone="text-success"
          active={quickFilter === 'penalties'}
          onClick={() => applyQuickFilter('penalties')}
        />
        <StatTile
          label="Total Payouts"
          value={formatMoney(stats.totalPayouts)}
          tone="text-[#7c3aed]"
          active={quickFilter === 'payouts'}
          onClick={() => applyQuickFilter('payouts')}
        />
        <StatTile
          label="Pending Payouts"
          value={formatMoney(stats.pendingPayout)}
          note={`${pendingPayouts.length} payout${pendingPayouts.length === 1 ? '' : 's'} waiting to be paid`}
          tone="text-brand"
          active={quickFilter === 'pending'}
          onClick={() => applyQuickFilter('pending')}
        />
        <StatTile
          label="Pending Penalties"
          value={formatMoney(pendingPenaltyTotal)}
          note={`${pendingPenalties.length} penalt${pendingPenalties.length === 1 ? 'y' : 'ies'} not settled yet`}
          tone="text-danger"
          active={quickFilter === 'pendingPenalties'}
          onClick={() => applyQuickFilter('pendingPenalties')}
        />
      </div>

      <Card pad="default" className="flex flex-wrap items-center gap-[13.5px]">
        <div className="relative w-full min-w-0 shrink-0 basis-full sm:shrink sm:basis-0 sm:flex-1 sm:min-w-[220px]">
          <Search className="pointer-events-none absolute top-1/2 left-[18px] size-5 -translate-y-1/2 text-muted" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search transactions by ID, user, job, or method..."
            className={cn(
              'w-full rounded-control border border-field pr-10 pl-[50px] outline-none placeholder:text-[#0a0a0a]/50 focus:border-brand focus:ring-2 focus:ring-brand/15',
              ui.toolbarControl,
            )}
          />
          {q ? (
            <button
              type="button"
              onClick={() => setQ('')}
              aria-label="Clear search"
              className="absolute top-1/2 right-2 grid size-7 -translate-y-1/2 place-items-center rounded-full text-muted hover:bg-page"
            >
              <X className="size-4" />
            </button>
          ) : null}
        </div>
        <div className="relative" ref={filterRef}>
          <Button variant="outline" onClick={() => setFilterOpen((o) => !o)} className={ui.toolbarControl}>
            <Filter className="size-[18px]" />
            {status === 'all' ? 'Filter' : paymentStatusLabel(status)}
          </Button>
          {filterOpen ? (
            <div className="absolute left-0 z-20 mt-2 w-52 rounded-control sm:right-0 sm:left-auto border border-line bg-white py-1.5 shadow-lg">
              {[{ value: 'all' as const, label: 'All statuses' }, ...PAYMENT_STATUSES].map((s) => (
                <button
                  key={s.value}
                  type="button"
                  onClick={() => setStatusFilter(s.value)}
                  className="flex w-full items-center justify-between px-4 py-2 text-left text-[14.5px] text-ink hover:bg-page"
                >
                  {s.label}
                  {status === s.value ? <Check className="size-4 text-brand" /> : null}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <Button
          variant="outline"
          onClick={exportCsv}
          className={ui.toolbarControl}
          title={selected.size ? 'Export selected transactions' : 'Export the transactions shown'}
        >
          <Download className="size-[18px]" />
          Export{selected.size ? ` (${selected.size})` : ''}
        </Button>
      </Card>

      <Card className="overflow-hidden">
        <PaymentsTable
          transactions={pageRows}
          sort={sort}
          onSortChange={(next) => {
            setSort(next);
            setPage(1);
          }}
          selected={selected}
          onSelectedChange={setSelected}
          onStatusChange={requestStatusChange}
          statusBusy={statusBusy}
          emptyText={
            list.length === 0
              ? 'No transactions yet.'
              : quickFilter === 'pending'
                ? 'No pending payouts. Everything has been paid.'
                : quickFilter === 'pendingPenalties'
                  ? 'No pending penalties.'
                : 'No transactions match your search.'
          }
        />
        <Pagination page={page} pages={pages} total={filtered.length} onPage={(p) => setPage(Math.min(Math.max(1, p), pages))} />
      </Card>

      <PaymentStatusConfirmDialog
        transaction={statusConfirm?.transaction ?? null}
        nextStatus={statusConfirm?.next ?? null}
        open={!!statusConfirm}
        onClose={() => setStatusConfirm(null)}
        onConfirm={applyStatusChange}
      />
    </PageShell>
  );
}