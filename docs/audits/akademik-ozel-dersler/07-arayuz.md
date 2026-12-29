# 07 — Arayüz, Responsive ve WCAG 2.2 AA Denetim Kanıtları (Başlangıç)

## 1. Responsive & Zoom Kapsamı (`ui_full_audit.mjs`, `ui_extra_audit.mjs`)
- **Test Edilen 6 Ekran:** `ogrenci-programlari`, `ogrenci-ozel-ders`, `birebir-ders-oturumlari`, `birebir-telafi-dersleri`, `premium-paketler`, `hakedis-takibi`.
- **33 Sabit Kırılım Genişliği + iPhone 13 (`390×844`) + 16px Kademeli Tarama (`320..2560px`) + Yakınlaştırma (`67%..400%` eşdeğer viewport):**
  - Tüm 6 ekranda ve `Matris` / `Oturumlar` / `Ayarlar` sekmelerinde yatay taşma: **`0`** (`overflows: []`).
- **Console & Page Errors:** `0` console error, `0` uncaught page error (`admin` senaryosunda); ancak `readOnlyCheck` altında `birebir-ders-oturumlari` ekranı `POST /oturumlar/ensure/` `403` üretiyor.

## 2. Doğrulanan Başlangıç Arayüz & Erişilebilirlik Bulguları

| Ekran | Ölçülen Bulgu | Başlangıç Kanıt Değeri | Bulgu ID |
|---|---|---|---|
| `ogrenci-programlari` | Açılır satır öğrenci bağlantısı (`op-row-link`) yüksekliği `23px` (<24px) | `smallTargetsCount: 2` (`h: 23`) | `OZL2-14` |
| `ogrenci-programlari` | Koyu temada `Pasif` durum metni kontrastı düşük | `ratio: 2.36` (`rgb(71,85,105)` / `rgb(15,23,42)`) | `OZL2-13` |
| `ogrenci-ozel-ders` | `SlotSureFields` içindeki 3 form alanı etiketsiz (`Başlangıç`, `Bitiş`, `Hedef saat`) | `create_drawer_unlabeled_inputs: 3` | `OZL2-15` |
| `ogrenci-ozel-ders` | `div.od-board-card[role="button"]` ve `div.od-ledger-row[role="button"]` içinde `<button>`/`<input>` | `nestedInteractiveCount: 1` (Takvim), `nested: 4` (Matris/Oturumlar/Ayarlar) | `OZL2-16` |
| `ogrenci-ozel-ders` | `.od-board-card-check` (`18×18 px`), `.od-ws-pulse-link` (`50×19 px`) | `smallTargetsCount: 3` | `OZL2-14` |
| `ogrenci-ozel-ders` | Açık tema `.od-board-time` (`3.1`, `3.6`) ve `#64748b` etiketler (`4.41`); koyu temada sekme/mod butonları (`2.74–3.65`) ve `.od-btn-primary` (`4.1`) | `lowContrastCount: 7` (Açık) | `OZL2-13` |
| `ogrenci-ozel-ders` | `OgrenciOzelDersDetayDrawer.submitSlotEdit` geçersiz saat aralığında sessiz `return` | UX sessiz başarısızlık | `OZL2-11` |
| `birebir-ders-oturumlari` | Read-only açılışta `ensure/` `403` ve yazma butonları aktif; detay çekmecesinde çift `sebep_aciklama` | `oturum_detail_sebep: "Hastalık — Ateşi var — Ateşi var"` | `OZL2-04`, `OZL2-05` |
| `birebir-telafi-dersleri` | `ConfirmDialog` buton metni `"Vazgeç"` / `"İptal"` belirsiz | Manuel inceleme (`BirebirTelafiClient.tsx:504-518`) | `OZL2-10` |
| `premium-paketler` | Koyu temada `.ogd-aselect-trigger` açık zemin üzerinde beyaz yazı | `ratio: 1.04` (`rgb(238,243,249)` / `rgb(244,247,252)`) | `OZL2-13` |
| `premium-paketler` | Client min/max sınırları (`max=40`, `15..240`) backend (`1..14`, `10..300`) ile uyumsuz | Kod incelemesi + doğrulama matrisi | `OZL2-12` |
| `hakedis-takibi` | `Öğretmen Özeti` yalnızca aktif 25 satırlık sayfayı topluyor | 40 satır / 3 öğretmen varken `"Öğretmen Özeti (2)"` | `OZL2-01` |
| `hakedis-takibi` | `.od-hk-detail-link` (`h: 21`) ve tablo checkboxları (`16×16`) `<24 px` | `smallTargetsCount: 32` | `OZL2-14` |
| `hakedis-takibi` | Koyu temada `AuraSelect` `.ogd-aselect-value` düşük kontrastlı (`1.04:1`) | `ratio: 1.04` | `OZL2-13` |
| Ortak bileşenler | `DersOzetShareButtons`, `HaftalikProgramGrid`, `HaftalikProgramShareButtons` import edilmiyor | Workspace grep doğrulaması | `OZL2-17` |

## 3. Laboratuvar Yükleme ve Klavye Metrikleri (`ui_extra_audit.mjs`)
- **Escape & Odak Dönüşü:** `Ders Ekle` çekmecesinde `Escape` basıldığında odak tetikleyici `BUTTON.od-btn.od-btn-primary.od-btn-sm` üzerine başarıyla dönüyor.
- **CLS:** Tüm 6 ekranda `0`.
- **FCP / DOM Interactive (mock API ile laboratuvar ölçümü):** `216–492 ms` FCP, `207–466 ms` DOM Interactive.
