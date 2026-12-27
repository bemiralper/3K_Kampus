# YOKLAMA MODÜLÜ – KAPSAMLI TEKNİK VE GÖRSEL DENETİM

**Tarih:** 21 Aralık 2026  
**Kapsam:** Yalnızca Yoklama modülü (`/coach/yoklama` *Yoklama Al* ve `/coach/yoklama-takibi` *Devamsızlık Takibi*), bunların açılır pencereleri (`ClassAttendanceEditor`, `AttendanceNotifySheet`, `DevamIzinModal`, `YoklamaStudentDrawer`), ortak stilleri ve doğrudan bağlı backend servis/API uçları.  
**Mod:** Salt okunur (hiçbir kaynak kod değiştirilmedi / silinmedi).  
**Canlı Doğrulama:** Docker ortamında çalışan `http://localhost:3000/coach/yoklama` (Sınıflar, Günlük liste, Kütüphane sekmeleri + `11/LOCA 1` sınıf yoklama penceresi) ve `http://localhost:3000/coach/yoklama-takibi` (+ `+ İzin ver` penceresi), hem **Koyu Tema (Dark Mode)** hem **Açık Tema (Light Mode)** altında canlı tarayıcı denetimiyle incelendi. Konsolda `0` hata ve `0` HTTP ≥ 400 yanıtı görüldü.  
**Test Notu:** Mevcut backend test dosyaları (`backend/apps/academic/tests/test_class_period_attendance.py`, `backend/apps/coaching/tests/test_attendance_followup.py`) tespit edildi; salt okunur denetim kapsamında çalıştırılmadı.

---

## 1. GENEL SAYFA ANALİZİ

| Boyut | Değerlendirme |
|---|---|
| **Amacına uygunluk** | İşlevsel mimari güçlü: sınıf (sabah/öğle/akşam), kütüphane salonları, günlük liste, izin yönetimi ve veli bildirimi tek akışta birleştirilmiş. Ancak **Koyu Tema'da sayfalar neredeyse kullanılamaz** durumda (beyaz kart blokları, siyah zemin üstünde görünmez başlıklar ve okunmayan koyu arama kutuları). |
| **Kullanım mantığı** | İki ana ekran (`Yoklama Al` ve `Devamsızlık Takibi`) mantıklı ayrılmış. Ancak iki ekran arasında **URL parametre sözleşmesi kopuk** (`?range=today` vs `mode=today`), bu da bağlam kaybına yol açıyor. |
| **Gereksiz karmaşıklık** | `DevamTakip` içinde 5 zaman modu + 4 açılır filtre + grup bağlantıları birlikte duruyor; ancak `/coach/yoklama` tarafı sade ve anlaşılır. |
| **Kritik işlevsel kopukluk** | Backend `GOREVLER_YOKLAMA_URL = '/coach/gorevler?tab=yoklama'` sabiti, Görevler sayfasından **kaldırılan** eski Yoklama sekmesine işaret ediyor. |
| **Eksik özellikler** | - `AttendanceCenter` üzerinde `tab` ve `filter` URL'de saklanmıyor (F5 yapınca başa döner).<br>- `ClassAttendanceEditor` toplu "Hepsi var" işleminde `exit_time` temizlenmiyor ve onay istenmiyor.<br>- Geçersiz `?date=` parametresi API'de `400` yerine sessizce bugüne düşüyor.<br>- `/coach/yoklama` başlık kartındaki `Devamsızlık takibi` bağlantısı hata alırsa sessizce gizleniyor (`catch(() => undefined)`). |
| **Otomatikleştirilebilecek noktalar** | - `GET` sınıf listesinde N+1 sorgu yerine toplu sorgu ve önbellek.<br>- Zaman dilimi tutarlılığı (`timezone.localdate()` / `Europe/Istanbul`).<br>- Ders yokken `0 / 0 alındı` göstermek yerine açık durum metni (`Bugün planlı ders yok`). |
| **Seviye** | Açık temada **iyi–orta**; Koyu temada **kırık**; Backend mimarisi **orta** (CSRF istisnaları, N+1, GET içinde yazma, `date.today()`). |

---

## 2. ARAYÜZ VE TASARIM

### 2.1 Koyu Tema (Dark Mode) Bulguları — Kritik
Yoklama modülündeki **hiçbir CSS dosyasında `data-coach-theme` tanımı yoktur** (`grep -c "data-coach-theme"` sonucu **6/6 dosyada `0`**):
- `frontend/components/attendance/Yoklama.module.css` → `0`
- `frontend/components/attendance/devam/devam.module.css` → `0`
- `frontend/components/attendance/AttendanceCenter.module.css` → `0` (admin otomasyon sayfası kullanıyor)
- `frontend/app/kutuphane/yoklama/yoklama-drawer.css` → `0`
- `frontend/app/kutuphane/yoklama/yoklama-notify.css` → `0`
- `frontend/app/kutuphane/yoklama/yoklama-sheet.css` → `0`

