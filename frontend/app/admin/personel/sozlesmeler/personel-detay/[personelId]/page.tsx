import { notFound } from 'next/navigation';
import PersonelDetayClient from './PersonelDetayClient';
import { odemeGecmisiGeriHref } from '../../lib/bordro-navigation';

interface Props {
  params: { personelId: string };
  searchParams?: Record<string, string | string[] | undefined>;
}

export default function PersonelDetayPage({ params, searchParams }: Props) {
  const id = Number(params.personelId);
  if (!/^\d+$/.test(params.personelId) || !Number.isSafeInteger(id) || id < 1) notFound();
  return <PersonelDetayClient personelId={id} backHref={odemeGecmisiGeriHref(searchParams)} />;
}
