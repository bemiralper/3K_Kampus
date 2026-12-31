# 01 — Araçlar, Eklentiler ve MCP Envanteri

Bu oturumda görünür olan eklenti, MCP sunucusu, beceri (skill) ve yerel CLI araçlarının gerçek durumu aşağıda ayrı ayrı kaydedilmiştir.

| Araç / Eklenti | Kurulu | Etkin | Bağlı | Yetkili | Bu Oturumda Çalıştırıldı | Hedef, Sonuç, Kanıt ve Kısıt |
| --- | :---: | :---: | :---: | :---: | :---: | --- |
| `run_command` (zsh, host + sandbox) | Evet | Evet | Evet | Evet | Evet | Git, grep, dosya envanteri, Docker exec, `tsc`, Playwright E2E çalıştırıldı. Kısıt: `/var/run/docker.sock` ve ağ için `BypassSandbox: true` gerekti. |
| Docker (`lms-dev-backend-1`, `lms-dev-frontend-1`, `lms-dev-db-1`) | Evet | Evet | Evet | Evet | Evet | `docker ps`, Django ORM salt okunur şema/sayım, `audit_payroll_integrity`, `makemigrations --check`, `EXPLAIN ANALYZE`, izole test DB koşusu (`test_lms_personel_sozlesme_audit`). |
| `chrome-devtools` MCP | Evet | Evet | Evet | Evet | Evet | `list_pages`, `navigate_page` (`http://localhost:3000/admin/personel/sozlesmeler`), `take_snapshot`, `list_console_messages`, `list_network_requests`. Oturum açılmadığı için `/` sayfasına güvenli yönlendirme ve 0 console error doğrulandı. |
| Playwright CLI (`frontend/node_modules`) | Evet | Evet | Evet | Evet | Evet | 3 mevcut E2E spec (`sozlesmeler-liste`, `sozlesme-detay`, `personel-odeme-gecmisi`: 7 pass, 3 fail) + özel `audit_ui.mjs` (9 rota × 27 kırılım × açık/koyu tema + Avans çekmecesi + WebKit 390/1440 ekran görüntüleri). Kısıt: WebKit motoru gerçek Safari değildir. |
| `context7_context7` MCP | Evet | Evet | Evet | Evet | Evet | `resolve-library-id` (`django`) + `query-docs` (Django `prefetch_related` cache temizleme kuralları). `F-02` kök nedenini resmi Django belgeleriyle bağımsız doğruladı. |
| `sentry_sentry` MCP | Evet | Evet | Evet | Evet | Evet | `whoami`, `find_organizations` (`3k-kampus`), `search_issues` (`sozlesme`, `hakedis`, `bordro`). `personel/api/sozlesmeler` için çözümlenmemiş hata yok; `sozlesme` eşleşmeleri `odeme-takip` modülüne ait (kapsam dışı). |
| `stitch_StitchMCP` MCP | Evet | Evet | Evet | Evet | Evet | Salt okunur `project_list` çalıştırıldı (8 proje; hiçbiri Personel Sözleşmeleri değil). Onaysız yeniden tasarım yasak olduğu için yazma/düzenleme yapılmadı. |
| `google-developer-knowledge_knowledge` MCP | Evet | Evet | Evet | Evet | Evet | `search_documents` (`WCAG 2.2 AA target size contrast accessible dialog focus management`). Django/Next.js özel belgeleri `context7` ile karşılandı. |
| `playwright` MCP (lazy) | Evet | Evet | Görünür | - | Hayır | Gerekçe: Aynı işlevi sunan yerel Playwright CLI (`chromium-1228`, `webkit-2311`) tüm mock route ve ekran görüntüsü otomasyonunu doğrudan dosya çıktısıyla daha hızlı ve güvenilir biçimde yürüttü. |
| `coderabbit_coderabbit` MCP | Evet | Evet | Hayır | Hayır | Hayır | Gerekçe: `list_plugin_accounts` çıktısı oturum açılmadığını bildirdi. Talimat gereği yeni bağlantı açılmadı/izin istenmedi. |
| `mobbin_mobbin` MCP | Evet | Evet | Görünür | - | Hayır | Gerekçe: MOD 2 kapsamında yeni ekran tasarımı veya referans arayışına ihtiyaç yok; kapsam dışı. |
| `gdrive` eklentisi | Evet | Evet | Evet (`oauth2`) | Evet | Hayır | Gerekçe: Denetim yerel Docker ve yerel rapor diziniyle sınırlıdır; dış servise dosya yüklenmedi. |
| `modern-web-guidance` skill/CLI | Evet | Evet | Hayır (ağ önbelleği yok) | - | Denendi | `npx --offline -y modern-web-guidance@latest --version` `ENOTCACHED` verdi; dış ağdan paket indirme yapılmadı. |
| `a11y-debugging` / `chrome-devtools` skill | Evet | Evet | Evet | Evet | Evet | `SKILL.md` yönergeleri okunup erişilebilirlik ve DevTools doğrulamasına uygulandı. |
| `sonar` CLI | Hayır | - | - | - | Hayır | Görünür eklenti/MCP listesinde kurulu değil. |

## Görünürlük Sınırı ve Gizlilik Notu

- Dış servislere (Sentry, Context7, Stitch, Google Developer Knowledge) hiçbir özel kod, kişisel veri, TC kimlik, IBAN, erişim anahtarı veya ekran görüntüsü yüklenmedi.
- Canlı geliştirme veritabanındaki `audit_payroll_integrity` çıktısında personel adları maskelendi.