Canlı tarayıcıda doğrulanan görsel kırılmalar:
1. **`/coach/yoklama` (`Sınıflar`, `Günlük liste`, `Kütüphane`)**:
   - Ana başlık kartı, sekme çubuğu, ana panel ve **15 sınıf kartı** koyu lacivert arka plan üstünde bembeyaz (`#ffffff`) blok olarak çiziliyor.
   - `21.12.2026` tarih alanı beyaz kapsayıcı içinde koyu gri hap şeklinde duruyor.
   - `Sınıf ara`, `Öğrenci veya sınıf ara` ve `Salon ara` kutularının içi koyu gri, yer tutucu (`placeholder`) metinleri de koyu gri → **neredeyse görünmez / okunmaz**.
   - `Tüm periyotlar` açılır listesi beyaz kart üstünde koyu gri zeminle uyumsuz duruyor.
2. **`11/LOCA 1` tam ekran yoklama modalı**:
   - Tüm modal (üst bar, gövde, alt bar) koyu temada **tamamen Açık Tema** olarak açılıyor.
3. **`/coach/yoklama-takibi` (*Devamsızlık Takibi*)**:
   - `Devamsızlık takibi` (`<h1>`) başlığı koyu lacivert zemin üstünde **koyu siyah yazı** → **neredeyse görünmez**.
   - Alt başlık (`Gelmeyen, geç gelen...`) düşük kontrastlı.
   - `39 öğrencinin yoklaması var.` satırındaki **`39` sayısı koyu/siyah yazı** → **neredeyse görünmez**.
   - Tarih/mod çubuğu (`Gün / Hafta / Ay / Dönem / Aralık`), arama kutusu dış çerçevesi ve öğrenci grup kartları (`Gelmedi`, `Kısmi devamsız`, `Geç geldi`) bembeyaz blok.
   - Sıfır değerli pasif haplar (`Çıkış yaptı 0`, `İzinli 0`) orta gri üstünde koyu yazıyla **düşük kontrastlı**.
   - `Öğrenci, sınıf veya koç ara` kutusu beyaz çerçeve içinde koyu gri zemin ve okunmayan koyu yer tutucu metin.
   - `+ İzin ver` modalı tamamen beyaz açılıyor; içindeki input/select/listbox alanları koyu gri ve yer tutucular (`Ad veya sınıf ara`, `İsteğe bağlı`) neredeyse görünmez.

### 2.2 Açık Tema (Light Mode) Bulguları
- İki sayfa da Açık Tema'da **temiz, okunaklı ve düzenli** görünüyor; emoji kullanımı yok (`lucide-react` ikonları kullanılıyor).
- Küçük kusurlar:
  - Öğrenci metadata satırlarında üç nokta kesilmesi (`Kütüphane-2 · Masa M-32 · Banu De...`, `Kütüphane-3 · Masa M-11 · Banu De...`, `11/LOCA 1 · Kütüphane-4 · Masa M-16 ...`).
  - Bazı öğrenci adlarında DOM'da çift boşluk (`Fatmanur  Dölek`, `Melike  Akın`).
  - `MEZUN . SINIF` grup başlığında noktadan önce fazladan boşluk.
  - `12SAY/LOCA4` ile `12SAY/LOCA 5` arasında sınıf adı tutarsızlığı (veritabanı kaynaklı).
  - Kütüphane salon sıralamasında `Kütüphane-4` ve `BOX`, `Kütüphane-3`'ten önce geliyor (alfabetik değil).
  - `+ İzin ver` modalındaki öğrenci `<select size={6}>` listesinin alt satırı (`Eflin Alyakut · Kütüphane-3`) kaydırma sınırında yatay/dikey kesiliyor.
  - `0 / 0 alındı` göstergesi `Tümü 15` kartının yanında yanıltıcı (planlı ders yokken ilerleme çubuğu boş gösteriliyor).

---

## 3. BUTONLAR VE ETKİLEŞİMLER

