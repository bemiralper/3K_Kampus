# 06 — Kurallar, Yaşam Döngüsü, Yetki Matrisi ve Gizlilik

## Rol × İşlem Yetki Matrisi (Mevcut Kod + `shared/sube_access.py`)

> **Kural özeti:** Süper kullanıcı tüm şubelere erişir. `kurum_yoneticisi` (`GLOBAL_SUBE_ROLE_CODES`) bağlı olduğu kurumdaki tüm şubelere erişir. Diğer rollerde aktif `Personel` kaydı (veya `meta_wa_reviewer`/`sistem.admin` istisnası) zorunludur; şube kapsamı `Personel.sube_id` + `PersonelGorevlendirme` üzerinden hesaplanır.

| Rol | Liste / Arama / Export | Detay Okuma | Detay Yazma / Veli / Adres | Notlar (`ogrenci.notes`) | Finans Özeti (`finans.read`) | Fotoğraf Yükle/Sil | Pasife Alma | Doğrudan / Tek Deneme Kayıt |
|---|---|---|---|---|---|---|---|---|
| Anonim | 401/403 | 401/403 | 401/403 | 401/403 | 401/403 | 401/403 | 401/403 | 401/403 |
| `super_admin` | İzinli (seçili şube) | İzinli | İzinli | İzinli | İzinli | İzinli | İzinli | İzinli |
| `kurum_yoneticisi` | İzinli (kurum şubeleri) | İzinli | İzinli | İzinli | İzinli | İzinli | İzinli | İzinli |
| `muhasebe` | `ogrenci.read` ile | İzinli | Role bağlı | Role bağlı | `finans.read` ile | **Fazla izinli (`is_staff`/role)** | İzinli (`test_ogrenci_api_permissions`) | Role bağlı |
| `koc` / `ogretmen` | Şube kapsamlı | Şube kapsamlı | `ogrenci.write` ile | `ogrenci.notes` ile | 403 (`finans.read` yok) | Aynı şube izinli (`test_profil_foto_coach_scope`) | Yetkiye bağlı | Yetkiye bağlı |
| `meta_wa_reviewer` | İzinli (`ogrenci.read`) | İzinli (`200`) | 403 (`write` yok) | 403 | 403 | **Risk (`F-SEC-06`: `is_staff or bool(role_code)`)** | 403 | 403 |
| Başka kurum kullanıcısı | 403 (`list`) | 403 | 403 | 403 | 403 | 403 | 403 | **AÇIK (`F-SEC-01`, `F-SEC-02`, `F-SEC-03`)** |

## Kayıt Yaşam Döngüsü

| Başlangıç | İşlem | Hedef | Yan Etkiler | Reddedilme Koşulu |
|---|---|---|---|---|
| Yeni | `POST /api/ogrenci-kayit/register/` | `asil` / `deneme_kulubu` / `gunu_birlik` (`aktif_mi=True`) | `Kisi` linkleme, `OgrenciKayit`, `OgrenciAdres`, `OgrenciVeli`, paket/ek hizmet, özel ders programı, deneme ücreti | Geçersiz TC/tel/email, 18 yaş altı kendi velisi, yanlış şube/seviye, kimlik çakışması (409) |
| `gunu_birlik` (aktif/pasif) | `register/` (kurum kaydı) | `asil` (`aktif_mi=True`) | `OgrenciKayit` güncellenir, `was_walk_in=True` | Başka kurum/geçersiz alan |
| `asil` (aktif, Şube A) | `register/` (`gunu_birlik`, Şube B) | **HATA (`F-SEC-04`)** | Şu an `sube_id=B` olarak kalıcı taşınma + `Kisi` güncellemesi yapılıyor! | Beklenen: `sube_id` değişmemeli |
| Aktif | `DELETE /ogrenciler/api/<pk>/delete/` | `aktif_mi=False` | Etüt masa/dolap serbest bırakma, özel ders/koç pasife alma | Yetkisiz rol, CSRF eksikliği, yanlış şube |
| Pasif (`deneme_kulubu`/diğer) | `misafir/yeni` → `register/` (`gunu_birlik`) | `gunu_birlik`, `aktif_mi=True` | Eski sözleşme yeniden açılmaz (`deneme-ogrencileri.spec.ts`) | Sınav seviye/oturum uyumsuzluğu |

## Kural Çelişkileri ve Kurum Kararı Gerekenler
1. **`gunu_birlik` yıllık `OgrenciKayit`:** `gunu_birlik.py` docstring'i yıllık `OgrenciKayit` açılmadığını söyler, ancak `DirectRegistrationView` kayıt açar (`lms_db`'de 5/5 `gunu_birlik` öğrencide kayıt mevcut). Kurum politikası netleştirilmeli.
2. **`TcCheckView` / `VeliTcCheckView` şube sınırı:** Kurum geneli (`kurum_id`) arama yapar ve veli/adres/son sözleşme özetini döndürür; şubeler arası görünürlük kasıtlı mı teyit edilmeli.
3. **`ogrenci_akademik_api` ve `ogrenci_api` finans alanları:** `ogrenci_finans_ozet_api` `finans.read` gerektirirken `ogrenci_akademik_api` `sozlesme_id`/`sozlesme_no`/`durum`, `ogrenci_api` ise `ek_hizmetler.fiyat` döndürür.
4. **`Ogrenci.veli_yakinlik` vs `OgrenciVeli.veli_turu` enum farkı:** İki modelin choice anahtarları birebir örtüşmez (`kardes` vs `kiz_kardes`/`erkek_kardes`, `amca`/`dayi` vs `dayi_amca`).
5. **Toplu dışa aktarma (`ogrenci.read`):** Kişisel verilerin (TC, telefon, adres) 5.000 satıra kadar CSV/XLSX/PDF indirilmesi yalnızca `ogrenci.read` ile mümkündür; ayrı export yetkisi kurum kararıdır.

## Gizlilik ve Veri Minimizasyonu Bulguları
- `gunu_birlik.py:classify_rows` başka şubedeki öğrencinin `ogrenci_id`, `ad`, `soyad` bilgisini hata satırında sızdırır (`F-SEC-05` → MOD 2'de düzeltilecek).
- `shared/export/csv_export_service.py` formül enjeksiyonuna (`=`, `+`, `-`, `@`) karşı temizleme yapmaz (`F-SEC-07` → MOD 2'de düzeltilecek).
- `ogrenci_veli_detail_api` hata durumunda ham `str(exc)` döndürür (`F-BE-07` → MOD 2'de düzeltilecek).
- `ogrenci_list_api`, `ogrenci_api` ve raporlarda kimlik bilgileri `X-Kurum-ID`/`X-Sube-ID` başlıklarına dayanır; `get_active_context` ve `shared/context.py` doğrulama eksikliği acilen giderilecektir.
