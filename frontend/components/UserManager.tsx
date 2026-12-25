'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { getUsers, setUserActive, ManagedUser } from '@/lib/api';
import toast from 'react-hot-toast';

const PAGE_SIZE = 20;

/** Senior officers list accounts and deactivate or reactivate them. */
export default function UserManager({ currentUserId }: { currentUserId: number | string }) {
  const { t, i18n } = useTranslation();
  const [filters, setFilters] = useState({ search: '', role: '', status: '', page: 1 });
  const [result, setResult] = useState<{ users: ManagedUser[]; total: number } | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    getUsers({ ...filters, limit: PAGE_SIZE })
      .then(({ data }) => { setResult(data); setFailed(false); })
      .catch(() => { setResult(null); setFailed(true); });
  }, [filters]);
  useEffect(() => { load(); }, [load]);

  const toggle = async (user: ManagedUser) => {
    const key = user.is_active ? 'deactivate' : 'reactivate';
    if (!window.confirm(t(`users.confirm_${key}`, { name: user.full_name }))) return;
    try {
      await setUserActive(user.id, !user.is_active);
      toast.success(t(`users.${key}d`));
    } catch {
      toast.error(t('users.change_failed'));
    }
    load();
  };

  const select = (name: 'role' | 'status', label: string, options: [string, string][]) => (
    <select aria-label={label} id={`users-${name}`} className="form-input" style={{ width: 'auto' }} value={filters[name]}
      onChange={(e) => setFilters({ ...filters, [name]: e.target.value, page: 1 })}>
      <option value="">{label}: {t('users.all')}</option>
      {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
    </select>
  );
  const role = (r: string) => t(`government.ui.roles.${r}`, r);
  const pages = result ? Math.max(1, Math.ceil(result.total / PAGE_SIZE)) : 1;

  return (
    <section id="user-manager" className="civic-card" style={{ padding: 24, overflowX: 'auto' }}>
      <h2 style={{ fontSize: '1.2rem', fontWeight: 700, marginBottom: 16 }}>{t('government.ui.registered_users')}</h2>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        <input id="users-search" className="form-input" style={{ maxWidth: 260 }} maxLength={100}
          aria-label={t('users.search')} placeholder={t('users.search')} value={filters.search}
          onChange={(e) => setFilters({ ...filters, search: e.target.value, page: 1 })} />
        {select('role', t('government.ui.role'), ['citizen', 'government', 'admin'].map((r) => [r, role(r)]))}
        {select('status', t('users.status'), [['active', t('users.active')], ['inactive', t('users.inactive')]])}
      </div>
      {failed ? <p role="alert" style={{ color: '#b91c1c' }}>{t('users.load_failed')}</p>
        : !result ? <p role="status">{t('common.loading')}</p>
        : result.users.length === 0 ? <p style={{ color: '#64748b' }}>{t('government.ui.no_registered_users')}</p>
        : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {result.users.map((user) => (
              <li key={user.id} data-email={user.email} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, borderTop: '1px solid #f1f5f9', padding: '10px 0' }}>
                <span>
                  <strong>{user.full_name}</strong> <span style={{ color: '#64748b' }}>{user.email}</span>
                  <div style={{ fontSize: '0.8rem', color: user.is_active ? '#166534' : '#991b1b' }}>
                    {role(user.role)} · {user.is_active ? t('users.active') : t('users.inactive')}
                    {!user.is_active && user.deactivated_at && ` · ${t('users.by', {
                      name: user.deactivated_by_name || t('users.unknown'),
                      date: new Date(user.deactivated_at).toLocaleString(i18n.language === 'kn' ? 'kn-IN' : 'en-IN'),
                    })}`}
                  </div>
                </span>
                {user.role !== 'admin' && String(user.id) !== String(currentUserId) && (
                  <button type="button" className="btn-secondary user-toggle" onClick={() => toggle(user)}>
                    {t(user.is_active ? 'users.deactivate' : 'users.reactivate')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      {result && pages > 1 && (
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 12 }}>
          <button type="button" className="btn-secondary" disabled={filters.page <= 1}
            onClick={() => setFilters({ ...filters, page: filters.page - 1 })}>{t('users.previous')}</button>
          <span>{filters.page} / {pages}</span>
          <button type="button" className="btn-secondary" disabled={filters.page >= pages}
            onClick={() => setFilters({ ...filters, page: filters.page + 1 })}>{t('users.next')}</button>
        </div>
      )}
    </section>
  );
}
