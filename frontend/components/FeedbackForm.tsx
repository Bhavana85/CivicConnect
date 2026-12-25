'use client';

import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { getMyFeedback, submitFeedback, apiErrorStatus, apiErrorCode, Feedback } from '@/lib/api';
import { TEXT_LIMITS, textLength, isTooLong } from '@/lib/limits';
import toast from 'react-hot-toast';

/** The citizen's one feedback on their own resolved complaint. */
export default function FeedbackForm({ reportId }: { reportId: number | string }) {
  const { t, i18n } = useTranslation();
  const [state, setState] = useState<'loading' | 'error' | 'ready'>('loading');
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [rating, setRating] = useState(0);
  const [resolved, setResolved] = useState<boolean | null>(null);
  const [comment, setComment] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let current = true;
    getMyFeedback(reportId)
      .then(({ data }) => { if (current) { setFeedback(data.feedback); setState('ready'); } })
      .catch(() => { if (current) setState('error'); });
    return () => { current = false; };
  }, [reportId]);

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!rating) return setError(t('feedback.need_rating'));
    if (resolved === null) return setError(t('feedback.need_answer'));
    if (isTooLong(comment, 'feedback')) return setError(t('feedback.too_long'));
    setError('');
    setSending(true);
    try {
      const { data } = await submitFeedback(reportId, {
        rating, resolved_confirmation: resolved, comment: comment.trim(),
      });
      setFeedback(data.feedback);
      toast.success(t('feedback.thanks'));
    } catch (err) {
      if (apiErrorCode(err) === 'ALREADY_SENT') setError(t('feedback.already'));
      else if (apiErrorStatus(err) === 429) setError(t('feedback.too_many'));
      else setError(t('feedback.send_failed'));
    } finally {
      setSending(false);
    }
  };

  const box = { marginTop: 24, padding: 20, borderRadius: 14, border: '1px solid #e2e8f0', background: '#f8fafc' };
  if (state === 'loading') return <div role="status" style={box}>{t('common.loading')}</div>;
  if (state === 'error') return <div role="alert" style={{ ...box, color: '#b91c1c' }}>{t('feedback.load_failed')}</div>;

  if (feedback) {
    return (
      <section style={{ ...box, background: '#f0fdf4', borderColor: '#a7f3d0' }}>
        <h4 style={{ margin: 0, color: '#065f46', fontWeight: 800 }}>{t('feedback.yours')}</h4>
        <div aria-label={t('feedback.rating')} style={{ color: '#d97706', fontSize: '1.4rem' }}>
          {'★'.repeat(feedback.rating)}{'☆'.repeat(5 - feedback.rating)}
        </div>
        <p style={{ margin: '6px 0', fontWeight: 600 }}>
          {feedback.resolved_confirmation ? t('feedback.was_resolved') : t('feedback.not_resolved')}
        </p>
        {feedback.comment && <p style={{ margin: '6px 0', whiteSpace: 'pre-wrap' }}>{feedback.comment}</p>}
        <p style={{ margin: 0, fontSize: '0.75rem', color: '#64748b' }}>
          {new Date(feedback.created_at).toLocaleDateString(i18n.language === 'kn' ? 'kn-IN' : 'en-IN')}
        </p>
      </section>
    );
  }

  const choice = (selected: boolean) => ({
    padding: '8px 18px', borderRadius: 10, cursor: 'pointer', fontWeight: 700,
    border: `2px solid ${selected ? '#2563eb' : '#cbd5e1'}`, background: selected ? '#eff6ff' : 'white',
  });

  return (
    <form onSubmit={send} style={box}>
      <h4 style={{ margin: '0 0 12px', fontWeight: 800 }}>{t('feedback.title')}</h4>
      {error && <p role="alert" style={{ color: '#b91c1c', fontSize: '0.85rem' }}>{error}</p>}

      <div role="group" aria-label={t('feedback.rating')} style={{ marginBottom: 14 }}>
        <div className="form-label">{t('feedback.rating')}</div>
        {[1, 2, 3, 4, 5].map((star) => (
          <button key={star} type="button" id={`rating-${reportId}-${star}`} aria-label={`${star}`}
            aria-pressed={rating === star} onClick={() => setRating(star)}
            style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '1.8rem', padding: '0 4px',
              color: star <= rating ? '#d97706' : '#cbd5e1' }}>★</button>
        ))}
      </div>

      <div role="group" aria-label={t('feedback.question')} style={{ marginBottom: 14 }}>
        <div className="form-label">{t('feedback.question')}</div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button type="button" id={`resolved-yes-${reportId}`} aria-pressed={resolved === true}
            onClick={() => setResolved(true)} style={choice(resolved === true)}>{t('feedback.yes')}</button>
          <button type="button" id={`resolved-no-${reportId}`} aria-pressed={resolved === false}
            onClick={() => setResolved(false)} style={choice(resolved === false)}>{t('feedback.no')}</button>
        </div>
      </div>

      <label className="form-label" htmlFor={`feedback-comment-${reportId}`}>{t('feedback.comment')}</label>
      <textarea id={`feedback-comment-${reportId}`} className="form-input" rows={3} value={comment}
        onChange={(e) => setComment(e.target.value)} />
      <div style={{ fontSize: '0.72rem', color: isTooLong(comment, 'feedback') ? '#b91c1c' : '#64748b', marginBottom: 10 }}>
        {textLength(comment)}/{TEXT_LIMITS.feedback}
      </div>
      <button type="submit" id={`feedback-send-${reportId}`} className="btn-primary" disabled={sending}>
        {sending ? t('common.loading') : t('feedback.send')}
      </button>
    </form>
  );
}