| Buton | Mevcut Durum | Sorun | Öneri | Öncelik |
|---|---|---|---|---|
| `Devamsızlık takibi` (Yoklama başlığı) | Çalışıyor | `?date=...&range=today` gönderiyor ama hedef sayfa `range` parametresini yok sayıp siliyor; bekleyen sayısı hatada sessizce gizleniyor | `?date=...&mode=today` olarak eşitle; sessiz catch yerine opsiyonel log/uyarı | P1 |
| `<` / `>` Gün değiştiricileri (`Yoklama`) | Çalışıyor | Kütüphane açıkken disabled oluyor; `tab=classes` dışındaki sekmelerde tarih değişince URL güncellenmiyor | Tarihi URL'de `?date=` ile koru | P2 |
| `Bugün` (`Yoklama`) | Koşullu görünür | `istanbulToday()` kullanıyor (doğru) | Koru | — |
| `Sınıflar` / `Günlük liste` / `Kütüphane` sekmeleri | Çalışıyor | F5 yapılınca seçili sekme sıfırlanıyor (`useState('classes')`) | `?tab=` URL parametresine bağla | P2 |
| `Tümü` / `Bekleyen` / `Alınan` filtre çipleri | Çalışıyor | F5'te sıfırlanıyor; `Ders yok` sayısı açıkça görünmüyor | URL'e yaz veya `Ders yok (15)` bilgisi ekle | P3 |
| Sınıf kartı (`11/LOCA 1` vb.) | Modal açıyor | `termId` yoksa sessizce hiçbir şey yapmıyor (`AttendanceCenter.tsx:151`) | Kullanıcıya uyarı mesajı göster | P2 |
| `İndir` (`Günlük liste`) | Çalışıyor / `counts.total === 0` ise disabled | Koyu temada görünüm uyumsuz | Koyu tema stili ekle | P1 |
| `Sınıf listesine dön` (`←`) | Çalışıyor | Kaydedilmemiş değişiklikte `window.confirm` kullanıyor | Kurumsal onay modalına taşı (P3) | P3 |
| `Hepsi var` (`ClassAttendanceEditor`) | Çalışıyor | `exit_time` alanını temizlemiyor; daha önce girilmiş `Yok/Geç` kayıtlarını onaysız eziyor | `exit_time: null` ekle, varsa onay sor | P2 |
| `Veli bildirimi` (`ClassAttendanceEditor`) | Çalışıyor | Koyu temada stil uyumsuz | `Yoklama.module.css` koyu tema değişkenleri | P1 |
| `Yoklamayı kaydet` / `Kaydet` | Çalışıyor | Klavye `Cmd/Ctrl+S` desteği var (artı); koyu tema uyumsuz | Koru + koyu tema | P1 |
| `1`/`2`/`3`/`4` klavye kısayolları | Çalışıyor | `izinli_mi` öğrenciyi uyarmadan değiştirebiliyor | İzinli satırda uyarı/onay ver | P3 |
| `Çıkış ekle` | Çalışıyor | Her satırda küçük metin link; koyu temada kontrast düşüyor | Koyu tema + belirgin buton stili | P2 |
| `Gün` / `Hafta` / `Ay` / `Dönem` / `Aralık` (`DevamTakip`) | Çalışıyor | `changeMode` sonrası `custom` modda tarihler URL ile her zaman senkron değil | `syncUrl` ile `mode`, `date`, `start_date`, `end_date` birlikte güncelle | P2 |
| `Bugüne dön` (`DevamTakip`) | Çalışıyor | `todayISO()` tarayıcı yerel saatini kullanıyor (`Europe/Istanbul` değil) | `istanbulToday()` ile değiştir | P1 |
| `+ İzin ver` (`DevamTakip`) | Modal açıyor | Modal koyu temada tamamen beyaz | Koyu tema değişkenleri ekle | P1 |
| `Gelmedi 1` / `Kısmi devamsız 1` / `Geç geldi 3` / `Çıkış yaptı 0` / `İzinli 0` | Çapa link (`<a href="#devam-...">`) | `aria-disabled="true"` `<a>` etiketinde **tıklamayı ve odaklanmayı engellemiyor** | `0` olanlarda `<button disabled>` veya `tabIndex={-1}` + `onClick` engeli | P2 |
| `İzinli yap` (Öğrenci satırı) | Modal açıyor | Satırın yanında doğru çalışıyor | Koru + koyu tema | P1 |
| `Velilere rapor` (`DevamTakip`) | Çalışıyor | `reportRange` karşılaştırması tarayıcı `todayISO()` kullanıyor | `istanbulToday()` ile değiştir | P1 |
| `Excel (CSV)` (`DevamTakip`) | Çalışıyor | Yalnız CSV indiriyor; buton adı "Excel (CSV)" kafa karıştırıcı | "CSV indir" olarak sadeleştir | P3 |
| `İzni kaydet` / `Vazgeç` (`DevamIzinModal`) | Çalışıyor | Koyu temada tamamen beyaz modal | Koyu tema değişkenleri ekle | P1 |
| `Gönder` / `Planla` (`AttendanceNotifySheet`) | Çalışıyor | `mode='schedule'` iken footer kapanıyor; tutarlı ama koyu tema eksik | Koyu tema ekle | P1 |

---

## 4. BÜTÜN YAZILAR VE METİNLER

| Mevcut Metin | Sorun | Önerilen Metin | Kaldırılmalı mı? |
|---|---|---|---|
| `Bu gün yoklama kapalı` | Yazım ("Bu gün" → "Bugün") | `Bugün yoklama kapalı` | Hayır |
| `Bu gün kayıt yok` | Yazım ("Bu gün" → "Bugün") | `Bugün kayıt yok` | Hayır |
| `Bu gün yoklama alınmamış.` | Yazım ("Bu gün" → "Bugün") | `Bugün yoklama alınmamış.` | Hayır |
| `...öğrencinin bu gün kaydı yok` | Yazım | `...öğrencinin bugün kaydı yok` | Hayır |
| `MEZUN . SINIF` | Noktadan önce gereksiz boşluk (`attendance-utils.ts` + DB `sinif_seviyesi.ad`) | `MEZUN SINIF` veya `Mezun` | Hayır (düzelt) |
| `0 / 0 alındı` (planlı ders yokken) | Yanıltıcı ilerleme metriği | `Bugün planlı ders yok` | Hayır (koşullu değiştir) |
| `Excel (CSV)` | Gerçekte `.csv` indiriyor, `.xlsx` değil | `CSV indir` | Hayır |
| `12SAY/LOCA4` (vs `12SAY/LOCA 5`) | Veri tutarsızlığı | Veritabanında `12SAY/LOCA 4` | Hayır (veri düzeltme) |
| `Fatmanur  Dölek` / `Melike  Akın` | Çift boşluk (ad/soyad birleştirmede boşluk fazlalığı) | `Fatmanur Dölek` / `Melike Akın` | Hayır (normalizasyon) |
| `Kütüphane-2 · Masa M-32 · Banu De...` | Satır genişliği yetersiz, koç adı kesiliyor | Koç adını ayrı alt/sağ sütuna al veya genişlet | Hayır |
| `PDF oluşturulamadı: {exc}` (backend) | Ham sunucu hatası kullanıcıya sızıyor | `PDF oluşturulamadı. Lütfen tekrar deneyin.` (detay loga) | Evet (ham mesaj) |

