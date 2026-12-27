# GÖREVLER SAYFASI – KAPSAMLI TEKNİK VE GÖRSEL DENETİM RAPORU

**Tarih:** 21 Aralık 2026  
**Denetlenen Sayfa:** `http://localhost:3000/coach/gorevler` ve detay sayfası `/coach/gorevler/[id]` (ilgili olduğu ölçüde `adminView` ve ortak bileşenler)  
**Modüller:** `frontend/components/gorev/*`, `frontend/lib/gorev-api.ts`, `backend/apps/gorev/*`  
**Denetim Türü:** Salt-okunur (hiçbir kaynak kod değiştirilmedi veya silinmedi) + canlı tarayıcı incelemesi (Açık ve Koyu mod)

---

## 1. GENEL SAYFA ANALİZİ

- **Amacına hizmet ediyor mu?** Kısmen. Koçun kendisine atanan görevleri, gecikenleri, yoklama takibini ve takvimi görmesi için temel iskelet kurulmuş. Ancak koç ekranında **arama, durum/öncelik filtresi ve yeni görev oluşturma** olmadığı için günlük operasyonda yetersiz kalıyor.
- **Kullanım mantığı doğru kurgulanmış mı?** Hayır — en ciddi mantık hatası canlı veride de doğrulandı: **`Bilgilendirme` (`BİLGİLENDİRME`)** kayıtları "Tamamlanması beklenmez" denmesine rağmen **`Geciken`** ve **`Bekleyen`** sayaçlarına giriyor (`service.py:280–284, 458–463`). Koçun ekranında kapatma butonu olmadığı için `1 Geciken` sayacı kalıcı olarak takılı kalıyor.
- **Gereksiz karmaşıklık var mı?** Evet. `GorevListClient.tsx` tek bileşende hem `adminView` hem koç görünümünü taşıyor (527 satır). Aynı `bugun` filtresi hem backend'de hem frontend'de (farklı saat dilimiyle) iki kez uygulanıyor.
- **Eksik / yanlış konumlandırılmış özellikler:**
  - Koç görünümünde arama ve filtre yok.
  - KPI kartları (`Bugün`, `Geciken`, `Bekleyen`) tıklanabilir değil; sekme değiştirmiyor.
  - `Bugün` dışındaki sekmeler (`Geciken`, `Tümü`) URL query param'ını güncellemiyor; sayfa yenilenince kullanıcı zorla `Bugün` sekmesine dönüyor.
  - `Yoklama` sekmesi Görevler sayfasının içinde tamamen farklı bir tablo/uygulama gibi gömülü; navigasyon sınırları bulanık.
- **Otomatikleştirilebilecek / pratikleştirilebilecek işlemler:**
  - `Bilgilendirme` kayıtlarının ilk açılmada (`ilk_acilma_at`) otomatik "Görüldü / Kapatıldı" sayılıp `Geciken` ve `Bekleyen`'den düşürülmesi.
  - Listede boş `updateAtama(id, {})` çağrısı yerine detay sayfasının `GET /gorevler/{id}/` sırasında sunucu tarafında tek seferlik okundu işaretlenmesi.
  - Tamamlanan görevler için `Yeniden aç` seçeneği.
- **Profesyonel görev yönetimi seviyesinde mi?** Hayır. Koyu mod desteğinin hiç olmaması (`gorev.css` içinde `data-coach-theme` sayısı `0`), 4 backend endpoint'inde `@require_gorev_api` eksikliği, UTC/TRT tarih hatası ve canlıda görülen `Bilgilendirme` mantık hatası nedeniyle henüz üretim olgunluğunda değil.

---

## 2. ARAYÜZ VE TASARIM

### Canlı Tarayıcı Gözlemleri (`http://localhost:3000/coach/gorevler`, 1280×800)

