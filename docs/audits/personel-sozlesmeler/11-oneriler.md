# 11 — Ürün ve Teknik İyileştirme Önerileri (Onay Bekleyen)

> Bu öneriler MOD 2 kapsamında **uygulanmamıştır**. Her biri onay sonrası MOD 3'te etki, kabul ölçütü ve geri dönüş planıyla yürütülmelidir.

## Kısa Vade (Düşük Risk, Yüksek Fayda)

1. **`AGENTS.md` ve belge güncellemesi (`F-16`):** `AGENTS.md` hâlâ Django 4.2 ve eski test sayılarını anıyor; gerçek çalışma ortamı Django `5.2.20` ve PostgreSQL `17.10`.
   - *Fayda:* Geliştirici ve ajan yönlendirmesinde hata riskini azaltır. *Maliyet:* Çok düşük. *Risk:* Yok.
2. **Süresi geçmiş `AKTIF` sözleşme rozeti (`F-13`):** Liste ekranında `bitis_tarihi < bugün` ve `durum === 'AKTIF'` kayıtlar için `"Süresi geçti"` uyarısı göstermek.
   - *Fayda:* Operasyonel farkındalık. *Maliyet:* Düşük. *Risk:* Düşük.
3. **`expire_personel_contracts` zamanlama (`F-16`):** Mevcut yönetim komutunu günlük cron / dokümantasyona bağlamak.
   - *Fayda:* Süresi dolmuş sözleşmelerin otomatik `SURESI_DOLMU` geçişi. *Maliyet:* Düşük. *Risk:* Orta (geçiş bildirimi ve bordro etkileri onaylanmalı).
4. **Tarihsel dev DB mutabakatı (`F-14`):** `lms_db` üzerinde raporlanan `avans_farki: 1` (#31), `kilitli_maas_farki: 6`, `odendi_finanssiz: 23`, `korunan_donem_disi: 11` satırlarının finans sorumlusuyla tek tek doğrulanması.
   - *Fayda:* Rapor/muhasebe tutarlılığı. *Risk:* Yüksek — yedeği alınmadan otomatik script koşulmamalı.

## Orta Vade (MOD 3 Gerektirir)

5. **Editörde `AppDatePicker` ve `PortalSelect` standardizasyonu (`F-13`):** `SozlesmeEditorClient.tsx` içindeki ham `<input type="date">` (ABD `08/20/2026` gösterimi) ve `<select>` alanlarını ortak bileşenlere taşımak, emoji sekme ikonlarını `lucide-react` ikonlarıyla değiştirmek ve `e2e/sozlesmeler-liste.spec.ts` seçicilerini birlikte güncellemek.
   - *Kabul ölçütü:* Tüm tarih alanları `GG.AA.YYYY` biçiminde görünür, koyu temada tutarlı, E2E testleri yeşil.
6. **Koyu tema `BordroIbanLine` & AntD Modal/Drawer desteği (`F-10` uzantısı):** `puantaj-1440-dark.png` ve `odeme-onay-1440-dark.png` üzerinde küçük beyaz kalan `IBAN` düğmesini ve `AvansDrawer` / `BordroOdemeModal` AntD `ConfigProvider` karanlık algoritmasını tüm admin portal genelinde merkezîleştirmek.
7. **Veritabanı `CHECK` ve `UNIQUE` kısıtları + yedek indeks temizliği (`F-15`):**
   - `bitis_tarihi >= baslangic_tarihi`, `sgk_gun BETWEEN 0 AND 30`, `ay BETWEEN 1 AND 12`, `tutar > 0`, `UNIQUE (kurum_id, sozlesme_no)`.
   - `sozlesme_id` üzerinde tekil ve bileşik indekslerle örtüşen 5 yedek indeksin gözden geçirilmesi.
   - *Önkoşul:* Önce `lms_db` ve canlı veri ihlal taraması; geri dönüş: migration `reverse_sql`.
8. **`generate_sozlesme_no` yarış koşulu koruması (`F-16`):** Aynı anda iki sözleşme oluşturulurken sayaç çakışmasını önlemek için `select_for_update()` veya `UNIQUE (kurum_id, sozlesme_no)` + tekrar deneme.
9. **Kısmi `maas_plani` tarih sınırı doğrulaması (`F-08` kalan):** `parse_sozlesme_body(..., partial=True)` durumunda gelen `maas_plani` satır tarihlerini mevcut sözleşme başlangıç/bitişiyle sunucu tarafında doğrulamak.

## Uzun Vade (Mimari / Bakım Borcu)

10. **Büyük dosyaların parçalanması (`F-16`):** `sozlesme_views.py` (2443+ satır), `PuantajClient.tsx` (1548+ satır), `SozlesmeEditorClient.tsx` (1414+ satır), `BordroOdemeModal.tsx` (1342+ satır), `payroll_finance_service.py` (1263 satır) dosyalarının domain bazlı küçük alt modüllere bölünmesi.
11. **Tek sözleşme belge kaynağı (`F-16`):** `PersonelSozlesmeBelgesi.tsx` (HTML yazdırma/QR) ve `contract_pdf_html.py` (sunucu PDF) çift şablonunu tek paylaşılan veri/şema veya tek render yoluna indirmek; böylece `F-01` gibi sapmalar yapısal olarak önlenir.
12. **Yük, gerçek cihaz ve ekran okuyucu test hattı:** 10k/100k sentetik bordro yük testi ve VoiceOver/NVDA + gerçek Safari/iOS testlerinin periyodik koşumu.