---

## 5. YOKLAMA YÖNETİMİ VE İŞLEVSELLİK

- **Çalışan güçlü özellikler:** Sabah/Öğle/Akşam periyot tespiti, birden fazla program versiyonu desteği, `Var/Geç/Yok/İzin` durumları, geç geliş ve çıkış saati doğrulaması (`exit_time >= late_time`), izin rozetlerinin otomatik uygulanması, kütüphane canlı ders bilgisi (`live_lessons_for_students`), 45 sn canlı ders yenileme, `Cmd/Ctrl+S` ve `1-4` klavye kısayolları, veli bildirimi önizleme ve planlama, CSV ve Excel/PDF dışa aktarım, `Gün/Hafta/Ay/Dönem/Aralık` takip modları.
- **Eksik / hatalı işlevsellik:**
  - `ClassAttendanceEditor` içindeki 45 sn polling (`setInterval`) sekme gizliyken (`document.hidden`) ve geçmiş tarihli oturumlarda da gereksiz istek atıyor.
  - `AttendanceCenter` içinde `tab` ve `filter` URL'de tutulmadığı için yenilemede bağlam kayboluyor.
  - `DevamTakip` otomatik olarak son yoklama gününe (`12 Aralık Cumartesi`) zıplıyor ama bunu URL'e yazmıyor; yenileme sonrası tekrar boş `21 Aralık`'a istek atıp yeniden zıplıyor.
  - `GOREVLER_YOKLAMA_URL = '/coach/gorevler?tab=yoklama'` eski/kaldırılmış sekmeye gidiyor → `/coach/yoklama-takibi` olmalı.
  - `AttendanceCenter.tsx:103-104` ve `:150-151`: `termId` yoksa sessizce hiçbir şey yapmıyor.
  - `markAllPresent` (`ClassAttendanceEditor.tsx:198-202`) `exit_time` alanını sıfırlamıyor.

---

## 6. ARAMA, FİLTRELEME VE LİSTELEME

- Türkçe karakter desteği: `toLocaleLowerCase('tr')` ve `toLocaleLowerCase('tr-TR')` tutarlı kullanılmış (iyi).
- Çoklu filtre uyumu: Sınıf + Kütüphane + Koç + Durum + Arama birlikte çalışıyor.
- **Sorunlar:**
  1. `AttendanceCenter` (`Sınıflar` sekmesi) URL'de `tab`, `filter`, `date` tutmuyor.
  2. `AttendanceCenter` → `DevamTakip` linki `?range=today` yolluyor, `DevamTakip` ise `mode` okuyup `range`'i siliyor.
  3. `LibraryAttendancePanel` salonları `id` veya API sırasına göre listeliyor (`Kütüphane-4`, `BOX`, `Kütüphane-3`); `localeCompare('tr', { numeric: true })` sıralaması yok.
  4. `DevamTakip` içinde `0` sayılı `<a aria-disabled="true">` bağlantıları tıklanabilir kalıyor.
  5. `DevamTakip` `autoJumped` URL'i güncellemiyor.

---

## 7. FORM VE MODAL DENETİMİ

1. **`ClassAttendanceEditor` (`Yoklama Al` tam ekran modal):**
   - Artılar: `role="dialog"`, `aria-modal="true"`, `beforeunload` uyarısı, `Escape` ve `Cmd+S`, odak yönetimi, fotoğraf büyütme.
   - Eksikler: Koyu tema yok (tamamen açık tema açılıyor); `Hepsi var` `exit_time` temizlemiyor ve onay istemiyor; `window.confirm` kullanıyor; `izinli_mi` satırlarında klavye `1-4` uyarısız değiştiriyor.
2. **`AttendanceNotifySheet`:**
   - Artılar: `trapFocus` + `useEscape` + odak geri yükleme, `Şimdi gönder` / `Planla` ayrımı, alıcı önizleme ve `skip_reason`.
   - Eksikler: Koyu tema yok.