- **Koyu mod tamamen bozuk (`gorev.css`: `0` adet `data-coach-theme` kuralı):**
  - 3 KPI kartı (`0 Bugün`, `1 Geciken`, `1 Bekleyen`), aktif olmayan sekmeler (`Geciken`, `Yoklama`, `Tümü`), `Takvim` butonu, boş durum kartı, görev kartları, `Yoklama takibi` paneli, detay sayfasındaki `<article>` kartı ve `PDF indir` butonu **bembeyaz** kalıyor.
  - Koyu modda pasif sekme butonlarının metni **beyaz üstüne beyaz/çok açık gri**; fareyle üzerine gelinmeden okunmuyor.
  - Koyu modda `Görev bulunamadı.` metni beyaz kutuda çok soluk.
  - Detay sayfasında (`Geri bildirim yazın…`) textarea içi koyu gri arka planda düşük kontrastlı placeholder kullanıyor.
- **Açık mod (`#0061A6` kurumsal kimlik açısından):**
  - Genel boşluklar temiz ama düz ve **demode**: emoji KPI ikonları (`📅`, `⏰`, `📋`), boş durum posta kutusu emojisi (`📭`), kartlarda ham `tip?.ikon` emojileri (`ℹ️`, `📋`).
  - Üst breadcrumb `1280×800` genişliğinde **`Koçluk > Görev...`** olarak kesiliyor (hem açık hem koyu mod).
  - Detay sayfasında (`SEMİNER BİLGİLENDİRİLMESİ`) selamlama satırı (`Değerli öğretmenlerim,`) gövde paragraflarından kopuk biçimde sağa kayık (~%65) görünüyor (zengin metin HTML hizalama çıktısı).
- **Modern görev yönetim uygulamalarından uyarlanabilir somut yaklaşımlar (Linear / Notion / Todoist):**
  - Emoji yerine `lucide-react` ikonları ve tek renkli `#0061A6` (açık) / `#38bdf8` (koyu) vurgu sistemi.
  - Tıklanabilir KPI şeridi (aktif sekme ile senkron).
  - Liste içinde hızlı tamamlama checkbox'ı ve sağa hizalı tek satır tarih/öncelik/durum hiyerarşisi.
  - `Tamamlanan` kayıtları varsayılan olarak ayrı bir bölümde katlanabilir tutma.

---

## 3. BUTONLAR VE ETKİLEŞİMLER

