'use client';

/**
 * "Import from document": the server reads the file, the officer checks and corrects the
 * rows, and nothing is saved until Confirm. Items not in the document are left as they are.
 */

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { readBudgetDocument, importBudgetRows, apiErrorCode, apiErrorStatus, type ManagedBudgetItem } from '@/lib/api';
import { checkRows, toDraft, type DraftRow, type RowStatus } from '@/lib/budgetImport';
import { BUDGET_CHANNEL } from '@/lib/features';

const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPT = '.pdf,.docx';
const COLORS: Record<RowStatus, [string, string]> = {
  new: ['#dbeafe', '#1e40af'],
  changed: ['#dcfce7', '#166534'],
  unchanged: ['#f1f5f9', '#475569'],
  unclear: ['#fef3c7', '#92400e'],
  invalid: ['#fee2e2', '#991b1b'],
};

export default function BudgetImport({ items, canManage, onSaved }: {
  items: ManagedBudgetItem[];
  canManage: boolean;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<DraftRow[] | null>(null);
  // The officer's own ticks. Until then, only clear new and changed rows are ticked.
  const [ticks, setTicks] = useState<Record<number, boolean>>({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  const checked = useMemo(() => (rows ? checkRows(rows, items, canManage) : []), [rows, items, canManage]);
  const included = checked.map((c, i) => c.payload !== null && (ticks[i] ?? c.status !== 'unclear'));
  const count = included.filter(Boolean).length;
  const money = (n: number) => `₹${n.toLocaleString('en-IN')}`;

  const close = () => { setRows(null); setTicks({}); setError(''); };

  const problem = (err: unknown) => {
    const code = apiErrorStatus(err) === 413 ? 'TOO_LARGE' : apiErrorStatus(err) === 429 && !apiErrorCode(err) ? 'RATE_LIMITED' : apiErrorCode(err);
    return t(`budgetImport.errors.${code || 'UNREADABLE'}`, { defaultValue: t('budgetImport.errors.UNREADABLE') });
  };

  const choose = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    close();
    setSaved(false);
    if (file.size > MAX_BYTES) return setError(t('budgetImport.errors.TOO_LARGE'));
    setBusy('reading');
    try {
      const { data } = await readBudgetDocument(file);
      setRows(data.rows.map(toDraft));
    } catch (err) {
      setError(problem(err));
    } finally {
      setBusy('');
    }
  };

  const confirm = async () => {
    setBusy('saving');
    setError('');
    try {
      const { data } = await importBudgetRows(checked.filter((_, i) => included[i]).map((c) => c.payload!));
      close();
      setSaved(true);
      toast.success(t('budgetImport.done', { added: data.created, changed: data.updated }));
      onSaved();
      if (typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel(BUDGET_CHANNEL);
        channel.postMessage('changed');
        channel.close();
      }
    } catch (err) {
      const code = apiErrorCode(err);
      if (code === 'STALE') onSaved(); // show the latest values to compare with
      setError(t(`budgetImport.errors.${code}`, { defaultValue: t('budgetImport.errors.save') }));
    } finally {
      setBusy('');
    }
  };

  const edit = (index: number, field: 'year' | 'department' | 'category' | 'allocated' | 'spent', value: string) => {
    setRows((list) => list!.map((row, i) => (i === index ? { ...row, [field]: value, touched: [...row.touched, field] } : row)));
  };

  const input = (index: number, field: 'year' | 'department' | 'category' | 'allocated' | 'spent', label: string, old?: string, locked = false) => (
    <label style={{ display: 'block', fontSize: '0.72rem', color: '#64748b' }}>
      {label}
      <input className="form-input" data-field={field} value={rows![index][field]} disabled={locked}
        inputMode={field === 'department' || field === 'category' ? 'text' : 'decimal'}
        onChange={(e) => edit(index, field, e.target.value)} />
      {old !== undefined && <span style={{ display: 'block' }}>{t('budgetImport.old', { value: old })}</span>}
    </label>
  );

  return (
    <div style={{ marginBottom: 20 }}>
      <label className="btn-secondary" style={{ display: 'inline-block', cursor: busy ? 'wait' : 'pointer' }}>
        {busy === 'reading' ? t('budgetImport.reading') : t('budgetImport.button')}
        <input id="budget-import-file" type="file" accept={ACCEPT} disabled={Boolean(busy)} onChange={choose}
          style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }} />
      </label>
      <p style={{ fontSize: '0.75rem', color: '#64748b', margin: '6px 0 0' }}>{t('budgetImport.hint')}</p>
      {error && <p role="alert" style={{ color: '#b91c1c', fontSize: '0.85rem' }}>{error}</p>}
      {saved && <p role="status" style={{ fontSize: '0.85rem' }}><Link href="/budget" style={{ color: '#1d4ed8', fontWeight: 700 }}>{t('budgetImport.see_totals')}</Link></p>}

      {rows && (
        <section data-testid="import-preview" aria-label={t('budgetImport.preview')} style={{ border: '1.5px solid #cbd5e1', borderRadius: 10, padding: 12, marginTop: 10 }}>
          <h3 style={{ fontSize: '1rem', fontWeight: 800, margin: '0 0 4px' }}>{t('budgetImport.preview')}</h3>
          <p style={{ fontSize: '0.8rem', color: '#475569', margin: '0 0 8px' }}>{t(canManage ? 'budgetImport.intro' : 'budgetImport.intro_spent')}</p>
          <datalist id="budget-import-departments">{[...new Set(items.map((i) => i.department))].map((d) => <option key={d} value={d} />)}</datalist>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {rows.map((row, index) => {
              const c = checked[index];
              return (
                <li key={index} data-testid="import-row" data-status={c.status} style={{ borderTop: '1px solid #e2e8f0', padding: '10px 0' }}>
                  <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
                    <input type="checkbox" checked={included[index]} disabled={!c.payload}
                      onChange={(e) => setTicks((all) => ({ ...all, [index]: e.target.checked }))} />
                    <span style={{ background: COLORS[c.status][0], color: COLORS[c.status][1], borderRadius: 8, padding: '2px 8px', fontSize: '0.75rem', fontWeight: 700 }}>
                      {t(`budgetImport.status.${c.status}`)}
                    </span>
                    <span style={{ fontSize: '0.75rem', color: '#64748b' }}>{t('budgetImport.save_row')}</span>
                  </label>
                  <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
                    {input(index, 'year', t('budget.manage.year'))}
                    {input(index, 'department', t('budget.manage.department'))}
                    {input(index, 'category', t('budget.manage.category'))}
                    {input(index, 'allocated', t('budget.manage.allocated'), c.match ? money(c.match.allocated_amount) : undefined, !canManage)}
                    {input(index, 'spent', t('budget.manage.spent'), c.match ? money(c.match.spent_amount) : undefined)}
                  </div>
                  {c.reasons.map((reason) => (
                    <p key={reason} style={{ margin: '4px 0 0', fontSize: '0.78rem', color: COLORS[c.status === 'invalid' ? 'invalid' : 'unclear'][1] }}>
                      {t(`budgetImport.reasons.${reason}`)}
                    </p>
                  ))}
                </li>
              );
            })}
          </ul>
          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            <button type="button" id="budget-import-confirm" className="btn-primary" disabled={!count || Boolean(busy)} onClick={confirm}>
              {busy === 'saving' ? t('common.loading') : t('budgetImport.confirm', { rows: count })}
            </button>
            <button type="button" id="budget-import-cancel" className="btn-secondary" disabled={busy === 'saving'} onClick={close}>{t('budget.manage.cancel')}</button>
          </div>
        </section>
      )}
    </div>
  );
}
