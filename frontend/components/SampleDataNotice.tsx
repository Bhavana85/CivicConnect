'use client';

import { useTranslation } from 'react-i18next';
import { Info } from 'lucide-react';

// database/seed.sql still loads Bengaluru placeholder rows (budget items, alerts,
// complaints). While it does, pages that list that data say so. Set this to false
// once the seed has been replaced with verified Bagalkot records.
export const SHOW_SAMPLE_DATA_NOTICE = true;

export default function SampleDataNotice() {
  const { t } = useTranslation();
  if (!SHOW_SAMPLE_DATA_NOTICE) return null;
  return (
    <div
      role="note"
      style={{
        display: 'flex', alignItems: 'flex-start', gap: 8,
        padding: '10px 14px', marginBottom: 16, borderRadius: 10,
        background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e',
        fontSize: '0.82rem', lineHeight: 1.5,
      }}
    >
      <Info size={16} style={{ flexShrink: 0, marginTop: 2 }} />
      <span>{t('sampleData.notice')}</span>
    </div>
  );
}
