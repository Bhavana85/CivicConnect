'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { KeyRound, CheckCircle } from 'lucide-react';
import Navbar from '@/components/Navbar';
import { requestPasswordReset, resetPassword, getCurrentUser, apiErrorCode } from '@/lib/api';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const KNOWN_CODES = [
  'PASSWORD_RESET_FAILED', 'PASSWORD_RESET_LIMITED', 'PASSWORD_RESET_DAILY_CAP', 'EMAIL_NOT_CONFIGURED',
  'EMAIL_CODE_FORMAT', 'PASSWORD_POLICY', 'EMAIL_DOMAIN',
];

/**
 * Reset a citizen password with an emailed code. The reply to "send code" is the same for
 * every address, so this page never says whether an account exists. Officer and administrator
 * passwords cannot be reset here; the page says so in general terms only.
 */
export default function ForgotPasswordPage() {
  const { t } = useTranslation();
  const router = useRouter();
  const [step, setStep] = useState<'ask' | 'reset' | 'done'>('ask');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Someone who is already signed in has no use for this page.
  useEffect(() => {
    getCurrentUser().then((user) => { if (user) router.replace('/'); }).catch(() => {});
  }, [router]);

  const explain = (err: unknown) => {
    const errorCode = apiErrorCode(err);
    return errorCode && KNOWN_CODES.includes(errorCode)
      ? t(`forgotPassword.errors.${errorCode}`)
      : t('forgotPassword.errors.generic');
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!EMAIL_PATTERN.test(email.trim())) { setError(t('forgotPassword.errors.INVALID_EMAIL')); return; }
    setBusy(true); setError(null);
    try {
      await requestPasswordReset(email.trim());
      setStep('reset');
    } catch (err) {
      setError(explain(err));
    } finally { setBusy(false); }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) { setError(t('forgotPassword.errors.EMAIL_CODE_FORMAT')); return; }
    if (password !== confirm) { setError(t('forgotPassword.mismatch')); return; }
    setBusy(true); setError(null);
    try {
      await resetPassword({ email: email.trim(), code, password });
      setPassword(''); setConfirm(''); setCode('');
      setStep('done');
    } catch (err) {
      setError(explain(err));
    } finally { setBusy(false); }
  };

  return (
    <>
      <Navbar />
      <div className="page-container" style={{ paddingTop: 24, paddingBottom: 48, maxWidth: 520 }}>
        <div className="page-header animate-fade-in-up">
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <KeyRound size={28} /> {t('forgotPassword.title')}
          </h1>
        </div>

        <div className="civic-card" style={{ padding: 28 }}>
          {step === 'ask' && (
            <form onSubmit={handleSend}>
              <p style={{ marginTop: 0 }}>{t('forgotPassword.intro')}</p>
              <label className="form-label" htmlFor="forgot-email">{t('forgotPassword.email_label')}</label>
              <input
                id="forgot-email" className="form-input" type="email" autoComplete="email" required
                value={email} onChange={(e) => setEmail(e.target.value)}
              />
              <button type="submit" className="btn-primary" style={{ marginTop: 14 }} disabled={busy}>
                {t('forgotPassword.send')}
              </button>
              <p style={{ fontSize: '0.8rem', color: '#64748b' }}>{t('forgotPassword.staff_note')}</p>
            </form>
          )}

          {step === 'reset' && (
            <form onSubmit={handleReset}>
              <p role="status" style={{ marginTop: 0 }}>{t('forgotPassword.sent')}</p>
              <label className="form-label" htmlFor="reset-email">{t('forgotPassword.email_label')}</label>
              <input
                id="reset-email" className="form-input" type="email" autoComplete="email" required
                value={email} onChange={(e) => setEmail(e.target.value)}
              />
              <label className="form-label" htmlFor="reset-code" style={{ marginTop: 12, display: 'block' }}>
                {t('forgotPassword.code_label')}
              </label>
              <input
                id="reset-code" className="form-input" inputMode="numeric" autoComplete="one-time-code"
                maxLength={6} value={code} placeholder="123456"
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              />
              <label className="form-label" htmlFor="reset-password" style={{ marginTop: 12, display: 'block' }}>
                {t('forgotPassword.new_password')}
              </label>
              <input
                id="reset-password" className="form-input" type="password" autoComplete="new-password" required
                value={password} onChange={(e) => setPassword(e.target.value)}
              />
              <label className="form-label" htmlFor="reset-confirm" style={{ marginTop: 12, display: 'block' }}>
                {t('forgotPassword.confirm_password')}
              </label>
              <input
                id="reset-confirm" className="form-input" type="password" autoComplete="new-password" required
                value={confirm} onChange={(e) => setConfirm(e.target.value)}
              />
              <p style={{ fontSize: '0.78rem', color: '#64748b' }}>{t('forgotPassword.password_hint')}</p>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button type="submit" className="btn-primary" disabled={busy || code.length !== 6 || !password}>
                  {t('forgotPassword.reset')}
                </button>
                <button type="button" className="btn-secondary" disabled={busy} onClick={() => { setStep('ask'); setError(null); }}>
                  {t('forgotPassword.resend')}
                </button>
              </div>
            </form>
          )}

          {step === 'done' && (
            <div role="status" style={{ textAlign: 'center' }}>
              <CheckCircle size={44} color="#10b981" />
              <p style={{ fontWeight: 600, margin: '12px 0' }}>{t('forgotPassword.done')}</p>
              <button type="button" className="btn-primary" onClick={() => router.push('/login')}>{t('forgotPassword.to_login')}</button>
            </div>
          )}

          {error && <p role="alert" style={{ color: '#b91c1c', marginTop: 14 }}>{error}</p>}

          {step !== 'done' && (
            <p style={{ marginTop: 18, fontSize: '0.85rem' }}>
              <Link href="/login" style={{ color: 'var(--color-primary)', fontWeight: 600 }}>{t('forgotPassword.back_to_login')}</Link>
            </p>
          )}
        </div>
      </div>
    </>
  );
}
