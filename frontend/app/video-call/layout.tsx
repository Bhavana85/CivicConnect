import { notFound } from 'next/navigation';
import { SHOW_VIDEO_CALL } from '@/lib/features';

export default function VideoCallLayout({ children }: { children: React.ReactNode }) {
  if (!SHOW_VIDEO_CALL) notFound();
  return children;
}