| Buton | Mevcut Durum | Sorun | Öneri | Öncelik |
|---|---|---|---|---|
| `Bugün` sekmesi | Çalışıyor | URL `?tab=` güncellenmiyor; KPI sayısıyla liste sayısı uyumsuz olabilir | `?tab=bugun` yaz; backend/frontend sayımını eşitle | P1 |
| `Geciken` sekmesi | Çalışıyor | URL güncellenmiyor; yenileyince `Bugün`'e dönüyor. `Bilgilendirme` kayıtlarını da geciken gösteriyor | `?tab=geciken` ekle; `Bilgilendirme` hariç tut | P0 |
| `Yoklama` sekmesi | Çalışıyor | Yükleme sırasında sadece `Yükleniyor…` düz metin; 40 satır tek ekranda aranmıyor | Hafif arama + skeleton ekle | P2 |
| `Tümü` sekmesi | Çalışıyor | URL güncellenmiyor; arama/filtre/sayfalama yok (`[:200]` sessiz kesme) | `?tab=tumu`, arama, durum filtresi ve sayfalama ekle | P1 |
| `Takvim` linki | `/coach/takvim`'e gider | Koyu modda beyaz kutu | `lucide-react` `Calendar` ikonu + koyu mod stili | P2 |
| KPI kartları (`Bugün`/`Geciken`/`Bekleyen`) | Tıklanamıyor | Kullanıcı doğal olarak filtrelemesini bekliyor | Tıklanınca ilgili sekmeyi açan `<button>` yap | P2 |
| Görev kartı (`openTask`) | Detaya gider | Her tıklamada `!atama.ilk_acilma_at` ise beklenmeden boş `updateAtama(id, {})` atıyor (`GorevListClient.tsx:266`) | Detay `GET` sırasında sunucuda okundu işaretle | P1 |
| `← Görevler` (Detay) | Listeye döner | Yok (temiz) | Koyu mod rengini düzelt | P3 |
| `PDF indir` (Detay) | Backend `/pdf/` çağırır | Koyu modda beyaz buton; hata olursa düz `<p>` | `Download` ikonu + koyu mod + toast/alert | P2 |
| `Hatırlatmayı kaydet` | `updateAtama` çağırır | Başarısız olursa sadece küçük `<small>`; `disabled` durumu net değil | Görsel geri bildirim iyileştir; metni netleştir | P2 |
| `Kaldır` (Hatırlatma) | `kisisel_hatirlatma_at: null` | Onay yok, yanlışlıkla silinebilir | Anında geri alma veya net toast | P3 |
| `Mesajı gönder` | `updateAtama({ notlar })` | Hata durumunda taslak mesaj korunuyor ama belirgin uyarı yok | Hata kutusu stili + başarı toast'ı | P2 |
| Görev aksiyon butonları (`complete`/`not_complete`) | `handleAction` | **`updateAtama` sonucunu kontrol etmiyor**, hata olsa bile listeye yönlendiriyor (`GorevRecordPage.tsx:113–120`) | `if (!res.success)` kontrolü ve hata mesajı ekle | P0 |
| `Sil` (Admin detay) | `deleteGorev` çağırır | Hata olursa hiçbir mesaj göstermiyor (`GorevRecordPage.tsx:106`) | `res.error` bilgisini kullanıcıya göster | P1 |
| `Seçilenleri sil` (Admin liste) | `deleteGorevler` | `confirm()`/`alert()` tarayıcı diyaloğu kullanıyor; tek transaction yok | Temalı onay modalı + backend `transaction.atomic` | P2 |
| `Filtreleri temizle` (Admin) | Çalışıyor | Koç görünümünde filtre yok | Koç için de arama + durum/öncelik filtresi ekle | P1 |

---

## 4. BÜTÜN YAZILAR VE METİNLER

| Mevcut Metin | Sorun | Önerilen Metin | Kaldırılmalı mı? |
|---|---|---|---|
| `Koçluk > Görev...` | 1280px'de kesiliyor | `Koçluk > Görevler` (breadcrumb padding/width ayarla) | Hayır |
| `Devam ediyor` (2 kez) | `BASLADI` ve `DEVAM_EDIYOR` aynı etiketi taşıyor (`GorevListClient.tsx:86–87`) | `Başladı` / `Devam ediyor` olarak ayır veya tek duruma birleştir | Hayır |
| `Yapıldı` / `Yapılmadı` vs `Tamamlandı` / `Tamamlanamadı` | Liste filtresinde `Yapıldı`, durum rozetinde `Tamamlandı` — terminoloji tutarsız | Her yerde **`Tamamlandı` / `Tamamlanamadı`** kullan | Hayır |
| `Bu saatte görevler ikonuna düşer.` | "görevler ikonuna düşer" teknik ve belirsiz (`GorevSelfReminder.tsx:55`) | `Seçilen tarih ve saatte görev bildirimi gönderilir.` | Hayır |
| `Görev bulunamadı.` | Hata olduğunda da aynı mesaj çıkıyor (yanıltıcı) | API hatasında: `Görevler yüklenemedi. Tekrar deneyin.` | Hayır |
| `0 Bugün` / `1 Geciken` / `1 Bekleyen` (emojili) | Emoji kalabalığı | Emojileri kaldırıp `lucide-react` ikonları kullan | Sadece emojiler |
| `Bilgilendirme · 18 Eki 21:00` (`Geciken` altında) | Okunmuş bilgilendirmede gecikme ifadesi çelişkili | `Bilgilendirme` kayıtlarını gecikme dışında tut | Gecikme rozeti |

