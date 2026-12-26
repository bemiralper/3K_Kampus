import { redirect } from "next/navigation";

interface GoogleKisilerRedirectProps {
  searchParams?: Record<string, string | string[] | undefined>;
}

export default function GoogleKisilerRedirectPage({ searchParams }: GoogleKisilerRedirectProps) {
  const qs = new URLSearchParams();
  qs.set("tab", "google");
  if (searchParams) {
    for (const [key, value] of Object.entries(searchParams)) {
      if (key === "tab" || value == null) continue;
      if (Array.isArray(value)) {
        for (const item of value) qs.append(key, item);
      } else {
        qs.set(key, value);
      }
    }
  }
  redirect(`/admin/iletisim/whatsapp-hesaplari?${qs.toString()}`);
}
