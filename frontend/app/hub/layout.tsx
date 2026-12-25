import { notFound } from 'next/navigation';
import { SHOW_HUB } from '@/lib/features';

export default function HubLayout({ children }: { children: React.ReactNode }) {
  if (!SHOW_HUB) notFound();
  return children;
}
