'use client';

/**
 * Complaint and resolution photos, the same way on every page.
 *
 * A complaint without a photo gets no photo area at all. Lists do not carry uploaded
 * images (only has_photo / has_after_photo), so they are read from the complaint's own
 * route when the card comes near the screen. The server decides there who may see it.
 */

import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ImageOff } from 'lucide-react';
import { getReportById } from '@/lib/api';
import { safeImageSrc } from '@/lib/imageValidation';

export type PhotoSlot =
  | { state: 'none' }
  | { state: 'loading' }
  | { state: 'unavailable' }
  | { state: 'ready'; src: string };

export interface ReportPhotoFields {
  id: number | string;
  photo_url?: string | null;
  after_photo_url?: string | null;
  has_photo?: boolean;
  has_after_photo?: boolean;
}

export interface PhotoState {
  before: PhotoSlot;
  after: PhotoSlot;
  /** Call when the browser cannot load an image. */
  fail: (src: string) => void;
}

type Fetched = { key: string; photo_url?: string | null; after_photo_url?: string | null };

export default function ReportPhotos({ report, children }: { report: ReportPhotoFields; children: (photos: PhotoState) => React.ReactNode }) {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [fetched, setFetched] = useState<Fetched | null>(null);
  const [broken, setBroken] = useState<string[]>([]);

  const hasBefore = Boolean(report.has_photo || report.photo_url);
  const hasAfter = Boolean(report.has_after_photo || report.after_photo_url);
  const needsFetch = (hasBefore && !report.photo_url) || (hasAfter && !report.after_photo_url);
  const key = `${report.id}:${hasBefore}:${hasAfter}`;
  const detail = fetched?.key === key ? fetched : null;

  useEffect(() => {
    if (!needsFetch || !node) return;
    let cancelled = false;
    const load = () => {
      getReportById(report.id)
        .then(({ data }) => {
          if (!cancelled) setFetched({ key, photo_url: data.report.photo_url, after_photo_url: data.report.after_photo_url });
        })
        .catch(() => { if (!cancelled) setFetched({ key }); });
    };
    if (typeof IntersectionObserver === 'undefined') {
      load();
      return () => { cancelled = true; };
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      load();
    }, { rootMargin: '300px' });
    observer.observe(node);
    return () => { cancelled = true; observer.disconnect(); };
  }, [needsFetch, node, key, report.id]);

  const slot = (has: boolean, listed: string | null | undefined, loaded: string | null | undefined): PhotoSlot => {
    if (!has) return { state: 'none' };
    if (!listed && !detail) return { state: 'loading' };
    const src = safeImageSrc(listed || loaded);
    return src && !broken.includes(src) ? { state: 'ready', src } : { state: 'unavailable' };
  };

  return (
    <div ref={setNode}>
      {children({
        before: slot(hasBefore, report.photo_url, detail?.photo_url),
        after: slot(hasAfter, report.after_photo_url, detail?.after_photo_url),
        fail: (src) => setBroken((list) => (list.includes(src) ? list : [...list, src])),
      })}
    </div>
  );
}

/** One photo: nothing, a blank box while it loads, the image, or a short message. */
export function PhotoView({ slot, alt, onFail, style, compact = false }: {
  slot: PhotoSlot;
  alt: string;
  onFail: (src: string) => void;
  style: React.CSSProperties;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  if (slot.state === 'none') return null;
  if (slot.state === 'loading') return <div data-testid="report-photos" style={{ ...style, background: '#f1f5f9' }} />;
  if (slot.state === 'unavailable') {
    return (
      <div data-testid="photo-unavailable" style={{
        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, textAlign: 'center',
        flexDirection: compact ? 'column' : 'row', width: style.width, height: compact ? style.height : undefined,
        padding: compact ? 2 : '10px 16px', background: '#f8fafc', color: '#64748b',
        fontSize: compact ? '0.58rem' : '0.8rem', lineHeight: 1.3,
      }}>
        <ImageOff size={compact ? 14 : 16} aria-hidden /> {t('photos.unavailable')}
      </div>
    );
  }
  return (
    <img
      data-testid="report-photos"
      src={slot.src}
      alt={alt}
      onError={() => onFail(slot.src)}
      style={{ objectFit: 'cover', ...style }}
    />
  );
}
