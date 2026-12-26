'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Mail, CheckCircle, Loader } from 'lucide-react';
import Navbar from '@/components/Navbar';
import {
  getCurrentUser, sendEmailCode, verifyEmailCode, apiErrorCode, apiErrorData, type EmailCredentials,
} from '@/lib/api';

const KNOWN_CODES = [
  'EMAIL_NOT_CONFIGURED', 'EMAIL_DAILY_CAP', 'EMAIL_SEND_FAILED', 'EMAIL_COOLDOWN', 'EMAIL_HOURLY_LIMIT',
  'EMAIL_VERIFY_FAILED', 'EMAIL_VERIFY_LIMITED', 'EMAIL_CODE_FORMAT', 'EMAIL_ALREADY_VERIFIED', 'EMAIL_NOT_REQUIRED', 'EMAIL_DOMAIN',
];

/**
 * Two ways in. Signed in: just the code. Signed out (for example straight after creating an
 * account): the email and password of the account as well as the code, so a stranger who
 * knows an address cannot finish someone else's sign-up.
 */
export default function VerifyEmailPage() {
  const { t } = useTranslation();
  const router = useRouter();
  const [state, setState] = useState<'loading' | 'ready' | 'done' | 'not_needed'>('loading');
  const [signedIn, setSignedIn] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fromLink = new URLSearchParams(window.location.search).get('email') || '';
    getCurrentUser()
      .then((user) => {
        if (!user) { setEmail(fromLink); setState('ready'); return; }
        setSignedIn(true);
        setEmail(user.email);
        if (user.role !== 'citizen') setState('not_needed');
        else setState(user.email_verified ? 'done' : 'ready');
      })
      .catch(() => { setEmail(fromLink); setError(t('verifyEmail.errors.generic')); setState('ready'); });
  }, [t]);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const credentials = (): EmailCredentials | undefined => (signedIn ? undefined : { email: email.trim(), password });

  const explain = (err: unknown) => {
    const errorCode = apiErrorCode(err);
    if (errorCode === 'EMAIL_COOLDOWN') {
      const seconds = Number(apiErrorData(err)?.retry_after_seconds);
      if (seconds > 0) setWait(seconds);
    }
    return errorCode && KNOWN_CODES.includes(errorCode)
      ? t(`verifyEmail.errors.${errorCode}`)
      : t('verifyEmail.errors.generic');
  };

  const needsCredentials = !signedIn && (!email.trim() || !password);

  const handleSend = async () => {
    if (needsCredentials) { setError(t('verifyEmail.errors.EMAIL_VERIFY_FAILED')); return; }
    setBusy(true); setError(null);
    try {
      const res = await sendEmailCode(credentials());
      setSent(true);
      setWait(res.data.resend_after_seconds || 60);
      toast.success(t('verifyEmail.sent'));
    } catch (err) {
      setError(explain(err));
    } finally { setBusy(false); }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) { setError(t('verifyEmail.errors.EMAIL_CODE_FORMAT')); return; }
    if (needsCredentials) { setError(t('verifyEmail.errors.EMAIL_VERIFY_FAILED')); return; }
    setBusy(true); setError(null);
    try {
      await verifyEmailCode(code, credentials());
      setPassword('');
      setState('done');
      toast.success(t('verifyEmail.verified'));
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
            <Mail size={28} /> {t('verifyEmail.title')}
          </h1>
        </div>

        <div className="civic-card" style={{ padding: 28 }}>
          {state === 'loading' && (
            <div role="status" style={{ display: 'flex', gap: 8, justifyContent: 'center', color: '#94a3b8' }}>
              <Loader size={16} className="animate-spin" /> {t('common.loading')}
            </div>
          )}

          {state === 'not_needed' && <p>{t('verifyEmail.not_needed')}</p>}

          {state === 'done' && (
            <div role="status" style={{ textAlign: 'center' }}>
              <CheckCircle size={44} color="#10b981" />
              <p style={{ fontWeight: 600, margin: '12px 0' }}>{t('verifyEmail.verified')}</p>
              <button type="button" className="btn-primary" onClick={() => router.push('/report')}>{t('verifyEmail.continue')}</button>
            </div>
          )}

          {state === 'ready' && (
            <>
              <p style={{ marginTop: 0 }}>
                {signedIn ? t('verifyEmail.intro', { email }) : t('verifyEmail.intro_signed_out')}
              </p>

              {!signedIn && (
                <>
                  <label className="form-label" htmlFor="verify-email">{t('verifyEmail.email_label')}</label>
                  <input
                    id="verify-email" className="form-input" type="email" autoComplete="email"
                    value={email} onChange={(e) => setEmail(e.target.value)}
                  />
                  <label className="form-label" htmlFor="verify-password" style={{ marginTop: 12, display: 'block' }}>
                    {t('verifyEmail.password_label')}
                  </label>
                  <input
                    id="verify-password" className="form-input" type="password" autoComplete="current-password"
                    value={password} onChange={(e) => setPassword(e.target.value)}
                  />
                  <p style={{ fontSize: '0.78rem', color: '#64748b' }}>{t('verifyEmail.password_hint')}</p>
                </>
              )}

              <button type="button" className="btn-primary" onClick={handleSend} disabled={busy || wait > 0}>
                {sent ? t('verifyEmail.resend') : t('verifyEmail.send')}
              </button>
              {wait > 0 && <p style={{ fontSize: '0.8rem', color: '#64748b' }}>{t('verifyEmail.wait', { seconds: wait })}</p>}
              <p style={{ fontSize: '0.8rem', color: '#64748b' }}>{t('verifyEmail.no_code_hint')}</p>

              <form onSubmit={handleVerify} style={{ marginTop: 20 }}>
                <label className="form-label" htmlFor="email-code">{t('verifyEmail.code_label')}</label>
                <input
                  id="email-code" className="form-input" inputMode="numeric" autoComplete="one-time-code"
                  maxLength={6} value={code} placeholder="123456"
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                />
                <button type="submit" className="btn-primary" style={{ marginTop: 12 }} disabled={busy || code.length !== 6}>
                  {t('verifyEmail.verify')}
                </button>
              </form>

              {error && <p role="alert" style={{ color: '#b91c1c', marginTop: 14 }}>{error}</p>}
            </>
          )}
        </div>
      </div>
    </>
  );
}
