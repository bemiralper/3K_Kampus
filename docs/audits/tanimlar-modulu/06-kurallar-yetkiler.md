# 06 — İş Kuralları, Yetki Matrisi ve Veri Gizliliği (`Tanımlar`)

## 1. Güncel Rol × İşlem Matrisi (Round-5 Sonrası — `OlcmeManagePermission`, Allowlist `sube_access.py`, `DaireDizisiEditor readOnly`)
| Rol | `seed.py` İzni | Backend GET | Backend Yazma | UI Yazma Kontrolü | Durum |
|---|---|---|---|---|---|
| `yonetici`, `sube_yoneticisi`, `egitim_yoneticisi`, `muhasebe` | `olcme.manage` | Açık | Açık | Açık | Doğrulandı |
| `ogretmen`, `koc` | `olcme.read`, `olcme.write` | Açık | Global müfredat + `puan-ayarlari` + `optik-daire` + `optik-yazici-profilleri`: **403**; `onizleme`/`test-baski`/`exam_optik_daire_yazdir` + `salonlar`/`oturum-gruplari`/`optik-okuma`: **açık** | `kazanimlar`, `ayarlar`, `daire-dizisi` (`canManageGlobal` + `readOnly`): `Salt okunur`; diğer 3: açık | Doğrulandı (`test_tanimlar_audit.py`) |
| `okuyucu`, `meta_wa_reviewer` | `olcme.read` | Açık (`meta_wa_reviewer` kendi `UserRole.kurum`'u ile) | **403** | **6 sayfada `Salt okunur`, `DaireDizisiEditor readOnly`, 3 dosya seçici devre dışı** (`PDF önizleme`/`Test baskısı` açık) | Doğrulandı |
| `sekreter`, `ik`, `bilgi_islem`, `destek_personeli`, `temizlik_personeli`, `ogrenci` | **Yok** | **403 (`olcme.read` zorunlu)** | **403** | Menüde gizli, URL/API kapalı | Doğrulandı |
| `Personel` yok, allowlist dışı (`orphan`, `ogrenci`, `veli`, `ogretmen`, `sekreter`, `okuyucu`) | — | **`Sube.objects.none()` (katı allowlist)** | — | — | Doğrulandı |
| `Personel` yok, allowlist (`kurum_yoneticisi`, `meta_wa_reviewer`) | — | Yalnız kendi `linked` kurumu; çapraz kurum `none()` | — | — | Doğrulandı |
| `Personel` yok, `sistem.admin` | `sistem.admin` | İstenen kurumun aktif şubeleri | Açık | Açık | Doğrulandı |

## 2. Veri Gizliliği Bulguları
- **`oturum-ayarlari/ogrenciler/`**: Öğrenci `tc_kimlik_no` maskelenmeden düz metin döndürülüyor (`oturum_ayar_views.py:173-184`). UI'da tam TC gösterimi gerekmiyorsa maskeleme önerisi `11-oneriler.md`'ye alındı.
- **`curriculum/subjects/` & `subjects/<id>/`**: `linked_sections` diğer kurum ve şubelerin sınav adlarını döndürüyor (`serializers/curriculum.py:120-137, 189-205`).
- **`optik-okuma/sayfalar/<id>/` & `/gorsel/`**: Öğrencinin taranmış optik formu, adı ve TC'si `olcme.read` kontrolü olmadan servis ediliyor.
- **`optik_okuma_isle`**: `str(exc)` içindeki teknik dosya yolu/SQL hata bilgisi DB'ye ve API yanıtına yazılıyor.
- **Günlükler / Tarayıcı depolaması:** Tanımlar sayfalarında `localStorage` hassas veri tutmuyor; `console.log` yok.

## 3. Yaşam Döngüsü ve Kural Çelişkileri
- `OptikOkumaOturumu`: `PENDING` → `PROCESSING` → `REVIEW` *(tüm sayfalar hata verse de `ERROR` olmuyor — hata: `TNM-BE-015`)*.
- `OlcmePuanAyar` / `OlcmeKatsayiSeti`: `2026` yılı `is_published=False` ile seed ediliyor; ancak `PUT` `_base` anahtarını korumuyor (`TNM-BE-003`).
- `DenemeSalon`: `ExamRoom` ile FK yok; silme/ad değiştirme mevcut sınav odalarını etkilemiyor ama `usage_count` ad eşleşmesini koparıyor.
- `OptikDaireSablon`: `OmrTaramaOturumu` / `OptikOkumaOturumu` varsa silme 409 döner (`PROTECT`).
