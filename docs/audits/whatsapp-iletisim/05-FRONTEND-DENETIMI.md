# 05 — Frontend ve UI/UX Denetimi

> Kapsam: **Sohbetler**, **İletişim Paneli**, **Toplu Gönderim**, **Gönderim Geçmişi / Kuyruk**, ortak bileşenler (`components/communication/*`), `communication-api.ts`, `useCommunicationSSE.ts`. (Admin, Muhasebe, Koç portalları.) Canlı tarayıcı denetim bulguları tamamlandığında aşağıya eklenecektir.

## Kritik (P0)
1. **Sohbet Değişiminde Taslak & Ek Sızıntısı (`ChatWorkspace.tsx:954-967`):** `<ChatComposer>` bileşeninde `key={selectedId}` ve reset effect yok. Veli A için yazılan metin/seçilen PDF, Veli B'ye geçildiğinde ekranda kalıp yanlış kişiye gönderilebilir.
2. **SSE Cross-Tenant / Cross-User Sızıntısı (`useCommunicationSSE.ts:31-51,288-303`):** Singleton `EventSource` kurum/şube/kullanıcı değişiminde yeniden bağlanmıyor; `releaseShared()` `lastStamp` sıfırlamıyor.
3. **Kapsamsız Toplu Gönderim Taslağı (`useBulkSendDraft.ts:35`):** `sessionStorage` anahtarı `bs-draft:${mode}` kullanıcı/kurum/şube ID'si içermiyor.
4. **Bozuk Koç Geçmiş Bağlantısı (`BulkSendStudio.tsx:210`):** `mode === "coach"` için `paths.history` ezilip `"/coach/toplu-gonder"` verilmiş (kendisine yönlendiriyor; doğrusu `"/coach/toplu-gonder/gecmis"`).

## Yüksek (P1)
5. **Gönderim Sonucu Beklenmeden Taslağın Silinmesi (`ChatComposer.tsx:261-268`):** `onSend` beklenmeden `setText("")` / `setFile(null)` çağrılıyor; hata olursa kullanıcının metni kayboluyor.
6. **Çift Gönderim Koruması Eksik (`ChatComposer.tsx:261`, `useChatThread.ts:174-224`):** Senkron ref kilidi olmadığı için hızlı Enter/tıklama mükerrer mesaj üretebiliyor.
7. **Asenkron Yanıtın Yanlış Sohbete Yazılması (`useChatThread.ts:204-245`, `ChatWorkspace.tsx:225,1005-1015`):** İstek tamamlanmadan sohbet değişirse `pending`, `replyTo`, `onSessionClosed` veya şablon toast'ı yeni sohbete uygulanıyor.
8. **`ChatTimeline` Kaydırma & Okunmamış Durumunun Sıfırlanmaması (`ChatTimeline.tsx:110-134`):** `lastIdRef` ve `unseen` sohbet değişiminde sıfırlanmıyor.
9. **Şablon Değişiminde Eski Değişkenlerin Kalması (`useBulkSendDraft.ts:168-174`, `BulkSendStudio.tsx:161-163`):** `onTemplateChange` `variableValues` temizlemiyor; eski şablonun parametreleri yeni şablona gidiyor.
10. **Türkçe Yazım Hatası (`IletisimPanelClient.tsx:20-21`):** `"düünden"` → `"dünden"`.
11. **Koyu Tema Eksikliği:** 8 iletişim CSS dosyasının 7'sinde (`chat-page.css`, `bulk-send.css`, `studio.css`, `communication.css`, `iletisim-panel.css`, `kuyruk.css`, `toplu-gonder.css`) koyu tema kuralı **0**; `chat.css` yalnızca `.chat-drawer` için kısmi kural içeriyor. `panel-charts.tsx` koyu temada `#0f172a` metinle okunaksız.
12. **Yarış Koşulları (Race Condition):** `useChatConversations.ts:118-144` (`loadMore`), `useBulkSendDraft.ts:112-117` (kitle boşaltılırken preview), `IletisimPanelClient.tsx:66-76`, `KuyrukClient.tsx:125-156`, `PersonPicker.tsx:78-88`, `CampaignExplorer.tsx:346-358`, `ChatInfoPanel.tsx:107-135`.
13. **Kümülatif vs Ayrık Sayaç Çelişkisi (`CampaignProgress.tsx:7-27,66-70`, `BulkSendStudio.tsx:251-257`):** Aynı kartta `"İletildi"` ve `"Gönderildi"` etiketleri hem ayrık hem kümülatif toplamlarla gösteriliyor.
14. **Ek Yüklemede Timeout & 401 Eksikliği (`communication-api.ts:703-725`):** `sendConversationMessage` `request()` sarmalayıcısını atlıyor.
15. **Mobil Escape Hatası (`ChatWorkspace.tsx:737-740`):** `infoOpen` kapanınca `mobilePane` `"thread"` yapılmıyor.
16. **IME Composition Hatası (`ChatComposer.tsx:459-464`):** `Enter` kontrolünde `isComposing` yok.
17. **Arşivli Hataların `"Toplam kuyruk"`a Dahil Edilmesi (`KuyrukClient.tsx:290`) & `"Zamanlanmış"` Filtresi (`CampaignExplorer.tsx:47`):** Yanıltıcı filtre ve sayaçlar.
18. **`AGENTS.md` Ortak Bileşen İhlalleri:** 18 adet `window.confirm()`, 30+ ham `<select>`, ham `<input type="date">`/`datetime-local` (`StepReview.tsx:167`, `CampaignExplorer.tsx:189-190`), 8+ emoji ikon ve mor renkler (`#7c3aed`, `#8b5cf6`, `#6d28d9`).

