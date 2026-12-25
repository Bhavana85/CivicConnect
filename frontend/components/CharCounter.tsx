'use client';

import { useTranslation } from 'react-i18next';
import { TEXT_LIMITS, textLength, type TextLimitKey } from '@/lib/limits';

/** "123 / 1000" under a text field; turns into a warning when the server's limit is passed. */
export default function CharCounter({ value, limit, id }: { value: string; limit: TextLimitKey; id?: string }) {
  const { t } = useTranslation();
  const max = TEXT_LIMITS[limit];
  const used = textLength(value);
  const over = used > max;
  return (
    <p
      id={id}
      role={over ? 'alert' : undefined}
      style={{
        margin: '4px 4px 0', textAlign: 'right', fontSize: '0.72rem',
        color: over ? '#b91c1c' : '#94a3b8', fontWeight: over ? 600 : 400,
      }}
    >
      {over ? t('limits.too_long', { max }) : t('limits.counter', { used, max })}
    </p>
  );
}
