import { redirect } from 'next/navigation';

type LoginPageProps = {
  searchParams?: Record<string, string | string[] | undefined>;
};

export default function LoginPage({ searchParams }: LoginPageProps) {
  const params = new URLSearchParams();
  params.set('giris', '1');
  if (searchParams) {
    for (const [key, value] of Object.entries(searchParams)) {
      if (key === 'giris' || value === undefined) continue;
      if (Array.isArray(value)) {
        for (const item of value) params.append(key, item);
      } else {
        params.set(key, value);
      }
    }
  }
  redirect(`/?${params.toString()}`);
}
