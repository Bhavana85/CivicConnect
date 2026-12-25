'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslation } from 'react-i18next';
import { MailWarning } from 'lucide-react';
import { getCurrentUser } from '@/lib/api';

/** Shown to signed-in citizens whose email is not verified yet. The server enforces the rule. */
export default function EmailVerifyNotice() {
  const { t } = useTranslation();
  const [needed, setNeeded] = useState(false);

  useEffect(() => {
    let alive = true;
    getCurrentUser()
      .then((user) => { if (alive) setNeeded(Boolean(user && user.role === 'citizen' && !user.email_verified)); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  if (!needed) return null;
  return (
    <div
      role="status"
      style={{
        display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', margin: '0 0 16px',
        padding: '12px 16px', borderRadius: 12, background: '#fffbeb', border: '1px solid #fcd34d',
        color: '#92400e', fontSize: '0.88rem',
      }}
    >
      <MailWarning size={18} />
      <span style={{ flex: 1, minWidth: 200 }}>{t('verifyEmail.notice')}</span>
      <Link href="/verify-email" style={{ fontWeight: 700, color: '#92400e', textDecoration: 'underline' }}>
        {t('verifyEmail.notice_link')}
      </Link>
    </div>
  );
}
