# 05 — Veritabanı Denetim Raporu (`Tanımlar`)

- **Motor:** PostgreSQL `17.10` (`aarch64-unknown-linux-musl`), `PG_TIMEZONE=UTC` (Django `TIME_ZONE=Europe/Istanbul`, `USE_TZ=True`).
- **Migration durumu:** Canlı dev DB'de `olcme_degerlendirme` → **`0056_archive_legacy_optik_form`** `[X]` (`olcme_degerlendirme_optikform_archive` ve `olcme_degerlendirme_optikformalani_archive` doğrulandı).

## Tablo Satır Sayıları (PII'siz, Docker Dev DB)
| Tablo | Satır | İndeks | Not |
|---|---:|---:|---|
| `olcme_degerlendirme_subject` | 16 | 3 | Unique `code` |
| `olcme_degerlendirme_topic` | 1.214 | 6 | `(subject_id, order)`, `(subject_id, program)` |
| `olcme_degerlendirme_outcome` | 8.131 | 4 | `(topic_id, is_active)`, `code` |
| `olcme_degerlendirme_suboutcome` | 16.684 | 4 | `(outcome_id, is_active)`, `code` |
| `olcme_degerlendirme_olcmepuanayar` | 1 | 2 | Unique `kurum_id` |
| `olcme_degerlendirme_olcmekatsayiseti` | 21 | 3 | Unique `(kurum_id, year, kind)` |
| `olcme_degerlendirme_olcmeseviyeoturumayar` | 9 | 4 | Unique `(sube_id, sinif_seviyesi_id)` |
| `olcme_degerlendirme_olcmeogrencioturumtercihi` | 14 | 5 | Unique `(sube_id, egitim_yili_id, ogrenci_id)` |
| `olcme_degerlendirme_denemesalon` | 4 | — | Unique case-sensitive `(sube_id, name)` (view `iexact`!) |
| `olcme_degerlendirme_optikdairesablon` | 2 | — | `yazici_profili_id` `SET_NULL` |
| `olcme_degerlendirme_optikyaziciprofili` | 2 | — | Partial unique `(kurum_id) WHERE varsayilan` |
| `olcme_degerlendirme_optikform` / `alan` | **0 / 0** | 3 / 3 | **Ölü legacy tablolar** (şema silinmedi) |
| `olcme_degerlendirme_optikokumaoturumu` / `sayfa` / `kaynak` | **0 / 0 / 0** | 3 / 4 / 2 | Unique `(oturum_id, sequence)` |
| `olcme_degerlendirme_omrtarama*` | **0 / 0 / 0** | — | Ayrı sınav içi OMR tabloları |

## Incoming FK & Silme Davranışı (Django ORM)
- `mobile_identity.IslenenKonu.topic` → `olcme_degerlendirme_topic` (`PROTECT`)
- `mobile_identity.IslenenKazanim.outcome` → `olcme_degerlendirme_outcome` (`PROTECT`)
- `mobile_identity.DersSubjectLink.topic` → `olcme_degerlendirme_topic` (`CASCADE`)
- `olcme_degerlendirme.ExamSection.subject` → `Subject` (`SET_NULL`)
- `olcme_degerlendirme.AnswerKeyItem.{outcome,sub_outcome}` → `Outcome`/`SubOutcome` (`SET_NULL`)
- `olcme_degerlendirme.OmrTaramaOturumu.sablon` & `OptikOkumaOturumu.sablon` → `OptikDaireSablon` (`PROTECT`)
- `olcme_degerlendirme.OptikDaireSablon.yazici_profili` → `OptikYaziciProfili` (`SET_NULL`)

## Tespitler
- **Şema farkı:** Yok (0 migration drift).
- **Artık / Ölü tablolar:** `olcme_degerlendirme_optikform` (0 satır) ve `olcme_degerlendirme_optikformalani` (0 satır) — geri alınabilir `0056_archive_legacy_optik_form.py` ile `*_archive` adına taşındı ve **canlı dev DB'de `[X]` doğrulandı** (`test_olcme_optik_form` & `test_olcme_daire_dizisi` geçti).
- **Kısıt tutarsızlığı:** `unique_deneme_salon_name` DB'de case-sensitive iken view `name__iexact` kontrol ediyor (`deneme_salonlari` eş zamanlı yarışta 500 `IntegrityError` üretebilir).
- **Bütünlük riski:** `Subject`/`Topic`/`Outcome` silme uç noktalarında `ProtectedError` (500) ve sessiz `AnswerKeyItem` `SET_NULL` riski mevcut. `OlcmeKatsayiSeti.coefficients` JSON sütununda `_base` DB düzeyinde veya API'de zorunlu değil.
- **İndeksler:** Temel filtre indeksleri mevcut (`0055` sonrası `olcme_out_topic_act_idx` ve `olcme_subout_out_act_idx` dahil). Round-7'de yalnız `0056_archive_legacy_optik_form.py` eklendi.
