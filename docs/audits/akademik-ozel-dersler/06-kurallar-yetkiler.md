# 06 — Kurallar, Yaşam Döngüsü ve Yetkilendirme Matrisi

## 1. Gerçekleşen Backend Rol × İşlem Matrisi (`backend_deep_audit.py`)

İzole `test_test_lms_ozel_ders_audit` üzerinde 8 sentetik kullanıcı ile HTTP katmanında ölçülen durum kodları:

| Rol / Kapsam | `GET /meta/` | `GET /programlar/` | `POST /oturumlar/ensure/` | `GET /oturumlar/` | `POST /oturumlar/<id>/durum/` | `GET /hakedis/` | `POST /hakedis/toplu-hesapla/` |
|---|---:|---:|---:|---:|---:|---:|---:|
| `admin` (superuser) | 200 | 200 | 200 | 200 | 200 | 200 | 200 |
| `read` (`ozel_ders.read`) | 200 | 200 | **403** | 200 | **403** | **403** | **403** |
| `write` (`read + write`) | 200 | 200 | 200 | 200 | 200 | **403** | **403** |
| `manage` (`ozel_ders.manage`) | 200 | 200 | 200 | 200 | 200 | 200 | 200 |
| `approve` (`hakedis_approve`) | **403** | **403** | **403** | **403** | **403** | 200 | **403** |
| `muhasebe` (`read+write+manage+approve`) | 200 | 200 | 200 | 200 | 200 | 200 | 200 |
| `wrong_sube` (başka şube) | **403** | **403** | **403** | **403** | **403** | **403** | **403** |
| `none` (yetkisiz) | **403** | **403** | **403** | **403** | **403** | **403** | **403** |

## 2. Backend vs Frontend Yetki Uyumsuzluğu (`OZL2-04`)
- Backend izinleri eksiksiz ve tutarlıdır; reddedilen işlemlerde (`403`) hiçbir DB satırı veya bildirim yan etkisi oluşmaz.
- Ancak frontend bileşenlerinden `BirebirOturumlarClient`, `BirebirTelafiClient`, `PremiumPaketlerClient` ve `OgrenciOzelDersClient` `useAkademikWrite()` kontrolü kullanmadığı için:
  - `ozel_ders.read` yetkili kullanıcı `birebir-ders-oturumlari` ekranını açtığında otomatik olarak `POST /api/ozel-ders/oturumlar/ensure/` isteği atarak `403` alıyor (`ui_full_audit.mjs` kanıtı).
  - Tüm ekleme, durum değiştirme, telafi planlama ve kota düzenleme butonları read-only kullanıcıya aktif (`enabled`) sunuluyor.

## 3. Kayıt Yaşam Döngüsü ve İş Kuralları
- **Program (`ProgramDurumu`):** `AKTIF` / `PASIF` / `TAMAMLANDI`; aktif slot değişikliği yalnızca gelecek/planlı oturumları senkronize eder, geçmiş `ISLENDI` ve `OGRENCI_GELMEDI` kayıtlarına dokunmaz (`test_slot_oturum_sync`).
- **Oturum (`OturumDurumu`):** `PLANLANDI` -> `ISLENDI` / `OGRENCI_GELMEDI` / `OGRETMEN_GELMEDI` / `IPTAL` / `RESMI_TATIL` / `DERS_TATIL`.
  - Gelecek tarihli oturumlara yoklama (`ISLENDI`) girilemez.
  - İlişkili `BirebirHakedis` `ONAYLANDI` veya `BORDOYA_ISLENDI` durumundaysa oturum durumu değiştirilemez (`backend_extra_audit`).
- **Telafi (`TelafiDurumu`):** Yalnız `Telafi Bekleniyor` durumundaki kaynak ders için bir adet aktif telafi oluşturulabilir; çift telafi engellenir (`backend_extra_audit`).
- **Hakediş (`HakedisDurumu`):** `TASLAK` / `INCELEME` -> `ONAYLANDI` -> `BORDOYA_ISLENDI` (`AylikHakedis` bağlantısı).

## 4. Gizlilik ve Entegrasyonlar
- Her API isteği `X-Kurum-Id` ve `X-Sube-Id` bağlamında sorguları sınırlar; çapraz şube erişimi sunucu katmanında bloklanır.
- WhatsApp bildirimleri (`notify_service.py`) yerel test ortamında `COMMUNICATION_ALLOW_STUB_SEND=True` ile izole çalışır ve gerçek dış mesaj atmaz.
