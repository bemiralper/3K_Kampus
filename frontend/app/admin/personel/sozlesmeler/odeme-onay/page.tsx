import { readBordroDonemi } from '../lib/bordro-navigation';
import OdemeOnayClient from './OdemeOnayClient';

export default function OdemeOnayPage({ searchParams }: { searchParams?: Record<string, string | string[] | undefined> }) {
  const period = readBordroDonemi(searchParams);
  return <OdemeOnayClient key={period ? `${period.year}-${period.month}` : 'default'} initialBordroPeriod={period} />;
}