3. **`DevamIzinModal` (`+ İzin ver`):**
   - Artılar: `Escape`, tarih sırası kontrolü (`end < start`), `Tam gün` / `Periyot` kapsamı, açıklayıcı yardım metni.
   - Eksikler: Koyu tema yok; koyu temada placeholder metinleri okunmaz; `<select size={6}>` alt satırı kesiliyor.
4. **`YoklamaStudentDrawer`:**
   - `frontend/components/gorev/YoklamaStudentDrawer.tsx` hâlâ `gorev/` klasörü altında yaşıyor (modüller arası çapraz bağımlılık: `DevamTakip` → `gorev/YoklamaStudentDrawer`). Taşınması mimariyi temizler.

---

## 8. FRONTEND KOD DENETİMİ

| Dosya | Satır | Tespit |
|---|---|---|
| `frontend/components/attendance/Yoklama.module.css` | — | `0` adet `data-coach-theme` kuralı; Koyu Tema tamamen eksik. |
| `frontend/components/attendance/devam/devam.module.css` | — | `0` adet `data-coach-theme` kuralı; `h1` ve `todaySummary b` koyu zeminde görünmez. |
| `frontend/app/kutuphane/yoklama/yoklama-{drawer,notify,sheet}.css` | — | `0` adet `data-coach-theme` kuralı. |
| `frontend/components/attendance/devam/devamUtils.ts` | 20-22 | `todayISO()` tarayıcı yerel saatini kullanıyor (`Europe/Istanbul` sabit değil; `attendance-utils.ts` içinde zaten `istanbulToday()` var). |
| `frontend/components/attendance/AttendanceCenter.tsx` | 48-50 | `tab`, `filter`, `date` URL'de korunmuyor. |
| `frontend/components/attendance/AttendanceCenter.tsx` | 103-104, 150-151 | `termId` yoksa sessizce hiçbir işlem yapmıyor. |
| `frontend/components/attendance/AttendanceCenter.tsx` | 107-109 | `fetchAttendanceFollowup` hatası `.catch(() => undefined)` ile sessizce yutuluyor. |
| `frontend/components/attendance/AttendanceCenter.tsx` | 175 | `${followupPath}?date=${date}&range=today` gönderiyor; `DevamTakip` `mode` bekliyor. |
| `frontend/components/attendance/ClassAttendanceEditor.tsx` | 137-148 | `setInterval(..., 45000)` sekme gizliyken ve geçmiş günlerde de çalışıyor. |
| `frontend/components/attendance/ClassAttendanceEditor.tsx` | 198-202 | `markAllPresent` `exit_time` temizlemiyor, onay sormuyor. |
| `frontend/components/attendance/devam/DevamTakip.tsx` | 15 | `YoklamaStudentDrawer` `@/components/gorev/` altından import ediliyor (yanlış modül konumu). |
| `frontend/components/attendance/devam/DevamTakip.tsx` | 164-168 | `autoJumped` URL'deki `date` parametresini güncellemiyor. |
| `frontend/components/attendance/devam/DevamTakip.tsx` | 608 | `aria-disabled` `<a>` etiketi tıklamayı engellemiyor. |
| `frontend/components/attendance/devam/DevamTakip.tsx` | 1-849 | Tek dosyada 849 satır (`DevamTakip`, `TodayView`, `SortHeader`, `RangeTable`, `Num`, `Breakdown`). Modülerleştirilebilir. |

---

## 9. BACKEND DENETİMİ

