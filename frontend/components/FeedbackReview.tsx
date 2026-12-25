'use client';

import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { getFeedbackList, FeedbackListItem } from '@/lib/api';

const CATEGORIES = ['pothole', 'streetlight', 'water', 'sewage', 'garbage', 'other'];
const PAGE_SIZE = 20;

/** Officers read what citizens said about resolved complaints. */
export default function FeedbackReview() {
  const { t, i18n } = useTranslation();
  const [filters, setFilters] = useState({ rating: '', resolved: '', category: '', page: 1 });
  const [result, setResult] = useState<{ feedback: FeedbackListItem[]; total: number } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    getFeedbackList({ ...filters, limit: PAGE_SIZE })
      .then(({ data }) => { if (current) { setResult(data); setFailed(false); } })
      .catch(() => { if (current) { setResult(null); setFailed(true); } });
    return () => { current = false; };
  }, [filters]);

  const select = (name: 'rating' | 'resolved' | 'category', label: string, options: [string, string][]) => (
    <label style={{ display: 'flex', flexDirection: 'column', fontSize: '0.75rem', fontWeight: 700, color: '#475569' }}>
      {label}
      <select id={`feedback-filter-${name}`} className="form-input" value={filters[name]}
        onChange={(e) => setFilters({ ...filters, [name]: e.target.value, page: 1 })}>
        <option value="">{t('feedback.all')}</option>
        {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
    </label>
  );
  const pages = result ? Math.max(1, Math.ceil(result.total / PAGE_SIZE)) : 1;

  return (
    <section id="feedback-review" className="civic-card" style={{ padding: 24, marginBottom: 40, overflowX: 'auto' }}>
      <h2 style={{ fontSize: '1.2rem', fontWeight: 700, marginBottom: 16 }}>{t('feedback.review_title')}</h2>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        {select('rating', t('feedback.rating'), ['5', '4', '3', '2', '1'].map((n) => [n, `${n} ★`]))}
        {select('resolved', t('feedback.question'), [['true', t('feedback.yes')], ['false', t('feedback.no')]])}
        {select('category', t('feedback.category'), CATEGORIES.map((c) => [c, t(`feedback.categories.${c}`)]))}
      </div>
      {failed ? <p role="alert" style={{ color: '#b91c1c' }}>{t('feedback.load_failed')}</p>
        : !result ? <p role="status">{t('common.loading')}</p>
        : result.feedback.length === 0 ? <p style={{ color: '#64748b' }}>{t('feedback.none')}</p>
        : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {result.feedback.map((item) => (
              <li key={item.id} style={{ borderTop: '1px solid #f1f5f9', padding: '12px 0' }}>
                <strong>{item.report_title}</strong>
                <span style={{ color: '#d97706', marginLeft: 8 }} aria-label={`${item.rating}/5`}>{'★'.repeat(item.rating)}</span>
                <div style={{ fontSize: '0.8rem', color: '#64748b' }}>
                  {item.citizen_name} · {t(`feedback.categories.${item.category}`, item.category)} ·{' '}
                  {new Date(item.created_at).toLocaleDateString(i18n.language === 'kn' ? 'kn-IN' : 'en-IN')} ·{' '}
                  {item.resolved_confirmation ? t('feedback.was_resolved') : t('feedback.not_resolved')}
                </div>
                {item.comment && <p style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>{item.comment}</p>}
              </li>
            ))}
          </ul>
        )}
      {result && pages > 1 && (
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 12 }}>
          <button type="button" className="btn-secondary" disabled={filters.page <= 1}
            onClick={() => setFilters({ ...filters, page: filters.page - 1 })}>{t('feedback.previous')}</button>
          <span>{filters.page} / {pages}</span>
          <button type="button" className="btn-secondary" disabled={filters.page >= pages}
            onClick={() => setFilters({ ...filters, page: filters.page + 1 })}>{t('feedback.next')}</button>
        </div>
      )}
    </section>
  );
}