---

## 5. GÖREV YÖNETİMİ VE İŞLEVSELLİK (3K Kampüs İhtiyaçlarına Göre)

| Özellik | Mevcut Durum | Değerlendirme |
|---|---|---|
| Görev oluşturma / düzenleme / silme | Admin'de var; koçta oluşturma butonu gizli (`showCreateLink=false`) | Koça isteğe bağlı "Kendime not/görev" yeterli |
| Görev detayları & PDF indirme | Var (`GorevRecordPage.tsx`) | Çalışıyor; `PDF indir` koyu mod ve hata UX iyileştirilmeli |
| Çoklu kişiye atama (`ROL`, `TUM_PERSONEL`, `KULLANICI`) | Var (`resolve_assignee_user_ids`) | İyi kurgulanmış |
| Görev durumları & geçişleri | **Hatalı** — state transition guard yok; `tamamlanma_at` sıfırlanmıyor | Geçiş kuralları eklenmeli |
| Geciken görevler | **Hatalı** — `Bilgilendirme` dahil + UTC tarih karşılaştırması | P0 düzeltme |
| Bugünün görevleri | **Hatalı** — KPI ile liste sayımı farklı kriter kullanıyor | P1 düzeltme |
| Tekrarlayan görevler | Var (`GorevTekrarSablonu` + cron) | `select_for_update` ve unique constraint gerekli |
| Kişisel hatırlatma (`GorevSelfReminder`) | Var | Kullanışlı; metni ve hata bildirimi iyileştirilmeli |
| Dosya ekleri (`GorevDosya`) | Var (`file_views.py`) | Mevcut |
| Yoklama takibi sekmesi | Var (`YoklamaFollowupPanel`) | Görevlerden ayrı tutulması veya arama eklenmesi daha temiz |
| Kanban / Alt görev / Kontrol listesi | Yok | **Önerilmiyor** — eğitim kurumu koç işleyişinde gereksiz kalabalık yaratır |

---

## 6. ARAMA, FİLTRELEME VE LİSTELEME

- **Koç görünümünde arama/filtre tamamen yok** (`adminView` bloğu içinde gizli).
- **Türkçe karakter arama:** PostgreSQL `icontains` genelde çalışır ancak `İ/i`, `I/ı` eşleşmeleri için DB collation/test doğrulaması gerekir (bu denetimde canlı veri üzerinde Türkçe büyük-küçük harf testi çalıştırılmadı).
- **Filtrelerin korunması:** Yalnızca `tab=yoklama` URL'e yazılıyor; `Bugün`, `Geciken`, `Tümü` ve admin filtreleri yenilemede kayboluyor.
- **Sayfalama yok:** Backend `[:200]` ile **sessizce kesiyor** (`views.py:93, 274`) ve toplam sayı döndürmüyor. 200+ görevde kayıtlar kullanıcıya hiç görünmez.
- **KPI / liste uyuşmazlığı:**
  - `get_dashboard_ozet` (`service.py:452`): `son_tarih` bugün **ve** `durum__in=active`.
  - `list_atamalar` (`service.py:277`): `son_tarih` bugün **veya** `created_at` bugün (tüm durumlar).
  - `bekleyen`: sadece `BEKLIYOR` sayıyor (`BASLADI` / `DEVAM_EDIYOR` hariç).

---

## 7. FORM VE MODAL DENETİMİ

- `GorevSelfReminder` ve `Gönderene mesaj` alanları çalışıyor; ancak **`GorevRecordPage.tsx`** üzerinde kaydedilmemiş not varken `← Görevler` veya aksiyon butonuna basılırsa uyarı yok.
- `GorevDetailDrawer.tsx` sadece `GorevTakvimClient.tsx` tarafından kullanılıyor; **hata kontrolü yok** (`handleAction` `updateAtama` cevabını kontrol etmiyor, `GorevDetailDrawer.tsx:37–45`).
- `GorevAdminDetailDrawer.tsx` hiçbir yerden import edilmiyor (**ölü kod**).
- `GorevRecordPage.tsx:68–70` ve `GorevListClient.tsx:266` aynı boş `updateAtama(id, {})` çağrısını iki kez tetikliyor.

