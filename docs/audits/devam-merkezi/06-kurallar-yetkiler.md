# 06 — İş Kuralları, Yaşam Döngüsü, Yetki Matrisi ve Gizlilik (`devam-merkezi`)

## 1. Kural Kataloğu ve Kaynak Çelişkileri

| Kural | Kaynak / Kod | Mevcut Davranış | Çelişki / Belirsizlik |
| --- | --- | --- | --- |
| Periyot sınıflandırma | `class_period_attendance_service.py:164` | `< lunch_start` (vars. `12:00`) → Sabah, `>= 17:00` → Akşam, arası Öğle | Tutarlı (`test_class_period_attendance`) |
| `NOT_AT_DESK` devam sayımı | `attendance_followup.py:33`, `attendance_analytics.py:160` vs `kutuphane/views.py:387` | Koçluk/Analizde **var sayılıyor**; kütüphane istatistiğinde **var sayılmıyor** | **Kurum kararı gerekli** (MOD 2'de iş kuralı değiştirilmedi) |
| İzin kapsamı (salon → sınıf) | `kutuphane_izin.py:31` | `ignore_library=True`: salon bazlı izin sınıf periyotlarını da izinli yapar | Tutarlı tasarım (belgelenmeli) |
| `ABSENT` + `izinli_mi=True` bildirimi | `period_notification_plan.py:18` vs `class_attendance_notify_service.py:282` | Planlı/otomatik atlıyor; **manuel gönderim atlamıyor** | Tutarsızlık (MOD 2'de incelenip belgelenecek; kural onayı gerekebilir) |
| `today_status` kısmi gün | `attendance_followup.py:1203` vs `day_state:198` | `day_state` `'partial'` döndürür; `today_status` `'PARTIAL'` içermez | Hata (`09-bulgular.md`) |
| `range=all` kapsamı | `AttendanceFollowupAnalyticsView:200` vs diğer uçlar | Analitikte `range=all` aktif döneme düşer; takip/öğrenci uçları `2000-01-01` alır | Hata (`09-bulgular.md`) |
| Başarısız mesaj sonrası tekrar | `notification_service.py:175,340` | `AttendanceNotificationLog` varlığı `FAILED`/`CANCELLED` olsa da yeniden gönderimi engeller (`force_resend` hariç) | Hata (`09-bulgular.md`) |
| Eşik kapsamı | `AttendanceThresholdSetting` (`coaching/models.py`) | Yalnız `kurum_id` bazlı; `sube_yoneticisi` tüm kurum eşiklerini değiştirebilir | Kurum kararı / MOD 3 şema (`sube_id`) |
| `finans.read` → kütüphane altyapı | `kutuphane/coach_scope.py:27` | Salt okunur finans yetkisi salon CRUD ve WA ayar yazma verir | Hata (güvenlik) |
| Öğrenci portal/admin yoklama yönü | `StudentAnalyticsDrawer.tsx:268` | Admin'de `/admin/ogrenciler/<id>` (404) üretir | Hata (`09-bulgular.md` kritik) |

## 2. Rol × İşlem × Kapsam Matrisi (Mevcut Kod Doğrulaması)

| İşlem | Girişsiz | Öğrenci | Koç (kendi) | Koç (diğer öğrenci) | `finans.read` | Şube Yöneticisi | Süper Admin |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `GET coach-context` / `day-roster` | 401 | 403 | 200 | 200 (tüm şube) | 403 | 200 (izinli şube) | 200 |
| `POST student-attendance` | 401 | 403 | 200 | 200 (tüm şube) | 403 | 200 | 200 |
| `POST class-attendance/notify/send` | 401 | 403 | 200 (`PERIOD`; `LESSON` engelli) | 200 (`PERIOD`) | 403 | 200 | 200 |
| `GET/PUT/POST attendance-automation` | 401 | 403 | 403 | 403 | 403 | Yetki koduna bağlı | 200 |
| `GET attendance-followup/analytics` | 401 | 403 | 200 (kendi öğrencileri) | Gizli | 403 | 200 (şube) | 200 |
| `PUT attendance-thresholds` | 401 | 403 | 403 | 403 | 403 | **200 (tüm kurumu değiştirir!)** | 200 |
| **`GET /kutuphane/api/izinler/?ogrenci_id=X`** | 401 | **200 (KUSUR!)** | **200 (başka kurum dahil!)** | **200 (başka kurum dahil!)** | **200** | **200 (başka kurum dahil!)** | 200 |
| **`POST /kutuphane/api/izinler/`** | 401 | 403 | **200 (farklı kurum/şube `ogrenci_id` kontrolsüz!)** | **200** | **200 (`finans.read`!)** | **200** | 200 |
| **`POST /kutuphane/api/salon/`** | 401 | 403 | 403 | 403 | **200 (`finans.read`!)** | Yetkiye bağlı | 200 |

## 3. Gizlilik (KVKK) ve Veri Minimizasyonu

- Bildirim önizleme uçları (`notify-preview`, `kutuphane/.../bildirim-onizleme`) telefon numaralarını maskeler (iyi).
- Kütüphane oturum detay/kayıt serileştirmesinde (`kutuphane/views.py:490`) veli telefon ve adı arama butonu için açık döner.
- `GET /kutuphane/api/izinler/` hiçbir kapsam kontrolü olmadan izin sebeplerini (sağlık vb. özel nitelikli olabilecek açıklamalar!) başka kiracı veya öğrenci oturumuna açabilir — **P0 gizlilik/izolasyon kusuru**.
- Loglarda öğrenci adı/telefonu yazılmıyor; yalnızca `kutuphane/views.py` `traceback.print_exc()` ve istemciye dönen `str(e)` sızıntısı mevcut.
- `localStorage`: yalnızca `3k_active_kurum`, `3k_active_sube`, `3k_active_egitim_yili` ve tema tercihi (`3k_admin_theme`, `coach-portal-theme`); PII saklanmıyor.
