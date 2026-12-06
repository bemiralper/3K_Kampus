import { notFound } from 'next/navigation';
import SozlesmeEditorClient from '../../components/SozlesmeEditorClient';

interface Props {
  params: { id: string };
}

export default function SozlesmeDuzenlePage({ params }: Props) {
  const id = Number(params.id);
  if (!/^\d+$/.test(params.id) || !Number.isSafeInteger(id) || id < 1) notFound();
  return <SozlesmeEditorClient mode="edit" sozlesmeId={id} />;
}