---

## 8. FRONTEND KOD DENETİMİ

- **`gorev.css` (2039 satır):** `0` adet `data-coach-theme="dark"` kuralı → koyu mod tamamen kırık.
- **Sessiz API hataları:** `GorevListClient.tsx:196–197`, `GorevRecordPage.tsx:106, 113–120`, `GorevDetailDrawer.tsx:37–45`.
- **Çift tarih filtreleme:** `GorevListClient.tsx:180–184` (backend) + `204–213` (client timezone).
- **Gereksiz büyük bileşen:** `GorevListClient.tsx` (527 satır) hem admin hem koç görünümünü tek dosyada karıştırıyor.
- **Konsol / TODO kalıntısı:** `frontend/components/gorev/` ve `backend/apps/gorev/` içinde `TODO`/`FIXME`/`HACK`/`console.log` bulunamadı (temiz).

---

## 9. BACKEND DENETİMİ

1. **Eksik yetki decorator'ı (`P0`):** `backend/apps/gorev/views.py` içinde şu 4 endpoint'te `@require_gorev_api` **yok**:
   - `api_atama_filter_options` (`views.py:280`)
   - `api_dashboard_ozet` (`views.py:397`)
   - `api_analitik` (`views.py:410`)
   - `api_takvim` (`views.py:436`)
2. **Eksik rol kontrolü (`P0`):**
   - `api_gorev_tipler` `POST` (`views.py:362`) — admin kontrolü yok.
   - `api_tekrar_sablonlari` & `api_tekrar_sablon_detail` (`views.py:485–571`) — kurum geneli tekrar şablonlarını admin olmayan kullanıcılar da oluşturabilir/silebilir.
3. **`@csrf_exempt` (`P1`):** Tüm mutasyon endpoint'lerinde (`POST`, `PUT`, `PATCH`, `DELETE`) `@csrf_exempt` açık.
4. **UTC / Yerel saat dilimi hatası (`P0`):**
   - `service.py:434`: `timezone.now().replace(hour=0, ...)` → UTC gece yarısı (`03:00 TRT`)!
   - `models.py:185`: `timezone.now().date() - self.gorev.son_tarih.date()` → UTC tarih farkı!
   - Buna karşılık `recurring_service.py:75` doğru biçimde `timezone.localdate()` kullanıyor.
5. **`Bilgilendirme` gecikme/bekleyen hatası (`P0`):** `service.py:280–284` ve `458–463` bilgilendirme tipini hariç tutmuyor.
6. **Durum geçişi ve timestamp hatası (`P1`):** `service.py:342–350` keyfi durum geçişine izin veriyor ve görev yeniden açıldığında `tamamlanma_at` alanını `None` yapmıyor.
7. **Transaction içinde bildirim (`P1`):** `service.py:380–383` bildirimleri `@transaction.atomic` bloğu içinde `try/except` veya `transaction.on_commit` olmadan çağırıyor → bildirim hatası tüm kaydı geri alır.
8. **Toplu silme N+1 ve atomiklik eksikliği (`P2`):** `service.py:323–331` görevleri döngüde tek tek siliyor.
9. **Ham exception sızıntısı (`P2`):** `views.py:118, 155, 340, 375, 527, 563` doğrudan `str(e)` döndürüyor.
10. **Tekrar şablonu race condition (`P2`):** `recurring_service.py:76–124` `select_for_update()` kullanmıyor ve saat `09:00` sabit (`hour=9`).

---

## 10. VERİTABANI DENETİMİ (`backend/apps/gorev/domain/models.py`)

