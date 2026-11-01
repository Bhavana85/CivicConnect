'use client';

import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Star, ThumbsUp, ThumbsDown, Send, CheckCircle, AlertCircle, X } from 'lucide-react';
import { submitFeedback, getFeedback, Feedback } from '@/lib/api';
import toast from 'react-hot-toast';

interface FeedbackFormProps {
  reportId: number;
  onFeedbackSubmitted?: () => void;
}

export default function FeedbackForm({ reportId, onFeedbackSubmitted }: FeedbackFormProps) {
  const { t } = useTranslation();
  const [feedback, setFeedback] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [rating, setRating] = useState<number | null>(null);
  const [resolvedConfirmation, setResolvedConfirmation] = useState<boolean | null>(null);
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [hasSubmitted, setHasSubmitted] = useState(false);

  const fetchFeedback = async () => {
    try {
      const res = await getFeedback(reportId);
      if (res.data?.feedback) {
        setFeedback(res.data.feedback);
        setHasSubmitted(true);
      }
    } catch (err) {
      console.error('Failed to fetch feedback:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchFeedback();
  }, [reportId]);

  const handleRatingChange = (value: number) => {
    setRating(value);
    setError(null);
  };

  const handleResolvedConfirmationChange = (value: boolean) => {
    setResolvedConfirmation(value);
    setError(null);
  };

  const handleCommentChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setComment(e.target.value);
  };

  const validateForm = () => {
    if (!rating) {
      setError('Please select a rating.');
      return false;
    }
    if (resolvedConfirmation === null) {
      setError('Please confirm whether the issue was actually resolved.');
      return false;
    }
    if (comment.length > 2000) {
      setError('Comment must be 2000 characters or less.');
      return false;
    }
    return true;
  };

  const handleSubmit = async () => {
    if (!validateForm()) return;

    setSubmitting(true);
    setError(null);

    try {
      const res = await submitFeedback(reportId, {
        rating: rating as number,
        comment: comment.trim(),
        resolved_confirmation: resolvedConfirmation as boolean,
      });
      setFeedback(res.data.feedback);
      setHasSubmitted(true);
      toast.success('Thank you for your feedback.');
      onFeedbackSubmitted?.();
    } catch (err: any) {
      const errorMessage = err.response?.data?.error || 'Failed to submit feedback. Please try again.';
      setError(errorMessage);
      toast.error(errorMessage);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div style={{ padding: '20px', textAlign: 'center', color: '#94a3b8' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 12 }}>
          <span className="animate-spin" style={{ width: 20, height: 20, border: '2px solid #2563eb', borderRightColor: 'transparent', borderRadius: '50%' }} />
          <span style={{ fontSize: '0.9rem', color: '#64748b' }}>Loading feedback...</span>
        </div>
      </div>
    );
  }

  if (feedback) {
    // Display existing feedback
    return (
      <div style={{ marginTop: 24, padding: '20px', background: '#f0fdf4', borderRadius: 14, border: '1px solid #a7f3d0' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16, paddingBottom: 12, borderBottom: '1px solid #a7f3d0' }}>
          <CheckCircle size={20} color="#059669" />
          <h4 style={{ fontSize: '1rem', fontWeight: 800, color: '#065f46', margin: 0 }}>
            Your Feedback
          </h4>
        </div>

        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#047857', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 8 }}>
            Your Rating
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {[1, 2, 3, 4, 5].map((star) => (
              <span
                key={star}
                style={{
                  fontSize: '2rem',
                  color: star <= (feedback.rating || 0) ? '#fbbf24' : '#e2e8f0',
                  cursor: 'default',
                }}
              >
                ★
              </span>
            ))}
          </div>
        </div>

        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#047857', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 8 }}>
            Resolution Confirmation
          </div>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              padding: '8px 16px',
              borderRadius: 20,
              fontSize: '0.85rem',
              fontWeight: 700,
              background: feedback.resolved_confirmation ? '#dcfce7' : '#fee2e2',
              color: feedback.resolved_confirmation ? '#166534' : '#991b1b',
              border: `1px solid ${feedback.resolved_confirmation ? '#a7f3d0' : '#fecaca'}`,
            }}
          >
            {feedback.resolved_confirmation ? (
              <>
                <CheckCircle size={16} color="#166534" />
                Yes, the issue was resolved
              </>
            ) : (
              <>
                <span style={{ fontSize: '1rem' }}>✕</span>
                No, the issue was not resolved
              </>
            )}
          </div>
        </div>

        {feedback.comment && (
          <div>
            <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#047857', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 8 }}>
              Your Comment
            </div>
            <div style={{ fontSize: '0.88rem', color: '#334155', lineHeight: 1.7, background: 'white', padding: '14px 16px', borderRadius: 10, border: '1px solid #d1fae5' }}>
              {feedback.comment}
            </div>
          </div>
        )}

        <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid #a7f3d0', fontSize: '0.7rem', color: '#94a3b8' }}>
          Submitted on {new Date(feedback.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
        </div>
      </div>
    );
  }

  return (
    <div style={{ marginTop: 24, padding: '20px', background: '#f8fafc', borderRadius: 14, border: '1px solid #e2e8f0' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16, paddingBottom: 12, borderBottom: '1px solid #e2e8f0' }}>
        <span style={{ fontSize: '1rem', fontWeight: 800, color: '#0f172a' }}>
          Share Your Feedback
        </span>
      </div>

      <p style={{ fontSize: '0.85rem', color: '#64748b', marginBottom: 20, lineHeight: 1.6 }}>
        Help us improve by sharing your experience with the resolution of this complaint.
      </p>

      {error && (
        <div
          style={{
            marginBottom: 16,
            padding: '12px 16px',
            background: '#fef2f2',
            borderRadius: 10,
            border: '1px solid #fecaca',
            color: '#991b1b',
            fontSize: '0.85rem',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <AlertCircle size={16} color="#ef4444" />
          {error}
        </div>
      )}

      {/* Rating */}
      <div style={{ marginBottom: 20 }}>
        <label style={{ fontSize: '0.75rem', fontWeight: 700, color: '#0f172a', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 8, display: 'block' }}>
          Your Rating <span style={{ color: '#ef4444' }}>*</span>
        </label>
        <div style={{ display: 'flex', gap: 8 }}>
          {[1, 2, 3, 4, 5].map((star) => (
            <button
              key={star}
              type="button"
              onClick={() => handleRatingChange(star)}
              style={{
                width: 56,
                height: 56,
                borderRadius: 12,
                border: `2px solid ${rating === star ? '#fbbf24' : '#e2e8f0'}`,
                background: rating === star ? '#fef3c7' : 'white',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                transition: 'all 0.15s',
              }}
              onMouseEnter={(e) => { if (!rating) e.currentTarget.style.borderColor = '#fbbf24'; e.currentTarget.style.background = '#fef3c7'; }}
              onMouseLeave={(e) => { if (!rating) { e.currentTarget.style.borderColor = '#e2e8f0'; e.currentTarget.style.background = 'white'; } }}
            >
              <span style={{ fontSize: '1.5rem', color: rating === star ? '#f59e0b' : '#cbd5e1' }}>★</span>
            </button>
          ))}
        </div>
        {!rating && error && (
          <p style={{ marginTop: 6, fontSize: '0.75rem', color: '#ef4444' }}>
            Please select a rating.
          </p>
        )}
      </div>

      {/* Resolution Confirmation */}
      <div style={{ marginBottom: 20 }}>
        <label style={{ fontSize: '0.75rem', fontWeight: 700, color: '#0f172a', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 8, display: 'block' }}>
          Was your issue actually resolved? <span style={{ color: '#ef4444' }}>*</span>
        </label>
        <div style={{ display: 'flex', gap: 12 }}>
          <button
            type="button"
            onClick={() => handleResolvedConfirmationChange(true)}
            style={{
              flex: 1,
              padding: '14px 16px',
              borderRadius: 12,
              border: `2px solid ${resolvedConfirmation === true ? '#10b981' : '#e2e8f0'}`,
              background: resolvedConfirmation === true ? '#ecfdf5' : 'white',
              color: resolvedConfirmation === true ? '#065f46' : '#475569',
              fontSize: '0.88rem',
              fontWeight: resolvedConfirmation === true ? 700 : 500,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              transition: 'all 0.15s',
            }}
            onMouseEnter={(e) => { if (resolvedConfirmation !== true) { e.currentTarget.style.borderColor = '#10b981'; e.currentTarget.style.background = '#ecfdf5'; }}}
            onMouseLeave={(e) => { if (resolvedConfirmation !== true) { e.currentTarget.style.borderColor = '#e2e8f0'; e.currentTarget.style.background = 'white'; }}}
          >
            <CheckCircle size={18} color="#10b981" /> Yes
          </button>
          <button
            type="button"
            onClick={() => handleResolvedConfirmationChange(false)}
            style={{
              flex: 1,
              padding: '14px 16px',
              borderRadius: 12,
              border: `2px solid ${resolvedConfirmation === false ? '#ef4444' : '#e2e8f0'}`,
              background: resolvedConfirmation === false ? '#fef2f2' : 'white',
              color: resolvedConfirmation === false ? '#991b1b' : '#475569',
              fontSize: '0.88rem',
              fontWeight: resolvedConfirmation === false ? 700 : 500,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              transition: 'all 0.15s',
            }}
            onMouseEnter={(e) => { if (resolvedConfirmation !== false) { e.currentTarget.style.borderColor = '#ef4444'; e.currentTarget.style.background = '#fef2f2'; }}}
            onMouseLeave={(e) => { if (resolvedConfirmation !== false) { e.currentTarget.style.borderColor = '#e2e8f0'; e.currentTarget.style.background = 'white'; }}}
          >
            <span style={{ fontSize: '1.2rem' }}>✕</span> No
          </button>
        </div>
        {resolvedConfirmation === null && error && (
          <p style={{ marginTop: 6, fontSize: '0.75rem', color: '#ef4444' }}>
            Please confirm whether the issue was actually resolved.
          </p>
        )}
      </div>

      {/* Comment */}
      <div style={{ marginBottom: 20 }}>
        <label style={{ fontSize: '0.75rem', fontWeight: 700, color: '#0f172a', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 8, display: 'block' }}>
          Comment (optional)
        </label>
        <textarea
          value={comment}
          onChange={handleCommentChange}
          placeholder="Tell us about your experience..."
          rows={4}
          maxLength={2000}
          style={{
            width: '100%',
            padding: '12px 14px',
            borderRadius: 10,
            border: '1.5px solid #cbd5e1',
            fontSize: '0.88rem',
            fontFamily: 'inherit',
            color: '#1e293b',
            background: 'white',
            resize: 'vertical',
            outline: 'none',
            boxSizing: 'border-box',
            lineHeight: 1.6,
          }}
          onFocus={(e) => { e.currentTarget.style.borderColor = '#2563eb'; e.currentTarget.style.boxShadow = '0 0 0 3px rgba(37,99,235,0.1)'; }}
          onBlur={(e) => { e.currentTarget.style.borderColor = '#cbd5e1'; e.currentTarget.style.boxShadow = 'none'; }}
        />
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6 }}>
          <span style={{ fontSize: '0.7rem', color: '#94a3b8' }}>
            {comment.length}/2000
          </span>
        </div>
      </div>

      {/* Submit Button */}
      <button
        type="button"
        onClick={handleSubmit}
        disabled={submitting}
        style={{
          width: '100%',
          padding: '14px 24px',
          borderRadius: 12,
          background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
          color: 'white',
          border: 'none',
          fontSize: '0.9rem',
          fontWeight: 700,
          cursor: submitting ? 'not-allowed' : 'pointer',
          opacity: submitting ? 0.7 : 1,
          transition: 'all 0.2s',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
        }}
        onMouseEnter={(e) => { if (!submitting) { e.currentTarget.style.background = 'linear-gradient(135deg, #1d4ed8, #1e40af)'; e.currentTarget.style.transform = 'translateY(-1px)'; }}}
        onMouseLeave={(e) => { if (!submitting) { e.currentTarget.style.background = 'linear-gradient(135deg, #2563eb, #1d4ed8)'; e.currentTarget.style.transform = 'translateY(0)'; }}}
      >
        <Send size={16} />
        {submitting ? 'Submitting...' : 'Submit Feedback'}
      </button>

      <p style={{ marginTop: 12, textAlign: 'center', fontSize: '0.75rem', color: '#94a3b8' }}>
        Your feedback helps us improve our civic services.
      </p>
    </div>
  );
}