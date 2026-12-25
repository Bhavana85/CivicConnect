'use client';

import { useTranslation } from 'react-i18next';
import { Info } from 'lucide-react';

// Sample rows carry "(Sample" or "(ಮಾದರಿ" in their title or department name
// (database/seed.sql). The notice appears only when one of them is on the page.
const SAMPLE_MARKER = /\((Sample|ಮಾದರಿ)/;

export default function SampleDataNotice({ texts }: { texts: (string | null | undefined)[] }) {
  const { t } = useTranslation();
  if (!texts.some((text) => text && SAMPLE_MARKER.test(text))) return null;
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