- **İyi olanlar:** `GorevTipi` üzerinde `unique_gorev_tipi_per_kurum` (koşullu `is_deleted=False`), `GorevAtama` üzerinde `unique_gorev_atama_per_user`, `idx_gorev_atama_user_durum`, `idx_gorev_atama_hatirlat`.
- **Eksikler:**
  - `Gorev` indekslerinde (`idx_gorev_kurum_tarih`, `idx_gorev_kurum_oncelik`) `is_deleted` yok; her sorgu `is_deleted=False` filtreliyor.
  - `(kurum_id, kaynak_modul, kaynak_id)` için koşullu `UniqueConstraint` yok → eşzamanlı cron çalışmalarında mükerrer görev oluşma riski.
  - `GorevAtama.gecikme_gun` property'si Python'da UTC tarih farkı hesaplıyor (`models.py:185`).

---

## 11. ARTIK KODLAR VE KOD TEMİZLİĞİ

| Dosya | Satır | Kod | Sorun | Kaldırma Riski | Öneri |
|---|---|---|---|---|---|
| `frontend/components/gorev/GorevAdminDetailDrawer.tsx` | Tümü (123 satır) | `GorevAdminDetailDrawer` | Hiçbir yerden import edilmiyor | Düşük (kesinlikle kaldırılabilir) | Sil |
| `frontend/components/gorev/GorevListClient.tsx` | 266 | `if (!adminView && !atama.ilk_acilma_at) void updateAtama(atama.id, {})` | Detay sayfası zaten aynı çağrıyı yapıyor | Düşük (birleştirilecek) | Sunucu `GET`'e taşı, ikisini kaldır |
| `frontend/components/gorev/GorevListClient.tsx` | 86–87 | `BASLADI` / `DEVAM_EDIYOR` | İkisi de aynı etiket (`Devam ediyor`) | Orta (araştırılmalı) | Backend enum ile tek etiket belirle |
| `backend/apps/gorev/application/service.py` | 467–476 | `tip_sayaclari` | Frontend kullanmıyor (koç ekranında gösterilmiyor) | Düşük (araştırılmalı) | Admin analitik kullanmıyorsa kaldır |

*Korunması gerekenler:* `GorevDetailDrawer.tsx` (`GorevTakvimClient` kullanıyor), `GorevRecordPage.tsx`, `GorevSelfReminder.tsx`, `YoklamaFollowupPanel.tsx`.

---

## 12. PERFORMANS VE HATA SENARYOLARI

- **Bu denetimde canlı doğrulananlar:**
  - `/coach/gorevler` HTTP 200, konsol hatası `0`, HTTP `>= 400` hata `0`.
  - Geçişlerde 2 iptal edilen RSC prefetch isteği (`ERR_ABORTED`, zararsız).
  - Tüm sekmeler (`Bugün`, `Geciken`, `Yoklama`, `Tümü`) ve detay sayfası (`/coach/gorevler/917ea62e-22ca-4e06-8ee8-043ac77dff50`) canlı açılıp kontrol edildi.
- **Bu denetimde yük testi yapılmayanlar (tahmin verilmedi):**
  - 100 / 1.000 / 10.000 görevde sorgu süresi ve bellek profili.
  - Eşzamanlı çift düzenleme / çift tamamlama yük testi.
  - Yavaş ağ simülasyonu.

---

## 13. NELER YAPILMALI?

