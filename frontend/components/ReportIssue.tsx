'use client';

import ReportPhotos, { PhotoView } from '@/components/ReportPhotos';
import { useState, useEffect, useCallback, useRef } from 'react';
import dynamic from 'next/dynamic';
import { useTranslation } from 'react-i18next';
import { imageErrorText } from '@/lib/systemText';
import { createReport, getReports, updateReportStatus, apiErrorCode, findPossibleDuplicates, type PossibleDuplicate } from '@/lib/api';
import PossibleDuplicates from '@/components/PossibleDuplicates';
import EmailVerifyNotice from '@/components/EmailVerifyNotice';
import { isAbortError, nominatimFetch } from '@/lib/geocoding';
import { IMAGE_INPUT_ACCEPT, imageValueError, readImageFile, safeImageSrc } from '@/lib/imageValidation';
import toast from 'react-hot-toast';
import CharCounter from '@/components/CharCounter';
import { isTooLong } from '@/lib/limits';
import { MapPin, Search, Crosshair, ClipboardList, Send, Loader, CheckCircle, Clock, ThumbsUp, User, AlertCircle, Lightbulb, Droplets, HardHat, Trash2, Shield } from 'lucide-react';

// Dynamically import Leaflet components to avoid SSR issues
const MapContainer  = dynamic(() => import('react-leaflet').then((m) => m.MapContainer),  { ssr: false });
const TileLayer     = dynamic(() => import('react-leaflet').then((m) => m.TileLayer),     { ssr: false });
const Marker        = dynamic(() => import('react-leaflet').then((m) => m.Marker),        { ssr: false });
const Popup         = dynamic(() => import('react-leaflet').then((m) => m.Popup),         { ssr: false });
// @ts-ignore — useMapEvents is a hook, not a component; dynamic() typing mismatch is expected
const useMapEvents  = dynamic(() => import('react-leaflet').then((m) => ({ default: m.useMapEvents })), { ssr: false }) as any;

// Bagalkot city center
const BAGALKOT_CENTER: [number, number] = [16.18, 75.69];
const DEFAULT_ZOOM = 13;

const CATEGORIES = ['pothole', 'streetlight', 'water', 'sewage', 'garbage', 'other'] as const;

const CATEGORY_ICONS: Record<string, React.ReactNode> = {
  pothole: <AlertCircle size={14} />, streetlight: <Lightbulb size={14} />, water: <Droplets size={14} />, sewage: <HardHat size={14} />, garbage: <Trash2 size={14} />, other: <MapPin size={14} />,
};

const STATUS_STYLES: Record<string, { bg: string; color: string; label?: string }> = {
  pending:      { bg: '#eff6ff', color: '#1d4ed8', label: 'Submitted' },
  in_progress:  { bg: '#dbeafe', color: '#1e40af', label: 'In Progress' },
  resolved:     { bg: '#d1fae5', color: '#065f46', label: 'Resolved' },
  rejected:     { bg: '#fee2e2', color: '#991b1b', label: 'Rejected' },
  SUBMITTED:    { bg: '#eff6ff', color: '#1d4ed8', label: 'Submitted' },
  UNDER_REVIEW: { bg: '#fffbeb', color: '#b45309', label: 'Under Review' },
  VERIFIED:     { bg: '#ecfeff', color: '#0e7490', label: 'Verified' },
  ASSIGNED:     { bg: '#faf5ff', color: '#7e22ce', label: 'Assigned' },
  IN_PROGRESS:  { bg: '#dbeafe', color: '#1e40af', label: 'In Progress' },
  RESOLVED:     { bg: '#ecfdf5', color: '#047857', label: 'Resolved' },
  REJECTED:     { bg: '#fef2f2', color: '#b91c1c', label: 'Rejected' },
};

interface LatLng { lat: number; lng: number; }

interface StoreReport {
  id: string | number;
  title: string;
  description: string;
  category: string;
  status: string;
  lat: number;
  lng: number;
  address_text: string;
  location_approximate?: boolean;
  address?: string;
  ward_number: number | null;
  upvotes: number;
  photo_url: string | null;
  after_photo_url?: string | null;
  has_photo?: boolean;
  has_after_photo?: boolean;
  is_verified?: boolean;
  reporter_name: string;
  created_at: string;
  updated_at: string;
}

