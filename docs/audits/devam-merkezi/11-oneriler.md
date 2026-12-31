# 11 — Ürün, Mimari ve Teknik Borç Önerileri (Onaysız Uygulanmadı) (`devam-merkezi`)

> Tüm maddeler `MOD 3` onayı veya kurum kararı beklemektedir. Hiçbiri MOD 2 kapsamında uygulanmamıştır.

## 1. Kurum Kararı Gerektiren İş Kuralları (`F-14`)

1. **`NOT_AT_DESK` (Masada Değil) devam oranı etkisi:** Koçluk/Devam Analizinde (`attendance_followup.py:33`, `attendance_analytics.py:160`) **var** sayılıyor, kütüphane istatistiğinde (`kutuphane/views.py:387`) **hariç** tutuluyor. Tek kural kararlaştırılmalı.
2. **Manuel sınıf bildirimi & `izinli_mi=True` + `ABSENT`:** Planlı/otomatik gönderim atlıyor, manuel gönderim atlamıyor. Manuelde de uyarılı atlama mı yoksa izinli zorla gönderim mi istendiği netleştirilmeli.
3. **`AttendanceThresholdSetting` kapsamı:** `sube_yoneticisi` şu an tüm kurum eşiklerini değiştirebiliyor. Şube bazlı eşik gerekiyorsa `sube` FK migration'ı eklenmeli.

## 2. Kısa Vade (1–2 Sprint)

- **Ortak UI bileşen uyumu (`F-19`):** `AttendanceCenter`, `AttendanceAnalyticsPage`, `YoklamaStudentDrawer`, `AttendanceNotifySheet`, `DevamIzinModal` ve `otomasyon/page.tsx` içindeki ham `<input type="date">`, `<select>` ve `window.confirm` kullanımlarının `AppDatePicker`, `AuraSelect` ve `useUnsavedChangesGuard` + `UnsavedChangesModal` ile değiştirilmesi (Türkçe `GG.AA.YYYY` + 24 saatlik saat seçici).
- **Terminoloji ve marka rengi birliği (`F-26`, `F-32`):** Başlık/buton/durum etiketlerini tek standarda bağla (`Devam Takibi` / `Günlük Yoklama` / `Devam Analizi`; `Var`/`Geldi`; `Kritik`/`Alarm`) ve 4 farklı ana rengi (`#0262a7`, `#075b87`, `#5446dc`, `#111827`) marka rengi `#0061A6` etrafında birleştir.
- **Zamanlayıcı / Cron netleştirmesi:** `send_period_attendance_plans` için Docker/production crontab veya Celery Beat kaydını ve tek-örnek çalışma kilidini ekle.
- **Koç portal çift `<h1>`:** `coach/layout` kabuğundaki başlık ile sayfa `<h1>` etiketinin hiyerarşisini düzenle.
- **Eski `GET /api/coaching/attendance-followup/analysis/` ve `coach_followup_payload`:** Dış tüketici yoksa kaldır (şimdilik dokunulmadı).

## 3. Orta Vade (3–6 Hafta)

- **PDF render işlemini DB transaction dışına taşıma:** `send_attendance_calendar_notify` ve `send_parent_reports` içinde Chromium PDF üretimini DB kilidi / `transaction.atomic()` dışında yap; `AttendanceCalendarNotifySendView` içine `pg_advisory_xact_lock` ekle; `period_notification_plan.run_due_plan` içinde başarısız gönderimler için sınırlı retry/dead-letter stratejisi tasarla.
- **Salt okunur GET uçlarını temizleme:** `GET student-attendance` ve `notify/preview` içindeki gizli `OgrenciVeli` oluşturma yan etkisini yalnızca yazma/senkron akışına al; `GET /kutuphane/api/salon/<id>/yoklama/<pk>/` yan etkilerini ayır.
- **Veritabanı hijyeni (`05-veritabani.md`):** Tekrarlı 5 indeks grubunu temizle; `CHECK` kısıtları (`status`, `late_time`/`exit_time`, `bitis >= baslangic`, `absence_alarm >= absence_attention`) ve `kutuphane_*` ham ID alanlarına FK planla.
- **Öğrenci çekmecesi birleştirme:** `YoklamaStudentDrawer.tsx` (590 satır) ve `StudentAnalyticsDrawer.tsx` (524 satır) bileşenlerini ortak takvim/PDF/izin/WhatsApp alt bileşenlerinde birleştir.

## 4. Uzun Vade

- **`Yoklama.module.css` (1935 satır) ve büyük bileşenlerin parçalanması:** Ortak tema token dosyasına (`attendance-tokens.css`) geçir, kalan 31 kullanılmayan CSS sınıfını ve `devamUtils.ts` ölü exportlarını doğrulanmış kapsamla temizle.
- **Ölçeklenebilirlik:** `range=all` için sayfalama veya maksimum tarih aralığı sınırı ve gerçek `10k–100k` yük + Redis/Celery worker doğrulaması.
- **`api_attendance_sheet_export`:** İstemciden gelen `{columns, rows}` yerine sunucu tarafında DB'den üretilen export'a geç.