- **Neler hatalı?** `Bilgilendirme`'nin gecikene düşmesi, koyu modun hiç olmaması, 4 endpoint'te `@require_gorev_api` eksikliği, UTC gece yarısı hatası, `GorevRecordPage.handleAction` hata yutma, çift `updateAtama({})`.
- **Neler eksik?** Koçta arama/filtre, URL'de sekme kalıcılığı, sayfalama, `transaction.on_commit` bildirim, durum geçiş guard'ı, `(kurum_id, kaynak_modul, kaynak_id)` unique constraint.
- **Neler gereksiz / kaldırılmalı?** `GorevAdminDetailDrawer.tsx`, ham emojiler (`📅`, `⏰`, `📋`, `📭`, `ℹ️`), yinelenen `Devam ediyor` filtre seçeneği.
- **Neler sadeleştirilmeli / birleştirilmeli?** `Bugün` KPI + liste sorgu mantığı tek fonksiyonda birleşmeli; terminoloji `Tamamlandı / Tamamlanamadı` olmalı.
- **Hangi butonların yeri değişmeli?** KPI kartları tıklanabilir filtreye dönüşmeli.
- **Hangi işlemler otomatikleştirilmeli?** `Bilgilendirme` okununca otomatik kapatma ve `GET` sırasında `ilk_acilma_at` işaretleme.
- **Hangi özellikler kesinlikle korunmalı?** Çoklu hedef (`KULLANICI`/`ROL`/`TUM_PERSONEL`), PDF indirme, `Kendime hatırlat`, `Gönderene mesaj`, `Yoklama takibi` bağlantısı, tekrarlayan görev şablonları.

---

## 14. PUANLAMA (100 üzerinden)

| Kategori | Puan / Maks | Gerekçe |
|---|---:|---|
| Görsel tasarım | **4 / 10** | Koyu mod `0` destek, emojiler demode, breadcrumb kesiliyor, sağa kayık gövde metni |
| Kullanıcı deneyimi | **5 / 10** | KPI'lar tıklanmıyor, sekme yenilemede sıfırlanıyor, koçta arama/filtre yok, `Bilgilendirme` geciken olarak kilitli kalıyor |
| Butonlar ve etkileşimler | **3 / 5** | `handleAction`/`handleDelete` hata yutuyor, çift boş `updateAtama` çağrısı |
| Yazılar ve terminoloji | **3 / 5** | `Devam ediyor` çift, `Yapıldı`/`Tamamlandı` tutarsız, belirsiz hatırlatma metni |
| Görev yönetimi işlevselliği | **10 / 15** | Temel akış ve tekrar/hatırlatma güçlü; `Bilgilendirme` hatası ve yeniden açma eksik |
| Frontend kod kalitesi | **6 / 10** | Temiz API katmanı; ancak sessiz hatalar, çift filtreleme ve 527 satırlık karma bileşen |
| Backend kod kalitesi | **7 / 15** | İyi servis ayrımı; ancak 4 endpoint'te `@require_gorev_api` eksik, admin kontrolü eksik, UTC hatası, `on_commit` yok |
| Veritabanı ve veri bütünlüğü | **6 / 10** | İyi UUID ve temel indeksler; `is_deleted` indeks ve tekrar unique constraint eksik |
| Performans | **3 / 5** | `select_related` iyi; ancak `[:200]` sessiz kesme ve toplu silme N+1 (yük testi yapılmadı) |
| Kod temizliği | **3 / 5** | `TODO`/`console.log` yok; `GorevAdminDetailDrawer.tsx` ölü kod |
| Mobil uyumluluk | **2 / 5** | 1280px'de bile breadcrumb kesiliyor; dar ekranda ek doğrulama gerekli |
| Hata yönetimi ve testler | **2 / 5** | 2 test dosyası var ama frontend hata yutuyor ve kritik API/TZ hataları yakalanmamış |
| **TOPLAM** | **54 / 100** | |

---

## 15. NİHAİ RAPOR VE BULGU ÖZETİ

