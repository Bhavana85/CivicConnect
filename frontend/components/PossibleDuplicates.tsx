'use client';

/**
 * "Possible duplicates", shown when a citizen is about to submit a complaint. The person
 * decides: support an existing one, submit anyway, or close. Nothing is blocked or merged.
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supportReport, apiErrorStatus, apiErrorCode, type PossibleDuplicate } from '@/lib/api';

export default function PossibleDuplicates({ duplicates, submitting, onSubmitAnyway, onClose }: {
  duplicates: PossibleDuplicate[];
  submitting: boolean;
  onSubmitAnyway: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [supported, setSupported] = useState<PossibleDuplicate['id'][]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const support = async (id: PossibleDuplicate['id']) => {
    setBusy(true);
    setError('');
    try {
      await supportReport(id);
      setSupported((list) => [...list, id]);
    } catch (err) {
      // 409: already supported from another tab or earlier.
      if (apiErrorStatus(err) === 409) setSupported((list) => [...list, id]);
      else if (apiErrorCode(err) === 'EMAIL_NOT_VERIFIED') setError(t('verifyEmail.required'));
      else if (apiErrorStatus(err) === 429) setError(t('limits.rate_limited'));
      else setError(t('issueCard.support_error'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section data-testid="possible-duplicates" aria-label={t('duplicates.heading')} style={{ border: '1.5px solid #fde68a', background: '#fffbeb', borderRadius: 10, padding: 14 }}>
      <h3 style={{ fontSize: '0.95rem', fontWeight: 800, color: '#92400e', margin: '0 0 4px' }}>{t('duplicates.heading')}</h3>
      <p style={{ fontSize: '0.8rem', color: '#78350f', margin: '0 0 10px' }}>{t('duplicates.intro')}</p>
      <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {duplicates.map((d) => (
          <li key={d.id} data-testid="possible-duplicate" style={{ background: 'white', borderRadius: 8, border: '1px solid #e2e8f0', padding: '10px 12px', display: 'flex', gap: 10, justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: '0.85rem', color: '#0f172a', overflowWrap: 'anywhere' }}>{d.title}</div>
              <div style={{ fontSize: '0.75rem', color: '#64748b' }}>
                {t(`status.${d.status}`, { defaultValue: d.status })} · {t('duplicates.distance', { metres: d.distance_m })}
              </div>
              {!d.can_support && (
                <div style={{ fontSize: '0.72rem', color: '#64748b' }}>{t(d.is_mine ? 'duplicates.yours' : 'duplicates.support_later')}</div>
              )}
            </div>
            {d.can_support && (
              <button type="button" className="btn-secondary" disabled={busy || supported.includes(d.id)} onClick={() => support(d.id)}>
                {supported.includes(d.id) ? t('issueCard.supported') : t('issueCard.support')}
              </button>
            )}
          </li>
        ))}
      </ul>
      {error && <p role="alert" style={{ color: '#b91c1c', fontSize: '0.8rem', margin: '8px 0 0' }}>{error}</p>}
      <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
        <button type="button" id="submit-anyway-btn" className="btn-primary" disabled={submitting} onClick={onSubmitAnyway}>{t('duplicates.submit_anyway')}</button>
        <button type="button" className="btn-secondary" onClick={onClose}>{t('common.close')}</button>
      </div>
    </section>
  );
}