## Orta (P2) & Düşük (P3)
- `chat-utils.ts:51-55`: `.toUpperCase()` yerine `.toLocaleUpperCase("tr-TR")` kullanılmalı (`i → İ`).
- `chat-utils.ts:182-198`: `CANCELLED` → `"İptal edildi"` yerine `"Gönderilemedi"` gösteriliyor; bilinmeyen durumlar sessizce `"Gönderildi"` oluyor.
- `ChatWorkspace.tsx:216-219`: Toast timer temizlenmiyor.
- `ChatWorkspace.tsx:1006`: Kuyruğa alınan şablon için `"Şablon gönderildi."` yazıyor (gerçek durum ayrımı yapılmalı).
- `ChatTemplateSheet.tsx:163`: `if (sending) return;` kilidi eksik; `search` sıfırlanmıyor.
- `CampaignExplorer.tsx:353`, `RecipientsModal.tsx:45-54`: Hata durumunda boş liste gösterip sessiz hata üretiyor.
- Arka plan sekmesinde gereksiz polling (`BulkSendStudio`, `CampaignExplorer`, `KuyrukClient`, `IletisimPanelClient`).
- Erişilebilirlik: `CommDialog`/`ChatDialog` focus trap & body scroll lock yok; `ChatTimeline` reaksiyon popover'ı Escape/dış tıkla kapanmıyor.
- **API Eşleşmesi:** Frontend'in çağırdığı ~85 benzersiz URL'nin tamamı `api_urls.py`'deki 107 rotayla uyumlu (kırık API URL'si yok).

## Kullanılmayan Backend Rotaları (Frontend Tarafından Çağrılmayan)
`ai/suggest-reply/`, `announcements/send/`, `campaigns/preview/`, `campaigns/<id>/confirm/`, `conversations/<id>/notes/<note_id>/`, `recipients/coach-parents/`, `recipients/coach-students/`, `recipients/resolve/`, `templates/<id>/use/`.

## Canlı Tarayıcı Denetimi Bulguları (`320px → 2560px`, Açık & Koyu Tema, Salt Okunur)
- **`/admin/iletisim/sohbetler`:**
  - `0` konsol hatası, `0` HTTP `4xx/5xx`, `1` SSE bağlantısı (`200`).
  - `1024px` (sidebar açık) ve `375px` mobilde sohbet başlığındaki kişi adı tamamen kayboluyor; koyu temada beyaz üstüne beyaz görünmez oluyor.
  - Sol listede hover 3-nokta menü ikonu tarihle çakışıyor; `"Cevap bekleyen"` sekmesi kırpılıyor (`"Cevap bekl..."`).
  - İlk açılışta `conversations` `3×`, `templates` `2×` mükerrer çağrılıyor.
- **`/admin/iletisim/panel`:**
  - `0` konsol hatası, `0` yatay taşma (`320–2560px`).
  - Koyu temada `<h1>` okunaksız, kartlar parlak `#ffffff` kalıyor; `"Kuyruk / hata"` kartında kurumsal dışı mor şerit + başlıkta `💬` emojisi var.
  - `"Kuyruk / hata"` büyük değer `0` iken alt satırda `"15 kuyruk hatası"` yazıyor; koç yanıt süreleri `"19274 dk"` gibi ham dakika gösteriliyor; başarısız nedenlerde İngilizce Meta metinleri sızıyor.
  - `dashboard/` ilk açılışta `3×` çağrılıyor.
- **`/admin/iletisim/toplu-gonder`:**
  - `0` konsol hatası, `0` yatay taşma (`320–2560px`).
  - Koyu temada `<h1>` koyu-üstü-koyu; **9 hazır kitle kartı başlığı ve `"Gönderim geçmişi"` butonu beyaz-üstü-beyaz (görünmez)**.
  - İç içe `<main>` (`mainCount: 2`); Adım 2'de ham `<select>`; `1280×800`'de alt yapışkan çubuk butonları örtüyor; mobilde çift alt çubuk (`320px`/`375px`).
  - `audience/catalog`, `accounts/accessible`, `saved-audiences` `4×` çağrılıyor.
- **`/admin/iletisim/kampanyalar` (`Gönderim Geçmişi`):**
  - Açık temada **`"+ Yeni gönderim"` butonu soluk mavi üstünde beyaz metinle okunaksız** (`320–2560px`).
  - Dar sol sütunda kampanya kartları dikeyde sıkışıp metinler üst üste biniyor (`flex-shrink: 0` eksik).
  - `"Daha fazla filtre"` içinde `2×` ham `<input type="date">` ve `1×` ham `<select>` var.
  - Önizlemede ham WhatsApp markdown yıldızları (`*Sınav Bilgilendirmesi*`) görünüyor.
  - `768×1024`'te 6 KPI kartının 5'i ilk satırda, `0 YANIT` tek başına alt satırda kalıyor.
  - `/admin/iletisim/mesajlar` istemci tarafında `/admin/iletisim/sohbetler`'e yönleniyor (kenar çubuğu `/kampanyalar`'a gidiyor).
- **`/muhasebe/iletisim/sohbetler`:**
  - Koyu tema düğmesi yok; kenar çubuğunda `"Menüyü daralt"` koyu-üstü-koyu; `ACCOUNTING` listesinde bazı sınav/koçluk mesajları da görünüyor (`ClaimService.transfer` geçmiş aktarımı kaynaklı).
- *Not: `kampanyalar` / `muhasebe` geçişinde arka plan yoklamalarında geçici `502 Bad Gateway` gözlemlendi.*
