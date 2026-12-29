import { PageLoadingCard } from "@/components/ui/PageLoadingCard";

/** Ortak tab / sayfa lazy-load göstergesi */
export default function TabPanelLoading({ label = "Yükleniyor…" }: { label?: string }) {
  return <PageLoadingCard label={label} variant="inline" />;
}
