# 01 — Eklenti, MCP ve Araç Kullanım Envanteri

Denetim hedefi: **Koçluk / Öğrenci Detay** (`/coach/ogrenciler/[id]`) — Çalışma Modu: **MOD 2**.

## 1. Kurulu / Erişilebilir Eklentiler, MCP Sunucuları ve Araçlar

| Araç / Eklenti | Durum | Kullanım ve Somut Kanıt |
|---|---|---|
| `sentry_sentry` MCP (`tnralper@gmail.com` / `3k-kampus`) | Kurulu, Etkin, Bağlı, Yetkili, **Başarıyla Çalıştırıldı** | Canlı production issue `3K-KAMPUS-BACKEND-2Z` (`GET /api/student-resources/assignments/student_detail/?student_id=118` — 31 tekrarlı `resource_publisher` sorgusu, 350.34 ms) `get_issue_details` ile doğrulandı; önceki oturumda `3K-KAMPUS-BACKEND-1J/2W/2X/2Y`, `3K-KAMPUS-FRONTEND-K/Q` ve alert kuralları incelendi. |
| `chrome-devtools` MCP (`list_pages`, `take_snapshot`) | Kurulu, Bağlı, Yetkili, **Başarıyla Çalıştırıldı** | Yerel Next.js canlı örneğinde (`http://localhost:3000/`, `pageId=1`) sayfa ağacı ve render durumu doğrulandı. |
| Playwright + `axe-core` (`frontend/node_modules/playwright`, `frontend/node_modules/axe-core`) | Kurulu, Etkin, **Başarıyla Çalıştırıldı** | `e2e/exam-analytics-model.spec.ts` (8/8 geçti), `e2e/exam-analytics.spec.ts` (v3 Drawer geçişi nedeniyle 1/12 geçti, 11 legacy v2 seçici uyuşmazlığı saptandı) ve özel `audit_student360_ui.mjs` / `audit_student360_details.mjs` / `audit_drawers.mjs` betikleriyle `320–2560` CSS px (16 px adımlar + `390×844` + kırılım noktaları), açık/koyu tema, `WCAG 2.2 AA` (`color-contrast`, `nested-interactive`, `button-name`, `label`, hedef boyutu `<24px`) taramaları gerçekleştirildi. |
| TypeScript (`cd frontend && npx tsc --noEmit`) & Next.js Build (`npm run build`) | Kurulu, Etkin, **Başarıyla Çalıştırıldı** | Sıfır tip hatasıyla (`exit 0`) başlangıç statik tip doğrulaması yapıldı. |
| Django Test Runner (`DJANGO_ENV=test venv/bin/python manage.py test`) | Kurulu, Etkin, İzole `test_lms_db`, **Başarıyla Çalıştırıldı** | İlgili modül paketlerinde 160/160 test 9.938s içinde geçti; `makemigrations --check --dry-run` ile şema/migration farkları tarandı; `CaptureQueriesContext` betiği ile endpoint başı SQL sayıları ölçüldü. |
| Docker Stack (`lms-dev-backend-1`, `lms-dev-frontend-1`, `lms-dev-db-1`) | Çalışıyor (`Up 7 hours`), Salt Okunur İncelendi | `docker ps` ve salt okunur `psql` sorgularıyla PostgreSQL tablo ve hacim durumu doğrulandı (hiçbir gerçek öğrenci/veli kaydına yazılmadı). |
| `coderabbit_coderabbit` | Kurulu, **Yetkisiz / Oturum Açılmamış** | `list_plugin_accounts` çıktılarına göre oturum açılmamış — eklenti kurulumu/giriş yapılmadı, kullanılmama gerekçesi olarak kaydedildi. |
| `stitch_StitchMCP` | Kurulu, Bağlı | Onaysız yeniden tasarım yasağı gereği tasarım üretimi/değişikliği için **kullanılmadı**. |
| `mobbin_mobbin` | Kurulu, Bağlı | Yeni özellik / tasarım değişikliği onayı bulunmadığı (`ONAYLANAN GELİŞTİRMELER = Yok`) için **kullanılmadı**. |
| `context7_context7` / `google-developer-knowledge_knowledge` | Kurulu, Bağlı | Kütüphane sürüm sorgusu gerektiren dış API belirsizliği çıkmadığından kaynak okuma doğrudan yerel kod tabanından yapıldı. |
| `gdrive` | Kurulu, Bağlı | Kapsam içi ekranlarda Google Drive dosya akışı yer almadığından kullanılmadı. |

## 2. Görünürlük Sınırları ve Kısıtlar

- Canlı Docker ortamında yönetici/koç şifresi açık metin olarak paylaşılmadığı için gerçek prod verisine dokunulmadan, frontend Playwright/Axe taramaları sentetik sahte oturum ve API yanıtlarıyla (`localhost:3000` gerçek Next.js sunucusu üzerinde); backend yetkilendirme, şube/koç izolasyonu ve SQL sorgu ölçümleri ise izole `test_lms_db` üzerinde gerçek Django ORM + PostgreSQL motoruyla doğrulandı.
- Tüm geçici test/tarama betikleri workspace dışı `<Artifact Directory>/scratch/` dizininde tutuldu; kalıcı regresyon testleri ise Aşama 15'te ilgili test paketlerine eklenecektir.
