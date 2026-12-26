import { redirect } from "next/navigation";

export default function BildirimSablonlariRedirectPage() {
  redirect("/admin/iletisim/sablonlar?tab=auto");
}
