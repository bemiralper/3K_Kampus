import { redirect } from "next/navigation";

export default function MetaSablonlarRedirectPage() {
  redirect("/admin/iletisim/sablonlar?tab=meta");
}
