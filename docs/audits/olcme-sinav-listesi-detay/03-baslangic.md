# 03 — Başlangıç Bulguları, Kanıtlar ve Sabit Puan Tablosu (Değişiklik Öncesi)

> Bu dosya ilk kod değişikliğinden **önce** sabitlenmiştir. Tüm "Önce" puanları aynı kontrol kimlikleri üzerinden Faz 16 sonunda "Sonra" puanlarıyla karşılaştırılacaktır.

## 1. Kategori Puan Tablosu (Sabitlenmiş Başlangıç)

Formül:
- **Kategori Puanı** = `100 × geçen benzersiz kontrol / sonuçlanan uygulanabilir kontrol`
- **Kapsam (%)** = `100 × (geçti + başarısız) / (bekliyor + engellendi + geçti + başarısız)`
- **Genel Puan:** Puanlanabilen tüm kategorilerin eşit ağırlıklı ortalaması.

| Kategori | Uygulanabilir Kontrol | Geçti | Başarısız | Kapsam | Başlangıç Puanı (Önce) | Başlangıç Bulgu ID | Gerekçe |
|---|---|---|---|---|---|---|---|
| Terminoloji | 4 | 3 | 1 | %100 | 75,0 | OLC-17 | "Optik okuyucu dosyası" eski sekme adı (`OmrUploadPanel`) |
| Metinler | 6 | 5 | 1 | %100 | 83,3 | OLC-17 | "Farketmez" yazımı (`types.ts`) |
| Görsel Tasarım | 5 | 5 | 0 | %100 | 100,0 | — | `#0061A6` / `#0262a7` ve Açık/Koyu tema tutarlı |
| Modernlik | 4 | 4 | 0 | %100 | 100,0 | — | Spatial glass kart, 5 aşamalı çalışma alanı |
| Tasarım Sistemi | 5 | 3 | 2 | %100 | 60,0 | OLC-04, OLC-05, OLC-11 | `useOlcmePermissions`/`useKurum` ve `>=24px` target uyumsuzluğu |
| UX | 6 | 5 | 1 | %100 | 83,3 | OLC-19 | Kilitli sınavda `SetupStage` form alanlarının aktif görünmesi |
| Navigasyon | 5 | 4 | 1 | %100 | 80,0 | OLC-05 | Kurum/şube değişince liste ve detay yenilenmiyor |
| Butonlar ve İkonlar | 5 | 4 | 1 | %100 | 80,0 | OLC-04 | `olcme.read` için yazma/silme/kilitleme butonları aktif |
| Filtreleme ve Arama | 6 | 5 | 1 | %100 | 83,3 | OLC-08 | Çok sözcüklü sınav araması (`'Deneme Iğdır'`) başarısız (`0` sonuç) |
| Formlar | 6 | 4 | 2 | %100 | 66,7 | OLC-09, OLC-12 | Oturum `end_time <= start_time` sunucuda kabul; eksik `htmlFor` |
| Tablolar ve Listeler | 6 | 4 | 2 | %100 | 66,7 | OLC-10 | 21 sıralanabilir `<th>` ve `Ders Karnesi` `<tr>` `<button>` içermiyor |
| Pencereler (Modallar) | 5 | 5 | 0 | %100 | 100,0 | — | Escape ve dış tıklama kapatma çalışıyor |
| Responsive | 6 | 6 | 0 | %100 | 100,0 | — | 320–2560px ve 16px taramalarda `docOverflow = 0` |
| Mobil (320–480px, 390×844) | 5 | 4 | 1 | %100 | 80,0 | OLC-11 | Bazı küçük dokunma hedefleri `<24px` (`backLink`, `WsSwitch`) |
| Tablet (600–1024px) | 4 | 4 | 0 | %100 | 100,0 | — | `docOverflow = 0` |
| Erişilebilirlik (WCAG 2.2 AA) | 7 | 4 | 3 | %100 | 57,1 | OLC-10, OLC-11, OLC-12 | `<th>`/`<tr>` klavye, `<24px` hedefler, unlinked `<label>` |
| İşlevsellik | 8 | 7 | 1 | %100 | 87,5 | OLC-06 | `rematch_all` & `rematch` `raw_tc_kimlik` alanını yoksayıyor |
| Modül İş Kuralları | 7 | 5 | 2 | %100 | 71,4 | OLC-02, OLC-09 | `is_locked` durum/bölüm/cevap anahtarı/silmede uygulanmıyor |
| Frontend | 7 | 3 | 4 | %100 | 42,9 | OLC-04, OLC-05, OLC-13 | `setPage` inside `setSearch` uyarısı, null-guard eksikleri, RBAC/Kurum sync |
| Backend | 8 | 5 | 3 | %100 | 62,5 | OLC-02, OLC-03, OLC-06 | `copy` `@transaction.atomic` yok & boşluklu ad; kilit & rematch açıkları |
| API | 7 | 6 | 1 | %100 | 85,7 | OLC-09 | `copy` & `add_session` kontratı UI validasyonu ile uyumsuz |
| Veritabanı Mimarisi | 5 | 4 | 1 | %100 | 80,0 | OLC-14 | `0057` OptifForm/OptikFormAlani Meta drift (`makemigrations --check` exit 1) |
| Veri Bütünlüğü | 6 | 5 | 1 | %100 | 83,3 | OLC-03 | `copy` yarıda kesilirse yarım `Exam` kaydı DB'de kalıyor (`leaked: true`) |
| Güncellik | 4 | 3 | 1 | %100 | 75,0 | OLC-05 | Navbar kurum/şube değişince aktif liste/detay stale kalıyor |
| Yetkilendirme | 6 | 4 | 2 | %100 | 66,7 | OLC-01, OLC-04 | Tenant 2 `kurum=None` `MappingTemplate` silebiliyor; UI RBAC gizlemiyor |
| Gizlilik | 5 | 4 | 1 | %100 | 80,0 | OLC-07 | `rosterExport.ts` `csvEscape` CSV formül enjeksiyonunu temizlemiyor |
| Performans | 5 | 4 | 1 | %100 | 80,0 | OLC-16 | `exam_hatirlatma_send` içinde N+1 sorgu; soğuk analizde yan etki yazımı |
| Ölçeklenebilirlik | 4 | 4 | 0 | %100 | 100,0 | — | Liste (11 SQL) & Katılımcı (15 SQL) 1→101 kayıtta O(1) sorgu |
| Kod Temizliği | 4 | 3 | 1 | %100 | 75,0 | OLC-18 | Geniş `except Exception: pass` blokları |
| Mimari | 4 | 4 | 0 | %100 | 100,0 | — | Temiz modüler ayrım (`shell`, `stages`, `services`, `views`) |
| Sürdürülebilirlik | 4 | 4 | 0 | %100 | 100,0 | — | TypeScript strict 0 hata |
| Entegrasyon | 4 | 4 | 0 | %100 | 100,0 | — | AYT-TYT, Takvim, Sınıf, Öğrenci, İletişim modülleri uyumlu |
| Bildirimler | 4 | 4 | 0 | %100 | 100,0 | — | Yayın/Karne/Yoklama bildirim akışları toast/durum ile uyumlu |
| WhatsApp | 3 | 3 | 0 | %100 | 100,0 | — | `Communication` test adaptörüne izole, durum rozetleri doğru |
| Otomasyon | 3 | 3 | 0 | %100 | 100,0 | — | Zamanlanmış yayın `ExamScheduledDispatch` (`select_for_update(skip_locked=True)`) |
| Hata Yönetimi | 5 | 4 | 1 | %100 | 80,0 | OLC-13, OLC-18 | `WsAvatar`/`Subjects`/`StrongAreas` null guard & sessiz `pass` blokları |
| Raporlama | 5 | 4 | 1 | %100 | 80,0 | OLC-07 | Liste/Sıralama CSV güvenli, ancak `rosterExport.ts` formül koruması eksik |
| Test Kapsamı | 5 | 3 | 2 | %100 | 60,0 | OLC-15 | 27/27 backend geçiyor ama `dual-dat.spec.ts` (2/2) güncel UI sekme adına uymuyor; kilit/rematch/kopyala testleri eksik |
| **Kullanıma Hazırlık (Başlangıç)** | **4** | **2** | **2** | **%100** | **50,0** | **OLC-01..07** | **Açık 7 P1 bulgu varken canlıya hazır değil** |

- **Başlangıç Genel Ortalama Puanı (39 kategori):** `3201.9 / 39` = **82,1 / 100**
- **Açık Bulgu Dağılımı:** `0` P0 · `7` P1 · `9` P2 · `3` P3 (Toplam 19 doğrulanmış bulgu).
- **Canlıya Hazırlık Kararı (Başlangıç):** **Hazır Değil** (7 açık P1).