### En Önemli 10 Sorun
1. **G-01 (P0) — `Bilgilendirme` kayıtları `Geciken` ve `Bekleyen` sayacına giriyor:** `backend/apps/gorev/application/service.py:280–284, 458–463`. Kök neden: `gorev_tipi__kod` filtresi yok. Etki: canlıda `Öğrenci Fotoğrafları` okunduğu halde kırmızı `1 Geciken` olarak takılı. Çözüm: `BILGILENDIRME` tipini aktif/geciken sayaçlarından hariç tut. Risk: Düşük.
2. **G-02 (P0) — 4 backend endpoint'inde `@require_gorev_api` eksik:** `backend/apps/gorev/views.py:280, 397, 410, 436`. Çözüm: Hepsine `@require_gorev_api` ekle. Risk: Düşük.
3. **G-03 (P0) — `GorevTipi POST` ve `GorevTekrarSablonu` endpoint'lerinde admin rol kontrolü yok:** `views.py:362, 485–571`. Çözüm: `_can_view_all_gorevler` kontrolü ekle. Risk: Düşük.
4. **G-04 (P0) — UTC / TRT gece yarısı hatası:** `service.py:434`, `models.py:185`. Çözüm: `timezone.localtime()` / `timezone.localdate()` kullan. Risk: Düşük.
5. **G-05 (P0) — `GorevRecordPage.handleAction` hata yutuyor:** `frontend/components/gorev/GorevRecordPage.tsx:113–120`. Çözüm: `res.success` kontrolü yap, hatada sayfadan çıkma. Risk: Düşük.
6. **G-06 (P0) — Koyu mod desteği sıfır:** `frontend/components/gorev/gorev.css` (`0` adet `data-coach-theme="dark"`). Etki: Tüm kartlar/sekmeler beyaz, pasif sekmeler okunaksız. Çözüm: `data-coach-theme="dark"` + `#0262a7`/`#38bdf8` teması ve `lucide-react` ikonları ekle. Risk: Düşük.
7. **G-07 (P1) — `Bugün` KPI ve liste sayımı uyuşmuyor:** `service.py:277` vs `service.py:452`. Çözüm: Tek ortak queryset filtresi kullan. Risk: Düşük.
8. **G-08 (P1) — `[:200]` sessiz kesme / sayfalama yok:** `views.py:93, 274`. Çözüm: `page` / `page_size` / `total` ekle. Risk: Orta.
9. **G-09 (P1) — Bildirimler `@transaction.atomic` içinde:** `service.py:380–383`. Çözüm: `transaction.on_commit(...)` + `try/except`. Risk: Düşük.
10. **G-10 (P1) — `tamamlanma_at` yeniden açmada sıfırlanmıyor & durum geçiş guard'ı yok:** `service.py:342–350`. Çözüm: Geçiş kuralları ekle, `BEKLIYOR`/`BASLADI`/`DEVAM_EDIYOR` dönüşünde `tamamlanma_at = None`. Risk: Düşük.

### Öncelik Sırasına Göre Uygulanabilir Düzeltme Planı
1. **Faz 1 (P0 Güvenlik & Veri Doğruluğu):** `G-01` (`Bilgilendirme` hariç), `G-02` (`@require_gorev_api`), `G-03` (admin rol kontrolü), `G-04` (`localtime`/`localdate`), `G-05` (frontend hata kontrolü).
2. **Faz 2 (P0/P1 Tema & UX):** `G-06` (`gorev.css` koyu mod + `lucide-react` ikonları + tıklanabilir KPI kartları + URL `?tab=` kalıcılığı + koç arama/filtre).
3. **Faz 3 (P1/P2 Sağlamlık & Temizlik):** `G-07`–`G-10` (sayfalama, `on_commit`, durum geçişleri, `GorevAdminDetailDrawer.tsx` silme, terminoloji birleştirme, `is_deleted` indeks ve unique constraint migration).

### İdeal Görevler Sayfası Özeti
- Üstte kompakt tıklanabilir KPI şeridi (`Bugün`, `Geciken`, `Bekleyen`) — emojısiz, `#0061A6` / `#38bdf8`.
- Altında tek satır sekme + arama + durum filtresi + `Takvim` butonu (`?tab=` URL'de saklı).
- `Bilgilendirme` kayıtları gecikmeden bağımsız, okununca otomatik kapanır.
- Açık ve koyu modda tam kontrastlı kartlar, `lucide-react` ikonları, tek tip **`Tamamlandı / Tamamlanamadı`** dili.
