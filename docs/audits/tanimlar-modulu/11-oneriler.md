# 11 — Öneriler ve Onaylanan Maddelerin Durumu (`Tanımlar`)

Kullanıcı onayı sonrası `11-oneriler.md` içindeki maddeler uygulanmış ve doğrulanmıştır:

| # | Madde | Durum | Uygulama / Kanıt |
|---|---|---|---|
| 1 | Global müfredat yazma yetkisi (`TNM-BE-002`) | **Uygulandı (doğrulandı)** | `OlcmeGlobalCurriculumPermission` (`curriculum_views.py`): okuma `olcme.*`, global yazma `olcme.manage`/`sistem.admin`. `kazanimlar/page.tsx` içinde `canManage` UI kapısı ve `Salt okunur` rozeti eklendi. Test: `ogretmen` (`olcme.write`) GET `200`, POST `403`. |
| 2 | Eski `optik_form_views.py` (5 endpoint + 0 satırlık 2 tablo, `TNM-BE-018`) | **5 rota kaldırıldı (doğrulandı)** | `urls.py` üzerinden 5 rota çıkarıldı (`404` testi OK). Ölü `OptikForm*` TS tipleri silindi. `0` satırlık 2 DB tablosu onay/arşiv politikası gereği geri döndürülebilir şekilde bırakıldı (migration üretilmedi). |
| 3 | GET içinde global müfredat temizlik mutasyonu (`TNM-BE-004`) | **Uygulandı (doğrulandı)** | `subject_list` / `subject_detail` GET çağrılarından `uygula_karisan_kazanim_temizligi()` ve `purge_empty_exam_type_stubs()` kaldırıldı (testle doğrulandı). Mevcut `temizle_karisan_kazanimlar` komutuna `--purge-stubs` bayrağı eklendi. |
| 4 | `oturum-ayarlari/ogrenciler/` TC kimlik gizliliği | **Uygulandı (doğrulandı)** | `_mask_tc()` ile `*******XXXX` maskeleme (`190 / 190` maskeli, canlı QA'da `0` açık TC). Sunucu `?q=` araması tam TC üzerinde çalışmaya devam ediyor. |
| 5 | `optik-daire-sablonlar/{id}/sayfa/?no=1` (`TNM-FE-019`, Sentry `FRONTEND-7`) | **Uygulandı (doğrulandı)** | `?preview=1` parametresi ve `encode_preview_jpeg` eklendi (`daire-dizisi/api.ts`). Gerçek ölçüm: **`3.513.489 B` PNG (`1658 ms`) → `403.306 B` JPEG (`352 ms`) — `8.7×` daha küçük, `4.7×` daha hızlı.** OMR ve baskı tam PNG olarak korundu. |
| 6 | Tasarım birleştirme (`TNM-FE-021`) | **Kısmi (renkler tamamlandı)** | 8 dosyada `28` adet `#0262a7` → **`#0061a6`** (3K Kampüs kurumsal mavi) birleştirildi (`ALL_CSS_BALANCED_OK`, canlı QA'da doğrulandı). `kazanimlar` sayfasının `tanimlar.module.css` içine tam yeniden yerleşimi ayrı görsel iş olarak bırakıldı. |
| 7 | Arka plan görev kuyruğu (`refresh_kurum_scores`) | **Hazır (opsiyonel Celery)** | `tasks.py` (`refresh_kurum_scores_task`) eklendi; `CELERY_BROKER_URL` tanımlıysa `transaction.on_commit` ile kuyruğa atar, tanımlı değilse mevcut senkron yola düşer (`CELERY_BROKER_SET=False` olduğundan ek servis kurulmadı). |
| 8 | Küçük iyileştirmeler & ölü kod (`TNM-CLN-001`) | **Kısmi (güvenli olanlar uygulandı)** | `optik-okuma` GET `?limit=`/`?offset=` + `X-Total-Count` eklendi; `oturum-gruplari` hero metrikleri `group` filtresinden bağımsızlaştırıldı (`47·143·14` sabit); `kazanimlar` `.topicNode` `content-visibility: auto; contain-intrinsic-size: 0 42px;`; 7 ölü sembol (`OptikForm*`, `veriKaynaklari`, `izdenHizala`, `izKaydir`, `addAtCenter`) temizlendi. |

## Ayrı Takip Gerektiren (Altyapı / Şema / Çapraz Modül)
- **`shared/permissions.py` (`OlcmeModulePermission` GET) & `shared/sube_access.py` fail-open (`TNM-BE-001`):** Tüm modülleri etkilediğinden ayrı çapraz-modül regresyon paketiyle ele alınmalı.
- **0 satırlık `olcme_degerlendirme_optikform` / `optikformalani` tabloları ve `DenemeSalon`–`ExamRoom` FK:** Yeni DB migration/arşiv kararı olarak planlanmalı.
- **Redis + Celery worker kurulumu:** Üretim sunucusunda `CELERY_BROKER_URL` tanımlandığında `refresh_kurum_scores_task` otomatik devreye girer.
- **`DaireDizisiEditor.tsx` (1.787 satır) modülerleştirme ve `kazanimlar` tam `tanimlar.module.css` dönüşümü:** Ayrı refactor/tasarım çalışması olarak ele alınabilir.