export default function ReportIssue() {
  const { t, i18n } = useTranslation();
  const [mounted, setMounted] = useState(false);
  const [pinLocation, setPinLocation] = useState<LatLng | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationMsg, setLocationMsg] = useState('');
  const [category, setCategory] = useState('pothole');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);
  const [addressText, setAddressText] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [checking, setChecking] = useState(false);
  // Possible duplicates belong to what was typed when they were asked for.
  const [found, setFound] = useState<{ key: string; list: PossibleDuplicate[] } | null>(null);
  const [successMsg, setSuccessMsg] = useState('');
  const [MapLib, setMapLib] = useState<any>(null);
  const [reports, setReports] = useState<StoreReport[]>([]);
  const [userRole, setUserRole] = useState('');
  const [resolvingIssueId, setResolvingIssueId] = useState<string | number | null>(null);
  const [afterPhotoBase64, setAfterPhotoBase64] = useState<string | null>(null);

  const fetchReports = useCallback(async () => {
    try {
      const res = await getReports();
      setReports(res.data.reports || []);
    } catch (err) {
      console.error('Failed to load reports:', err);
    }
  }, []);

  useEffect(() => {
    setMounted(true);
    setUserRole(localStorage.getItem('cc_user_role') || '');
    fetchReports();
    // Load leaflet map components only client-side
    Promise.all([
      import('react-leaflet'),
      import('leaflet'),
    ]).then(([rl, L]) => {
      // Fix default marker icon
      delete (L.Icon.Default.prototype as any)._getIconUrl;
      L.Icon.Default.mergeOptions({
        iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon-2x.png',
        iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon.png',
        shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png',
      });
      setMapLib({ rl, L });
    });
  }, [fetchReports]);

  // A newer map click cancels a lookup that has not been sent yet and ignores a stale answer.
  const reverseAbort = useRef<AbortController | null>(null);
  // True once the user types in the address field, so a late lookup never overwrites their text.
  const addressDirty = useRef(false);

  const handleSetLocation = async (lat: number, lng: number) => {
    setPinLocation({ lat, lng });
    setLocating(true);
    setLocationMsg(t('reportPage.fetching_address'));
    addressDirty.current = false;
    reverseAbort.current?.abort();
    const controller = new AbortController();
    reverseAbort.current = controller;
    try {
      const res = await nominatimFetch('reverse', { format: 'json', lat: String(lat), lon: String(lng) }, controller.signal);
      if (!res.ok) throw new Error(`Reverse lookup failed with status ${res.status}.`);
      const data = await res.json();
      if (data && data.display_name) {
        if (!addressDirty.current) setAddressText(data.display_name);
        setLocationMsg(t('report.locationSet'));
      } else {
        if (!addressDirty.current) setAddressText(`${lat.toFixed(4)}, ${lng.toFixed(4)}`);
        setLocationMsg(t('report.locationSet'));
      }
    } catch (err) {
      if (isAbortError(err)) return;
      // The pin stays where it was dropped; only the address text falls back to the coordinates.
      if (!addressDirty.current) setAddressText(`${lat.toFixed(4)}, ${lng.toFixed(4)}`);
      setLocationMsg(t('report.locationSet'));
      toast(t('report.lookupFailed'));
    } finally {
      if (reverseAbort.current === controller) setLocating(false);
    }
  };

  const handleSearchLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim() || isSearching) return;
    setIsSearching(true);
    setLocationMsg(t('reportPage.searching'));
    try {
      const res = await nominatimFetch('search', { format: 'json', q: searchQuery.trim(), limit: '1' });
      if (!res.ok) throw new Error(`Search failed with status ${res.status}.`);
      const data = await res.json();
      if (data && data.length > 0) {
        const result = data[0];
        const lat = parseFloat(result.lat);
        const lng = parseFloat(result.lon);
        setPinLocation({ lat, lng });
        setAddressText(result.display_name);
        setLocationMsg(t('report.locationSet'));
      } else {
        toast.error(t('reportPage.not_found'));
        setLocationMsg('');
      }
    } catch (err) {
      toast.error(t('reportPage.search_failed'));
      setLocationMsg('');
    } finally {
      setIsSearching(false);
    }
  };

  const useMyLocation = () => {
    if (!navigator.geolocation) {
      setLocationMsg(t('report.locationError'));
      return;
    }
    setLocating(true);
    setLocationMsg(t('reportPage.getting_location'));
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        handleSetLocation(pos.coords.latitude, pos.coords.longitude);
      },
      () => {
        setLocationMsg(t('report.locationError'));
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinLocation) { setLocationMsg(t('report.selectLocation')); return; }
    if (isTooLong(title, 'complaint_title') || isTooLong(description, 'complaint_description') || isTooLong(addressText, 'complaint_address')) return;
    const photoError = photoBase64 ? imageValueError(photoBase64) : null;
    if (photoError) { toast.error(imageErrorText(t, photoError)); return; }
    if (userRole === 'citizen') {
      const list = await askForDuplicates(pinLocation);
      if (list.length) { setFound({ key: draftKey, list }); return; }
    }
    await submitReport(pinLocation);
  };

  // The check is only a help: if it fails or is slow, the complaint is submitted as usual.
  const askForDuplicates = async (pin: LatLng): Promise<PossibleDuplicate[]> => {
    setChecking(true);
    try {
      const gaveUp = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 5000));
      const res = await Promise.race([findPossibleDuplicates({ category, title, description, lat: pin.lat, lng: pin.lng }), gaveUp]);
      return res.data.duplicates || [];
    } catch {
      return [];
    } finally {
      setChecking(false);
    }
  };

  const submitReport = async (pin: LatLng) => {
    setSubmitting(true);
    try {
      await createReport({
        category,
        title,
        description,
        lat: pin.lat,
        lng: pin.lng,
        address_text: addressText || `${pin.lat.toFixed(4)}, ${pin.lng.toFixed(4)}`,
        photo_url: photoBase64 || undefined,
      });
      toast.success(t('report.success'));
      setSuccessMsg(t('report.success'));
      setTitle('');
      setDescription('');
      setPhotoBase64(null);
      setFound(null);
      setPinLocation(null);
      setAddressText('');
      setLocationMsg('');
      const fileInput = document.getElementById('report-photo') as HTMLInputElement;
      if (fileInput) fileInput.value = '';
      await fetchReports(); // Refresh the reports list
      setTimeout(() => setSuccessMsg(''), 5000);
    } catch (err: any) {
      const msg = apiErrorCode(err) === 'EMAIL_NOT_VERIFIED'
        ? t('verifyEmail.required')
        : err.response?.status === 429 ? t('limits.rate_limited') : (err.response?.data?.error || t('common.error'));
      toast.error(msg);
      if (err.response?.status === 401) {
        toast.error(t('reportPage.login_first'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const draftKey = JSON.stringify([category, title, description, pinLocation]);
  const duplicates = found && found.key === draftKey ? found.list : null;

  const choosePhoto = (file: File, onReady: (value: string) => void, input?: HTMLInputElement) => {
    readImageFile(file).then(onReady).catch((err: Error) => {
      toast.error(imageErrorText(t, err.message));
      if (input) input.value = '';
    });
  };

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) choosePhoto(file, setPhotoBase64, e.target);
  };

  const handleStatusChange = async (id: string | number, newStatus: string) => {
    const sUpper = newStatus.toUpperCase();
    if (sUpper === 'RESOLVED') {
      setResolvingIssueId(id);
      return;
    }
    try {
      await updateReportStatus(id, sUpper, 'Status updated by ward officer');
      toast.success(t('reportPage.status_updated'));
      fetchReports();
    } catch (err: any) {
      toast.error(err.response?.data?.error || t('reportPage.status_failed'));
    }
  };

  const handleAfterPhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) choosePhoto(file, setAfterPhotoBase64, e.target);
  };

  const confirmResolution = async (id: string | number) => {
    try {
      await updateReportStatus(
        id,
        'RESOLVED',
        'Issue resolved on-site with proof photo recorded by ward officer',
        undefined,
        afterPhotoBase64 || undefined
      );
      toast.success(t('reportPage.resolved_done'));
      setResolvingIssueId(null);
      setAfterPhotoBase64(null);
      fetchReports();
    } catch (err: any) {
      toast.error(err.response?.data?.error || t('reportPage.resolve_failed'));
    }
  };

  const cancelResolution = () => {
    setResolvingIssueId(null);
    setAfterPhotoBase64(null);
  };

  if (!mounted) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 400 }}>
      <div style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', display: 'flex', alignItems: 'center', gap: 6 }}>
        <Loader size={16} className="animate-spin" /> {t('common.loading')}
      </div>
    </div>
  );

  const MapSection = MapLib ? (() => {
    const { MapContainer, TileLayer, Marker, Popup, useMapEvents } = MapLib.rl;

    function ClickableMap() {
      const map = useMapEvents({
        click(e: any) { handleSetLocation(e.latlng.lat, e.latlng.lng); },
      });
      
      useEffect(() => {
        if (pinLocation) {
          map.flyTo([pinLocation.lat, pinLocation.lng], map.getZoom() > 14 ? map.getZoom() : 15);
        }
      }, [pinLocation, map]);

      return null;
    }

    return (
      <MapContainer
        center={pinLocation ? [pinLocation.lat, pinLocation.lng] : BAGALKOT_CENTER}
        zoom={DEFAULT_ZOOM}
        style={{ height: '100%', width: '100%' }}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <ClickableMap />
        {/* Existing reports */}
        {reports.filter((r: StoreReport) => r.lat && r.lng).map((r: StoreReport) => (
          <Marker key={r.id} position={[r.lat, r.lng]}>
            <Popup>
              <div style={{ minWidth: 160 }}>
                <div style={{ fontWeight: 700, marginBottom: 4 }}>
                  {CATEGORY_ICONS[r.category]} {r.title}
                </div>
                <div style={{ fontSize: '0.75rem', color: '#64748b', marginBottom: 6 }}>{r.location_approximate ? t('common.approximate_location') : (r.address_text || r.address || '')}</div>
                <span
                  style={{
                    padding: '2px 8px',
                    borderRadius: 12,
                    fontSize: '0.7rem',
                    fontWeight: 600,
                    background: STATUS_STYLES[r.status]?.bg,
                    color: STATUS_STYLES[r.status]?.color,
                  }}
                >
                  {t(`report.status.${r.status}`)}
                </span>
              </div>
            </Popup>
          </Marker>
        ))}
        {/* User's pin */}
        {pinLocation && (
          <Marker position={[pinLocation.lat, pinLocation.lng]}>
            <Popup>📍 {t('report.locationSet')}</Popup>
          </Marker>
        )}
      </MapContainer>
    );
  }) : null;

  return (
    <div className="page-container" style={{ paddingTop: 24, paddingBottom: 48 }}>
      <EmailVerifyNotice />
      {/* Header */}
      <div className="page-header animate-fade-in-up">
        <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <MapPin size={28} /> {t('report.title')}
        </h1>
        <p className="page-subtitle">{t('report.subtitle')}</p>
      </div>

      {/* Success Banner */}
      {successMsg && (
        <div
          style={{
            background: 'linear-gradient(135deg, #d1fae5, #a7f3d0)',
            border: '1px solid #6ee7b7',
            borderRadius: 12,
            padding: '14px 20px',
            marginBottom: 20,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            color: '#065f46',
            fontWeight: 600,
            animation: 'fadeInUp 0.4s ease',
          }}
        >
          <CheckCircle size={18} /> {successMsg}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 420px', gap: 24 }}>
        {/* Map Panel */}
        <div
          className="civic-card"
          style={{ padding: 0, overflow: 'hidden', height: 560 }}
        >
          {/* Map header bar */}
          <div
            style={{
              padding: '12px 16px',
              background: 'linear-gradient(135deg, #0f2d5c, #1a4fa0)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <form onSubmit={handleSearchLocation} style={{ display: 'flex', gap: 6, flex: 1, marginRight: 16 }}>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('reportPage.search_placeholder')}
                style={{
                  flex: 1, padding: '6px 12px', borderRadius: 20, border: 'none',
                  fontSize: '0.85rem', outline: 'none'
                }}
              />
              <button
                type="submit"
                disabled={isSearching}
                style={{
                  background: 'rgba(255,255,255,0.2)', color: 'white', border: 'none',
                  borderRadius: 20, padding: '6px 12px', cursor: 'pointer', fontSize: '0.85rem'
                }}
              >
                {isSearching ? <Loader size={14} className="animate-spin" /> : <Search size={14} />}
              </button>
            </form>
            <button
              id="use-my-location-btn"
              onClick={useMyLocation}
              disabled={locating}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 14px',
                borderRadius: 20,
                border: 'none',
                background: locating ? '#94a3b8' : '#f59e0b',
                color: locating ? 'white' : '#1a1a1a',
                fontWeight: 700,
                fontSize: '0.78rem',
                cursor: locating ? 'not-allowed' : 'pointer',
                transition: 'all 0.2s',
              }}
            >
              <Crosshair size={14} /> {locating ? t('report.locating') : t('report.useLocation')}
            </button>
          </div>

          {/* Map */}
          <div style={{ height: 'calc(100% - 52px)' }}>
            {MapLib ? (
              (() => {
                const { MapContainer, TileLayer, Marker, Popup, useMapEvents } = MapLib.rl;

                function ClickableMap() {
                  useMapEvents({
                    click(e: any) {
                      // Drops the pin, then looks up its address (the field stays editable).
                      handleSetLocation(e.latlng.lat, e.latlng.lng);
                    },
                  });
                  return null;
                }

                return (
                  <MapContainer
                    center={pinLocation ? [pinLocation.lat, pinLocation.lng] : BAGALKOT_CENTER}
                    zoom={DEFAULT_ZOOM}
                    style={{ height: '100%', width: '100%' }}
                  >
                    <TileLayer
                      attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                      url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                    />
                    <ClickableMap />
                    {reports.map((r) => (
                      <Marker key={r.id} position={[r.lat, r.lng]}>
                        <Popup>
                          <div style={{ minWidth: 170 }}>
                            <div style={{ fontWeight: 700, marginBottom: 4 }}>
                              {CATEGORY_ICONS[r.category] || <MapPin size={14} />} {r.title}
                            </div>
                            <div style={{ fontSize: '0.75rem', color: '#64748b', marginBottom: 6 }}>
                              {r.location_approximate ? t('common.approximate_location') : (r.address_text || t('reportPage.location_reported'))}
                            </div>
                            <span
                              style={{
                                padding: '2px 8px',
                                borderRadius: 12,
                                fontSize: '0.7rem',
                                fontWeight: 600,
                                background: STATUS_STYLES[r.status]?.bg,
                                color: STATUS_STYLES[r.status]?.color,
                              }}
                            >
                              {t(`report.status.${r.status}`)}
                            </span>
                          </div>
                        </Popup>
                      </Marker>
                    ))}
                    {pinLocation && (
                      <Marker position={[pinLocation.lat, pinLocation.lng]}>
                        <Popup><MapPin size={14} /> {t('reportPage.your_location')}</Popup>
                      </Marker>
                    )}
                  </MapContainer>
                );
              })()
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: 'var(--text-muted)' }}>
                {t('reportPage.loading_map')}
              </div>
            )}
          </div>

          {/* Location hint */}
          {locationMsg && (
            <div
              style={{
                position: 'absolute',
                bottom: 12,
                left: '50%',
                transform: 'translateX(-50%)',
                background: pinLocation ? '#065f46' : '#92400e',
                color: 'white',
                padding: '6px 16px',
                borderRadius: 20,
                fontSize: '0.8rem',
                fontWeight: 600,
                boxShadow: '0 2px 12px rgba(0,0,0,0.2)',
                zIndex: 1000,
                whiteSpace: 'nowrap',
              }}
            >
              {locationMsg}
            </div>
          )}
        </div>

        {/* Form Panel */}
        <form
          onSubmit={handleSubmit}
          className="civic-card animate-fade-in-up delay-100"
          style={{ padding: 28, display: 'flex', flexDirection: 'column', gap: 20, alignSelf: 'start' }}
        >
          <h2 style={{ fontSize: '1.1rem', fontWeight: 700, color: 'var(--text-primary)', marginBottom: 4, display: 'flex', alignItems: 'center', gap: 8 }}>
            <ClipboardList size={20} /> {t('reportPage.issue_details')}
          </h2>

          {/* Category */}
          <div className="form-group">
            <label className="form-label">{t('report.category')}</label>
            <select
              id="report-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="form-input form-select"
              required
            >
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {t(`report.categories.${cat}`)}
                </option>
              ))}
            </select>
          </div>

          {/* Title */}
          <div className="form-group">
            <label className="form-label">{t('report.issueTitle')}</label>
            <input
              id="report-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t('report.titlePlaceholder')}
              className="form-input"
              required
            />
            <CharCounter value={title} limit="complaint_title" />
          </div>

          {/* Description */}
          <div className="form-group">
            <label className="form-label">{t('report.description')}</label>
            <textarea
              id="report-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('report.descriptionPlaceholder')}
              className="form-input"
              rows={4}
              style={{ resize: 'vertical' }}
            />
            <CharCounter value={description} limit="complaint_description" />
          </div>

          {/* Address: filled in from the map, and editable */}
          <div className="form-group">
            <label className="form-label" htmlFor="report-address">{t('report.address')}</label>
            <input
              id="report-address"
              type="text"
              value={addressText}
              onChange={(e) => { addressDirty.current = true; setAddressText(e.target.value); }}
              placeholder={t('report.addressPlaceholder')}
              className="form-input"
            />
            <CharCounter value={addressText} limit="complaint_address" />
          </div>

          {/* Photo */}
          <div className="form-group">
            <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <MapPin size={16} /> {t('reportPage.before_required')}
            </label>
            <div
              onClick={() => {
                const input = document.createElement('input');
                input.type = 'file';
                input.accept = IMAGE_INPUT_ACCEPT;
                input.onchange = (e: any) => {
                  const file = e.target.files[0];
                  if (file) choosePhoto(file, setPhotoBase64);
                };
                input.click();
              }}
              onDragOver={(e) => { e.preventDefault(); e.currentTarget.style.borderColor = 'var(--color-primary)'; e.currentTarget.style.background = '#eff6ff'; }}
              onDragLeave={(e) => { e.currentTarget.style.borderColor = '#cbd5e1'; e.currentTarget.style.background = '#f8fafc'; }}
              onDrop={(e) => {
                e.preventDefault();
                e.currentTarget.style.borderColor = '#cbd5e1';
                e.currentTarget.style.background = '#f8fafc';
                const file = e.dataTransfer.files[0];
                if (file) choosePhoto(file, setPhotoBase64);
              }}
              style={{
                border: '2px dashed #cbd5e1', borderRadius: 12,
                padding: photoBase64 ? '8px' : '32px 20px',
                textAlign: 'center', cursor: 'pointer',
                background: '#f8fafc', transition: 'all 0.2s',
                marginBottom: 16,
              }}
            >
              {photoBase64 ? (
                <div style={{ position: 'relative' }}>
                  <img
                    src={safeImageSrc(photoBase64) ?? undefined}
                    alt={t('reportPage.before_preview')}
                    style={{ width: '100%', maxHeight: 200, objectFit: 'cover', borderRadius: 8 }}
                  />
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); setPhotoBase64(null); }}
                    style={{
                      position: 'absolute', top: 8, right: 8,
                      width: 28, height: 28, borderRadius: '50%',
                      background: 'rgba(0,0,0,0.6)', color: 'white',
                      border: 'none', cursor: 'pointer',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: '1rem', fontWeight: 700,
                    }}
                  >×</button>
                  <div style={{ marginTop: 8, fontSize: '0.78rem', color: 'var(--color-primary)', fontWeight: 600 }}>
                    {t('reportPage.photo_ready')}
                  </div>
                </div>
              ) : (
                <>
                  <div style={{ fontSize: '2rem', marginBottom: 8, color: '#94a3b8' }}>
                    <AlertCircle size={36} />
                  </div>
                  <div style={{ fontWeight: 600, color: '#475569', fontSize: '0.9rem', marginBottom: 4 }}>
                    {t('reportPage.upload_prompt')}
                  </div>
                  <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>
                    {t('reportPage.formats')}
                  </div>
                </>
              )}
            </div>

            <div style={{ color: '#94a3b8', fontSize: '0.75rem', marginTop: 8 }}>
              {t('report.photoPrivacy')}
            </div>
          </div>

          {/* Location indicator */}
          <div
            style={{
              padding: '10px 14px',
              borderRadius: 8,
              background: pinLocation ? '#d1fae5' : '#f8fafc',
              border: `1.5px solid ${pinLocation ? '#6ee7b7' : '#e2e8f0'}`,
              fontSize: '0.85rem',
              color: pinLocation ? '#065f46' : 'var(--text-muted)',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            {pinLocation ? (
              <><CheckCircle size={14} /> {t('report.locationSet')} <span style={{ opacity: 0.7, fontSize: '0.75rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '280px' }}>({addressText || `${pinLocation.lat.toFixed(4)}, ${pinLocation.lng.toFixed(4)}`})</span></>
            ) : (
              <><MapPin size={14} /> {t('report.mapInstruction')}</>
            )}
          </div>

          {/* Automated Prioritization Notice */}
          <div
            style={{
              padding: '10px 14px',
              borderRadius: 8,
              background: '#eff6ff',
              border: '1px solid #bfdbfe',
              fontSize: '0.78rem',
              color: '#1d4ed8',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              lineHeight: 1.4,
            }}
          >
            <Shield size={16} color="#2563eb" style={{ flexShrink: 0 }} />
            <span>
              <strong>{t('reportPage.triage_title')}</strong> {t('reportPage.triage_body')}
            </span>
          </div>

          {duplicates && pinLocation && (
            <PossibleDuplicates
              duplicates={duplicates}
              submitting={submitting}
              onSubmitAnyway={() => submitReport(pinLocation)}
              onClose={() => setFound(null)}
            />
          )}

          {/* Submit */}
          <button
            id="submit-report-btn"
            type="submit"
            hidden={Boolean(duplicates)}
            disabled={checking || submitting || isTooLong(title, 'complaint_title') || isTooLong(description, 'complaint_description') || isTooLong(addressText, 'complaint_address')}
            className="btn-primary"
            style={{ display: duplicates ? 'none' : undefined, justifyContent: 'center', padding: '12px', fontSize: '0.95rem', opacity: submitting || checking ? 0.7 : 1 }}
          >
            {checking ? <><Loader size={16} className="animate-spin" /> {t('duplicates.checking')}</> : submitting ? <><Loader size={16} className="animate-spin" /> {t('report.submitting')}</> : <><Send size={16} /> {t('report.submit')}</>}
          </button>
        </form>
      </div>

      {/* Recent Reports List */}
      <div style={{ marginTop: 40 }}>
        <h2 style={{ fontSize: '1.3rem', fontWeight: 700, marginBottom: 20, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Clock size={22} /> {t('report.recentReports')}
        </h2>
        {reports.length === 0 ? (
          <div style={{
            textAlign: 'center', padding: '40px 20px',
            background: '#f8fafc', borderRadius: 16, border: '1.5px dashed #e2e8f0',
            color: 'var(--text-muted)', fontSize: '0.9rem',
          }}>
            {t('reportPage.none_reported')}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {reports.map((r, i) => (
              <div
                key={r.id}
                data-testid="report-card"
                className="civic-card animate-fade-in-up"
                style={{ padding: 0, overflow: 'hidden', animationDelay: `${i * 80}ms` }}
              >
                {/* Card header with category + status */}
                <div style={{
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                  padding: '14px 20px', borderBottom: '1px solid #f1f5f9',
                  background: 'linear-gradient(135deg, #f8fafc, #ffffff)',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{
                      fontSize: '1.4rem', width: 40, height: 40, display: 'flex', alignItems: 'center',
                      justifyContent: 'center', borderRadius: 12, background: '#f1f5f9',
                    }}>
                      {CATEGORY_ICONS[r.category] || <MapPin size={20} />}
                    </span>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--text-primary)' }}>
                        {r.title}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 2, textTransform: 'capitalize' }}>
                        {t(`report.categories.${r.category}`, { defaultValue: r.category.replace('_', ' ') })}
                      </div>
                    </div>
                  </div>
                  
                  {userRole === 'government' ? (
                    resolvingIssueId === r.id ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, background: '#f8fafc', padding: 12, borderRadius: 8, border: '1px solid #cbd5e1' }}>
                        <div style={{ fontSize: '0.8rem', fontWeight: 600, color: '#334155' }}>{t('reportPage.upload_proof')}</div>
                        <input type="file" accept={IMAGE_INPUT_ACCEPT} onChange={handleAfterPhotoUpload} style={{ fontSize: '0.8rem' }} />
                        <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                          <button onClick={() => confirmResolution(r.id)} className="btn-primary" style={{ padding: '4px 12px', fontSize: '0.75rem', borderRadius: 4 }}>
                            {t('reportPage.confirm')}
                          </button>
                          <button onClick={cancelResolution} className="btn-secondary" style={{ padding: '4px 12px', fontSize: '0.75rem', borderRadius: 4 }}>
                            {t('common.cancel')}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <select
                        value={r.status.toUpperCase() === 'PENDING' ? 'SUBMITTED' : r.status.toUpperCase()}
                        onChange={(e) => handleStatusChange(r.id, e.target.value)}
                        style={{
                          padding: '4px 8px', borderRadius: 6, fontSize: '0.75rem', fontWeight: 700,
                          background: STATUS_STYLES[r.status]?.bg || '#f1f5f9',
                          color: STATUS_STYLES[r.status]?.color || '#64748b',
                          border: '1px solid #cbd5e1', cursor: 'pointer', outline: 'none'
                        }}
                      >
                        <option value="SUBMITTED">{t('report.status.SUBMITTED')}</option>
                        <option value="UNDER_REVIEW">{t('report.status.UNDER_REVIEW')}</option>
                        <option value="VERIFIED">{t('report.status.VERIFIED')}</option>
                        <option value="ASSIGNED">{t('report.status.ASSIGNED')}</option>
                        <option value="IN_PROGRESS">{t('report.status.IN_PROGRESS')}</option>
                        <option value="RESOLVED">{t('report.status.RESOLVED')}</option>
                        <option value="REJECTED">{t('report.status.REJECTED')}</option>
                      </select>
                    )
                  ) : !r.is_verified && r.status.toUpperCase() !== 'REJECTED' ? (
                    <span style={{
                      padding: '4px 12px', borderRadius: 20, fontSize: '0.72rem', fontWeight: 700,
                      background: '#fffbeb', color: '#b45309',
                      textTransform: 'uppercase', letterSpacing: '0.04em',
                    }}>
                      {t('report.status.UNDER_REVIEW')}
                    </span>
                  ) : (
                    <span style={{
                      padding: '4px 12px', borderRadius: 20, fontSize: '0.72rem', fontWeight: 700,
                      background: STATUS_STYLES[r.status]?.bg || '#f1f5f9',
                      color: STATUS_STYLES[r.status]?.color || '#64748b',
                      textTransform: 'uppercase', letterSpacing: '0.04em',
                    }}>
                      {t(`report.status.${r.status}`, r.status)}
                    </span>
                  )}
                </div>

                {/* Card body with details */}
                <div style={{ padding: '16px 20px' }}>
                  {r.description && (
                    <p style={{
                      fontSize: '0.85rem', color: 'var(--text-secondary)', lineHeight: 1.6,
                      marginBottom: 14, maxHeight: 60, overflow: 'hidden',
                    }}>
                      {r.description}
                    </p>
                  )}

                  {/* Photo display */}
                  <ReportPhotos report={r}>
                    {({ before, after, fail }) => (before.state === 'none' && after.state === 'none' ? null : (
                      <div style={{
                        marginBottom: 14, borderRadius: 10, overflow: 'hidden',
                        border: '1px solid #e2e8f0', display: 'flex', alignItems: 'flex-start', gap: 8
                      }}>
                        {before.state !== 'none' && (
                          <div style={{ flex: 1, position: 'relative' }}>
                            <PhotoView slot={before} alt={t('reportPage.before')} onFail={fail} style={{ display: 'block', width: '100%', height: 160 }} />
                            {before.state === 'ready' && after.state === 'ready' && <div style={{ position: 'absolute', top: 8, left: 8, background: 'rgba(0,0,0,0.6)', color: 'white', padding: '2px 8px', borderRadius: 4, fontSize: '0.7rem' }}>{t('reportPage.before')}</div>}
                          </div>
                        )}
                        {after.state !== 'none' && (
                          <div style={{ flex: 1, position: 'relative' }}>
                            <PhotoView slot={after} alt={t('reportPage.after')} onFail={fail} style={{ display: 'block', width: '100%', height: 160 }} />
                            {after.state === 'ready' && <div style={{ position: 'absolute', top: 8, right: 8, background: 'rgba(16,185,129,0.85)', color: 'white', padding: '2px 8px', borderRadius: 4, fontSize: '0.7rem' }}>{t('reportPage.after')}</div>}
                          </div>
                        )}
                      </div>
                    ))}
                  </ReportPhotos>

                  {/* Meta info row */}
                  <div style={{
                    display: 'flex', flexWrap: 'wrap', gap: 16,
                    fontSize: '0.78rem', color: 'var(--text-muted)',
                  }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <MapPin size={12} /> {r.location_approximate ? t('common.approximate_location') : (r.address_text || `${r.lat.toFixed(4)}, ${r.lng.toFixed(4)}`)}
                    </span>
                    {r.reporter_name && (
                      <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <User size={12} /> {r.reporter_name}
                      </span>
                    )}
                    <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <Clock size={12} /> {new Date(r.created_at).toLocaleDateString(i18n.language === 'kn' ? 'kn-IN' : 'en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                    </span>
                    {r.upvotes > 0 && (
                      <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <ThumbsUp size={12} /> {t('reportPage.upvotes', { n: r.upvotes })}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <style>{`
        @media (max-width: 900px) {
          .report-grid { grid-template-columns: 1fr !important; }
        }
      `}</style>
    </div>
  );
}
