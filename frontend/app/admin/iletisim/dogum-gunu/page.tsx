import { redirect } from "next/navigation";

export default function DogumGunuRedirectPage() {
  redirect("/admin/iletisim/sablonlar?tab=birthday");
}
