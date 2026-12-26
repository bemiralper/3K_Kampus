# Şablonlar Merkezi — Karar Bekleyen Konular ve Geliştirme Önerileri (Tamamı Uygulandı)

**Son güncelleme:** 27 Aralık 2026

> Bu dosyadaki tüm maddeler kullanıcı onayıyla **uygulanmış ve doğrulanmıştır** (`158/158` Django testi PASS, `tsc` `0` kaynak hatası, canlı Docker DB güncellendi).

## 1. Uygulanan İş Kuralı Kararları
1. **Fail-closed kurum erişimi (`backend/shared/kurum_access.py`):** Kurum bağı olmayan (süper kullanıcı dışı) hesaplara `False` döndürülür. Canlı Docker DB'de etkilenen aktif kullanıcı sayısı: **`0`**. Eski 3 test fixture'ı (`test_template.py`, `test_shared_waba_templates.py`) `kurum=self.kurum` ile güncellendi.
2. **`NotificationEventCatalog` / `NotificationSchedule` okuma yetkisi:** `NotificationScheduleView` (`GET/PUT`, `finans.gun_sonu` dahil) `CommunicationConfigPermission` seviyesine çekildi ve koç portalında `AutoSchedulePanel` gizlendi. `GET /notification-events/`, `/coach/iletisim/bildirim-sablonlari` ekranı kullandığı için `CommunicationModulePermission` olarak korundu.
3. **Çift taraflı oluşturmada tam rollback (`templates.py`, `meta_template_mgmt.py`):** Hem `POST /templates/` hem `POST /meta-templates/` çift kayıt oluştururken `transaction.atomic()` içine alındı; ikinci taraf hata verirse ilk kayıt da geri alınır (`0` yetim kayıt).
4. **Meta 10 buton kuralı (`meta_template_validation.py`, `MetaSablonlarClient.tsx`):** Toplam maks. **10** buton (`10` Hızlı yanıt, `2` URL, `1` Telefon) kuralı backend ve frontend'de eşitlendi.
5. **Türkçe karakter içeren Meta şablon adları (`MetaSablonlarClient.tsx`):** Yeni şablon oluşturma formunda canlı `suggestMetaTemplateName` önizlemesi ve odak dışına çıkınca (`onBlur`) otomatik dönüşüm eklendi. Mevcut DB slug'ları (`hogeldin_mesaji_ogrenci` vb.) bozulmaması için backend `_normalize_name` korundu.
6. **`odev_plani_veli` canlı DB bağlama düzeltmesi:** Docker geliştirme DB'sindeki `odeme.belge` (`VELI`, `id=2bdc08b0-85d6-4413-afe3-f91b2cc3182f`) eşlemesi yanlış `odev_plani_veli` şablonundan doğru onaylı finans şablonu **`odeme_plan_veli`** (`3K Kampüs Muhasebe`, `DOCUMENT`, `APPROVED`) kaydına taşındı.
7. **`import_app_bulk` & `all_scopes` kapsam kapısı (`meta_template_mgmt.py`):** `MetaTemplateImportAppBulkView.post` içine `assert_can_write_template(request.user, target_scope)` eklendi; `all_scopes=1` admin/manage kısıtı korundu.
8. **Seed endpoint'leri şube izolasyonu & sadeleştirme (`meta_template_mgmt.py`):** 6 benzer `MetaTemplateSeed*View` sınıfı ortak `_run_scoped_seed_view` / `_BaseScopedSeedView` altında birleştirildi (**332 satır** tekrar temizlendi); tüm URL'ler ve yanıt şemaları korundu.

## 2. Kalan Büyük Mimari Notlar (İsteğe Bağlı Gelecek Çalışma)
- Büyük frontend dosyalarının alt bileşenlere bölünmesi (`MetaSablonlarClient.tsx`, `BildirimSablonlariClient.tsx`) — mevcut yapı çalışır, sıfır hata verir; yalnızca bakım ergonomi iyileştirmesidir.
- Şablonlar dışı mevcut baz test: `test_campaign_list_filtered_by_sube` (`apps/communication/tests/test_sube_isolation.py:133`).
