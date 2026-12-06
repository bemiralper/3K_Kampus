import { readBordroDonemi } from '../lib/bordro-navigation';
import MaasBordrosuClient from './PuantajClient';

export default function MaasBordrosuPage({ searchParams }: { searchParams?: Record<string, string | string[] | undefined> }) {
  const period = readBordroDonemi(searchParams);
  const bordro = searchParams?.bordro;
  const detailId = typeof bordro === 'string' && /^\d+$/.test(bordro) ? Number(bordro) : undefined;
  return <MaasBordrosuClient key={period ? `${period.year}-${period.month}` : 'default'} initialBordroPeriod={period} initialOzelDetayId={detailId} />;
}