| Dosya | Satır | Sorun | Etki |
|---|---|---|---|
| `backend/apps/coaching/services/attendance_followup.py` | 31 | `GOREVLER_YOKLAMA_URL = '/coach/gorevler?tab=yoklama'` | **Kırık link:** Görevler'den kaldırılan Yoklama sekmesine bildirim URL'i üretiyor. `/coach/yoklama-takibi` olmalı. |
| `backend/apps/academic/services/class_period_attendance_service.py` | 647, 720 | `day = session_date or date.today()` | UTC/sunucu TZ sapması (00:00–03:00 TRT arasında yanlış gün). `timezone.localdate()` olmalı. |
| `backend/apps/academic/interfaces/views/lesson_operations.py` | 489, 514, 539, 606 | `date.today()` kullanımı + geçersiz `?date=` parametresinde `400` yerine sessiz fallback | Hatalı tarih sessizce bugünü döndürüyor; TZ sapması. |
| `backend/apps/coaching/api/attendance_followup_views.py` | 38, 42, 358 | `date.today()` kullanımı | TZ sapması (`timezone.localdate()` olmalı). |
| `backend/apps/academic/interfaces/views/lesson_operations.py` | 499, 524, 571 | `SessionAuthentication` uçlarında `@csrf_exempt` | Gereksiz CSRF koruması gevşetmesi (GET uçlarda zaten gereksiz, POST'ta güvenlik riski). |
| `backend/apps/coaching/api/attendance_followup_views.py` | 31-33, 240, 345 | `CsrfExemptSessionAuthentication` kullanımı | Aynı CSRF güvenlik zayıflığı. |
| `backend/apps/academic/interfaces/views/lesson_operations.py` | 611 | `version_id = int(version_raw) if version_raw else None` | Geçersiz `version_id=abc` → yakalanmamış `ValueError` (HTTP 500). |
| `backend/apps/coaching/api/attendance_followup_views.py` | 223-227 | `return Response({'error': f'PDF oluşturulamadı: {exc}'})` | Ham Python exception mesajı istemciye sızıyor. |
| `backend/apps/academic/services/class_period_attendance_service.py` | 566-567 | `except Exception: available = []` | Hata sessizce yutuluyor, log bile yazılmıyor; gerçek program/DB hatası "Ders yok" gibi görünür. |
| `backend/apps/academic/services/class_period_attendance_service.py` | 658-665 | **N+1 sorgu bombası:** `for s in classrooms:` içinde her sınıf için `periods_available_for_date` çağrılıyor (versiyon + gün + timeslot + grid_cells + session sorguları). | 15 sınıfta ~90–120 sorgu; 100 sınıfta ~600–800 sorgu. |
| `backend/apps/academic/services/class_period_attendance_service.py` | 239-243 | **GET içinde DB yazma:** `periods_available_for_date` (salt okuma amaçlı çağrılır) `_adopt_misclassified_evening_session` üzerinden `stale.save()` ve `_apply_to_record` çağırıyor. | Yan etkiler, eşzamanlı GET yarış durumu (`race condition`) ve yavaş okuma. |

---

## 10. VERİTABANI VE VERİ BÜTÜNLÜĞÜ

- **Güçlü yanlar:** `ClassPeriodAttendanceSession` ve `ClassPeriodAttendanceRecord` üzerinde `select_for_update` ve `@transaction.atomic` kullanımı (`save_period_attendance`); `allowed_students` kontrolüyle yabancı öğrenci kaydının engellenmesi.
- **Riskler / Veri kusurları:**
  - Canlı veride sınıf adlarında tutarsızlık (`12SAY/LOCA4` vs `12SAY/LOCA 5`), `sinif_seviyesi.ad` içinde `"MEZUN . SINIF"` format hatası, öğrenci adlarında çift boşluk (`Fatmanur  Dölek`, `Melike  Akın`).
  - `build_coach_period_attendance_context` içindeki N+1 döngü, büyüyen kurumlarda DB bağlantısını yoracak düzeyde.
  - `periods_available_for_date` içindeki `_adopt_misclassified_evening_session` geçiş mantığı ayrı bir yönetim komutuna / migration'a taşınmalı.

---

## 11. ARTIK KODLAR VE KOD TEMİZLİĞİ

`grep` doğrulamasıyla sınıflandırılmıştır:

| Dosya | Satır | Kod | Sorun | Kaldırma Riski | Öneri |
|---|---|---|---|---|---|
| `frontend/components/attendance/AttendanceCenter.module.css` | 1-146 | Tüm dosya | İlk bakışta artık sanılabilir; ancak `frontend/app/admin/yoklama/otomasyon/page.tsx:8` tarafından **kullanılıyor** | Yüksek (silinirse admin otomasyon kırılır) | **Koru**, adını `AttendanceAutomation.module.css` olarak netleştirmeyi düşün |
| `frontend/components/gorev/YoklamaFollowupPanel.tsx` | — | Dosya/referans | `frontend/` genelinde `YoklamaFollowupPanel` referansı bulunamadı (Görevler sekmesi kaldırıldığı için) | Düşük (ek doğrulama ile silinebilir) | **Araştır / Kaldır** |
| `backend/apps/coaching/services/attendance_followup.py` | 31 | `GOREVLER_YOKLAMA_URL = '/coach/gorevler?tab=yoklama'` | Kaldırılan sekmeye işaret eden eski sabit | Düşük | **Güncelle** → `/coach/yoklama-takibi` |
| `frontend/components/attendance/devam/DevamTakip.tsx` | 15 | `import YoklamaStudentDrawer from '@/components/gorev/YoklamaStudentDrawer'` | Yoklama bileşeni `gorev/` altında kalmış | Orta (import yolları güncellenmeli) | **`components/attendance/` altına taşı** |
| `backend/apps/academic/services/class_period_attendance_service.py` | 180-217 | `_adopt_misclassified_evening_session` | Eski veri düzeltme kodu hâlâ her GET isteğinde çalışıyor | Orta | Tek seferlik yönetim komutuna taşı |

---

## 12. PERFORMANS VE HATA SENARYOLARI

| Senaryo | Gözlenen / Koddan Tespit Edilen Davranış |
|---|---|
| İlk açılış (canlı Docker) | `/coach/yoklama` ve `/coach/yoklama-takibi` HTTP `200`, `0` console error. |
| 100+ sınıflı kurum | `build_coach_period_attendance_context` N+1 sorguları nedeniyle belirgin yavaşlama riski (~600–800 SQL). |
| Gece 00:00–03:00 TRT | `date.today()` (backend) ve `todayISO()` (frontend `devamUtils.ts`) UTC/yerel saat nedeniyle yanlış günü gösterebilir. |
| Geçersiz `?date=abc` | `lesson_operations.py` sessizce `date.today()` döner (`400` yerine). |
| Geçersiz `?version_id=abc` | `lesson_operations.py:611` yakalanmamış `ValueError` → HTTP `500`. |
| Arka planda açık sekme | `ClassAttendanceEditor` 45 sn'de bir API yoklamaya devam eder (`document.hidden` kontrolü yok). |
| `termId` eksik sınıf | Sınıf kartına tıklayınca sessizce hiçbir şey olmaz. |
| PDF hata durumu | Ham Python exception string'i istemciye döner. |

*(Not: Yük testi ve 1.000/10.000 kayıt benchmark'ı salt okunur denetim kapsamında çalıştırılmadı.)*

---

## 13. NELER YAPILMALI?

- **Neler hatalı?** Koyu Tema'nın 6 CSS dosyasında da olmaması, `GOREVLER_YOKLAMA_URL` kırık linki, `?range=today` vs `mode=today` uyumsuzluğu, `date.today()` / `todayISO()` TZ sapmaları, `version_id` 500 hatası, `except Exception` sessiz yutma, ham `str(exc)` sızıntısı, `markAllPresent`'in `exit_time` silmemesi, `aria-disabled` `<a>` bağlantıları.
- **Neler eksik?** Koyu tema (`[data-coach-theme='dark']`), `tab`/`filter`/`date` URL kalıcılığı, `termId` eksik uyarısı, `document.hidden` polling kontrolü, salonlarda Türkçe sayısal sıralama.
- **Neler kaldırılmalı / taşınmalı?** `GET` içindeki `_adopt_misclassified_evening_session` yazma işlemi, `@csrf_exempt` gereksiz istisnaları, `YoklamaFollowupPanel` (doğrulanıp silinmeli), `YoklamaStudentDrawer` (`attendance/` altına taşınmalı).
- **Neler değiştirilmeli?** Yazım hataları (`Bu gün` → `Bugün`), `Excel (CSV)` → `CSV indir`, `0 / 0 alındı` → `Bugün planlı ders yok`, `MEZUN . SINIF`, `12SAY/LOCA4`, çift boşluklu adlar.
- **Neler korunmalı?** Klavye kısayolları (`Cmd+S`, `1-4`, `↑↓`), `select_for_update` + `@transaction.atomic`, `izinli_mi` rozet entegrasyonu, `istanbulToday()`, `AttendanceNotifySheet` odak tuzağı, SVG ikon disiplini (sıfır emoji).

---

## 14. PUANLAMA (100 PUAN ÜZERİNDEN)

| Kategori | Ağırlık | Puan | Gerekçe |
|---|---:|---:|---|
| Görsel tasarım | 10 | **4** | Açık tema iyi, ancak Koyu Tema **6/6 CSS dosyasında sıfır** (`#fff` bloklar, görünmez başlık ve placeholder). |
| Kullanıcı deneyimi | 10 | **6** | Akış ve klavye kısayolları iyi; URL parametre kopukluğu, `0/0 alındı` yanıltıcılığı, sessiz `termId` ve `autoJumped` URL senkron eksikliği puan kırıyor. |
| Butonlar ve etkileşimler | 5 | **3** | `aria-disabled` linkler tıklanabiliyor, `Hepsi var` `exit_time` silmiyor, bazı yerlerde `window.confirm`. |
| Yazılar ve terminoloji | 5 | **3.5** | `Bu gün` yazım hataları, `Excel (CSV)`, `MEZUN . SINIF`, çift boşluklu isimler. |
| Yoklama işlevselliği | 15 | **12** | Sınıf+kütüphane+izin+bildirim+planlama+export kapsamlı ve güçlü. |
| Frontend kod kalitesi | 10 | **6** | `todayISO()` TZ hatası, `DevamTakip.tsx` 849 satır, `gorev/` çapraz importu, sekme gizliyken polling. |
| Backend kod kalitesi | 15 | **8** | `date.today()`, `@csrf_exempt`, kırık `GOREVLER_YOKLAMA_URL`, `except Exception` yutma, ham `str(exc)`, `GET` içinde DB yazma. |
| Veritabanı ve veri bütünlüğü | 10 | **6.5** | Transaction/locking iyi; ancak N+1 sorgu bombası ve isim/sınıf verisi tutarsızlıkları var. |
| Performans | 5 | **3** | `build_coach_period_attendance_context` N+1 sorgusu ve koşulsuz 45 sn polling. |
| Kod temizliği | 5 | **3.5** | Kırık sabit, `gorev/` altındaki Yoklama bileşeni, `AttendanceCenter.module.css` kafa karıştırıcı ad. |
| Mobil uyumluluk | 5 | **3.5** | Genel düzen esnek; ancak metadata kesilmeleri ve modal select taşması mevcut. *(Tam mobil viewport testi bu geçişte yapılmadı.)* |
| Hata yönetimi ve testler | 5 | **2.5** | Sessiz catch blokları, `version_id` 500 riski, `PDF` exception sızıntısı. *(Mevcut testler bu salt okunur denetimde çalıştırılmadı.)* |
| **TOPLAM** | **100** | **61.5 / 100** | |

---

## 15. NİHAİ RAPOR

### 15.1 En Önemli 10 Sorun
1. **[P0]** Koyu Tema desteği **hiçbir Yoklama CSS dosyasında yok** (`0` eşleşme) → `/coach/yoklama`, `/coach/yoklama-takibi` ve tüm modalları kırık/okunmaz.
2. **[P0]** `GOREVLER_YOKLAMA_URL = '/coach/gorevler?tab=yoklama'` kaldırılmış sekmeye yönlendiriyor (`attendance_followup.py:31`).
3. **[P1]** `build_coach_period_attendance_context` içinde sınıf başına **N+1 sorgu bombası** (`class_period_attendance_service.py:658-665`).
4. **[P1]** Backend ve frontend'de **`date.today()` / `todayISO()`** kullanımı → TRT gece yarısı TZ sapması (`class_period_attendance_service.py:647,720`, `lesson_operations.py:489,514,539,606`, `attendance_followup_views.py:38,42,358`, `devamUtils.ts:20-22`).
5. **[P1]** `GET` sınıf listesinde **`_adopt_misclassified_evening_session` DB yazması** (`class_period_attendance_service.py:239-243`).
6. **[P1]** `SessionAuthentication` uçlarında **`@csrf_exempt` / `CsrfExemptSessionAuthentication`** (`lesson_operations.py:499,524,571`, `attendance_followup_views.py:31-33,240,345`).
7. **[P1]** `AttendanceCenter` → `DevamTakip` **URL parametre uyumsuzluğu** (`?range=today` vs `mode=today`).
8. **[P1]** `attendance_followup_views.py:225` **ham `str(exc)` istemci sızıntısı** ve `class_period_attendance_service.py:566-567` **sessiz `except Exception`**.
9. **[P2]** `lesson_operations.py:611` **`version_id` yakalanmamış `ValueError` (HTTP 500)** ve geçersiz `?date=` sessiz fallback.
10. **[P2]** `ClassAttendanceEditor` **`markAllPresent` `exit_time` temizlemiyor**, 45 sn polling sekme gizliyken sürüyor ve `DevamTakip` `aria-disabled` `<a>` bağlantıları tıklanabilir kalıyor.

### 15.2 Öncelik Sırasına Göre Uygulanabilir Düzeltme Planı

- **Faz 1 — Kritik Görsel & Koyu Tema (P0):**
  - `Yoklama.module.css`, `devam.module.css` ve `yoklama-{drawer,notify,sheet}.css` dosyalarına yalnızca `[data-coach-theme="dark"]` kapsamında koyu tema değişkenleri ekle (Açık Tema ve Admin/Öğrenci portalları değişmeden kalır).
  - Görünmez `h1`, `39` sayısı, placeholder metinleri, beyaz kartlar ve modal pencereleri düzelt.
- **Faz 2 — Backend Güvenlik, TZ ve Kırık Link (P0–P1):**
  - `GOREVLER_YOKLAMA_URL` → `'/coach/yoklama-takibi'`.
  - Tüm `date.today()` çağrılarını `timezone.localdate()` ile değiştir; `devamUtils.ts` `todayISO()` → `istanbulToday()`.
  - `lesson_operations.py` `version_id` `ValueError` ve geçersiz `date` için `400` dön.
  - `attendance_followup_views.py` PDF hatasında ham `exc` mesajını gizle, logla.
  - `_classroom_attendance_snapshot` içinde `except Exception` logla.
  - `CsrfExemptSessionAuthentication` / `@csrf_exempt` kullanımını gözden geçirip kaldır (frontend CSRF header doğrulamasıyla).
- **Faz 3 — Performans & GET Yan Etkileri (P1–P2):**
  - `build_coach_period_attendance_context` içindeki N+1 döngüsünü toplu sorguyla değiştir.
  - `_adopt_misclassified_evening_session` yazma işlemini GET akışından ayırıp yönetim komutuna taşı.
  - `ClassAttendanceEditor` polling'e `document.hidden` kontrolü ekle.
- **Faz 4 — UX, URL Kalıcılığı & Metin/Temizlik (P2–P3):**
  - `AttendanceCenter`: `tab`, `filter`, `date` URL kalıcılığı, `?mode=today` link düzeltmesi, `termId` uyarısı, `0 / 0 alındı` → `Bugün planlı ders yok`.
  - `DevamTakip`: `autoJumped` URL senkronu, `aria-disabled` `<a>` düzeltmesi, `Excel (CSV)` → `CSV indir`, metadata kesilme düzeni.
  - `markAllPresent` `exit_time: null` + onay; `Bu gün` → `Bugün` yazım düzeltmeleri; `LibraryAttendancePanel` Türkçe sayısal sıralama.
  - `YoklamaFollowupPanel.tsx` doğrulama + temizlik, `YoklamaStudentDrawer` konumunu `components/attendance/` altına taşıma.
- **Faz 5 — Doğrulama:**
  - `DJANGO_ENV=test` ile `test_class_period_attendance` + `test_attendance_followup` çalıştır.
  - `tsc --noEmit` + CSS parantez kontrolü + Docker tarayıcıda Koyu ve Açık Tema görsel doğrulama.
