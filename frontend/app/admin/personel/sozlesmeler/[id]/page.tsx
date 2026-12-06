import { notFound } from 'next/navigation';
import SozlesmeDetayClient from '../components/SozlesmeDetayClient';

interface Props {
  params: { id: string };
  searchParams?: { aktivasyon?: string };
}

export default function SozlesmeDetayPage({ params, searchParams }: Props) {
  const id = Number(params.id);
  if (!/^\d+$/.test(params.id) || !Number.isSafeInteger(id) || id < 1) notFound();
  return <SozlesmeDetayClient sozlesmeId={id} activationPending={searchParams?.aktivasyon === '1'} />;
}
