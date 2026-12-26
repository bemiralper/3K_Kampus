import { redirect } from "next/navigation";

export default function YonlendirmeRedirectPage() {
  redirect("/admin/iletisim/whatsapp-hesaplari?tab=routing");
}
