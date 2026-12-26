'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { getManagedBudget, addBudgetItem, updateBudgetItem, apiErrorCode, ManagedBudgetItem } from '@/lib/api';
import { isTooLong } from '@/lib/limits';
import toast from 'react-hot-toast';
import BudgetImport from '@/components/BudgetImport';

const EMPTY = { fiscal_year: String(new Date().getFullYear()), department: '', category: '', description: '', allocated: '', spent: '0' };
const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;

/**
 * Officers add and edit budget items (amounts in rupees). Without budget.manage only the
 * spent amount can be changed. The server checks every value and permission again.
 */
export default function BudgetManager({ canManage }: { canManage: boolean }) {
  const { t, i18n } = useTranslation();
  const [items, setItems] = useState<ManagedBudgetItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<ManagedBudgetItem | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    getManagedBudget()
      .then(({ data }) => { setItems(data.items); setFailed(false); })
      .catch(() => { setItems(null); setFailed(true); });
  }, []);
  useEffect(() => { load(); }, [load]);

  const money = (n: number) => `₹${n.toLocaleString('en-IN')}`;
  const reset = () => { setEditing(null); setForm(EMPTY); setError(''); };
  const edit = (item: ManagedBudgetItem) => {
    setEditing(item);
    setError('');
    setForm({
      fiscal_year: String(item.fiscal_year), department: item.department, category: item.category,
      description: item.description || '', allocated: String(item.allocated_amount), spent: String(item.spent_amount),
    });
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const { department, category, description, allocated, spent } = form;
    const valid = /^\d{4}$/.test(form.fiscal_year) && department.trim() && category.trim()
      && !isTooLong(department, 'budget_name') && !isTooLong(category, 'budget_name') && !isTooLong(description, 'budget_description')
      && AMOUNT.test(allocated) && AMOUNT.test(spent) && Number(allocated) > 0 && Number(spent) <= Number(allocated);
    if (!valid) return setError(t('budget.manage.invalid'));
    setError('');
    setSaving(true);
    const input = {
      fiscal_year: Number(form.fiscal_year), department, category, description,
      allocated_amount: Number(allocated), spent_amount: Number(spent),
    };
    try {
      if (editing) await updateBudgetItem(editing.id, canManage ? input : { spent_amount: input.spent_amount });
      else await addBudgetItem(input);
      toast.success(t(editing ? 'budget.manage.saved' : 'budget.manage.added'));
      reset();
      load();
    } catch (err) {
      setError(t(apiErrorCode(err) === 'DUPLICATE' ? 'budget.manage.duplicate' : 'budget.manage.failed'));
    } finally {
      setSaving(false);
    }
  };

  const field = (name: keyof typeof EMPTY, label: string, locked = !canManage) => (
    <div>
      <label className="form-label" htmlFor={`budget-${name}`}>{label}</label>
      <input id={`budget-${name}`} className="form-input" value={form[name]} disabled={locked}
        inputMode={name === 'department' || name === 'category' || name === 'description' ? 'text' : 'decimal'}
        onChange={(e) => setForm({ ...form, [name]: e.target.value })} />
    </div>
  );

  return (
    <section id="budget-manager" className="civic-card" style={{ padding: 24, marginBottom: 40, overflowX: 'auto' }}>
      <h2 style={{ fontSize: '1.2rem', fontWeight: 700, marginBottom: 16 }}>{t('budget.manage.title')}</h2>
      {items && <BudgetImport items={items} canManage={canManage} onSaved={load} />}
      {(canManage || editing) && (
        <form onSubmit={save} noValidate style={{ marginBottom: 20 }}>
          {error && <p role="alert" style={{ color: '#b91c1c', fontSize: '0.85rem' }}>{error}</p>}
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', marginBottom: 12 }}>
            {field('fiscal_year', t('budget.manage.year'))}
            {field('department', t('budget.manage.department'))}
            {field('category', t('budget.manage.category'))}
            {field('description', t('budget.manage.description'))}
            {field('allocated', t('budget.manage.allocated'))}
            {field('spent', t('budget.manage.spent'), false)}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="submit" id="budget-save" className="btn-primary" disabled={saving}>
              {saving ? t('common.loading') : t(editing ? 'budget.manage.save' : 'budget.manage.add')}
            </button>
            {editing && <button type="button" className="btn-secondary" onClick={reset}>{t('budget.manage.cancel')}</button>}
          </div>
        </form>
      )}

      {failed ? <p role="alert" style={{ color: '#b91c1c' }}>{t('budget.manage.load_failed')}</p>
        : !items ? <p role="status">{t('common.loading')}</p>
        : items.length === 0 ? <p style={{ color: '#64748b' }}>{t('budget.manage.none')}</p>
        : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {items.map((item) => (
              <li key={item.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, borderTop: '1px solid #f1f5f9', padding: '10px 0' }}>
                <span>
                  <strong>{item.fiscal_year} · {item.department} · {item.category}</strong>
                  <div style={{ fontSize: '0.85rem' }}>
                    {t('budget.manage.allocated')}: {money(item.allocated_amount)} · {t('budget.manage.spent')}: {money(item.spent_amount)}
                  </div>
                  {item.changed_at && (
                    <div style={{ fontSize: '0.75rem', color: '#64748b' }}>
                      {t('budget.manage.changed', {
                        name: item.changed_by_name || t('budget.manage.unknown'),
                        date: new Date(item.changed_at).toLocaleString(i18n.language === 'kn' ? 'kn-IN' : 'en-IN'),
                      })}
                    </div>
                  )}
                </span>
                <button type="button" className="btn-secondary budget-edit" onClick={() => edit(item)}>{t('budget.manage.edit')}</button>
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}
