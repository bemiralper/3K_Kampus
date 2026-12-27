-- Lokal Docker DB'yi sunucu yedeği (20260710_102855) ile hizala
BEGIN;

-- Yanlış / fazla şube kaydını kaldır
DELETE FROM sube WHERE id = 5;

-- Şube 1: 3K Kampüs (kurum_id=2)
UPDATE sube SET
  ad = '3K Kampüs',
  kod = 'S001',
  kurum_id = 2,
  resmi_ad = 'Özel 3K Kampüs Özel Öğretim Kursu',
  ticari_unvan = 'Özgün Sınav Öğretim Eğitim A.Ş.',
  created_at = '2026-07-04 21:53:37.880153+00',
  updated_at = '2026-07-04 21:53:37.881411+00'
WHERE id = 1;

-- Şube 2: 3K Keşif (şube 1 şablonundan)
INSERT INTO sube (
  id, ad, kod, adres, telefon, aktif_mi, created_at, updated_at, kurum_id,
  eposta, kurs_muduru, kurs_muduru_telefon, resmi_ad, ticaret_sicil_no,
  ticari_unvan, vergi_dairesi, vergi_no, web_adresi,
  gorunen_ad, slogan, login_arkaplan_rengi, login_arkaplan_rengi_2, tema_rengi
)
SELECT
  2, '3K Keşif', 'S002', s.adres, s.telefon, true,
  '2026-07-04 21:54:16.194667+00'::timestamptz,
  '2026-07-04 21:54:16.196509+00'::timestamptz,
  2, s.eposta, s.kurs_muduru, s.kurs_muduru_telefon,
  '3K Keşif Özel Öğretim Kursu', s.ticaret_sicil_no,
  'Özgün Sınav Öğretim Eğitim A.Ş.', s.vergi_dairesi, s.vergi_no, s.web_adresi,
  s.gorunen_ad, s.slogan, s.login_arkaplan_rengi, s.login_arkaplan_rengi_2, s.tema_rengi
FROM sube s
WHERE s.id = 1
ON CONFLICT (id) DO UPDATE SET
  ad = EXCLUDED.ad,
  kod = EXCLUDED.kod,
  kurum_id = EXCLUDED.kurum_id,
  resmi_ad = EXCLUDED.resmi_ad,
  ticari_unvan = EXCLUDED.ticari_unvan,
  updated_at = EXCLUDED.updated_at;

SELECT setval(
  pg_get_serial_sequence('sube', 'id'),
  GREATEST((SELECT COALESCE(MAX(id), 1) FROM sube), 2)
);

-- Kurum (id=2) — sunucu yedeği
INSERT INTO kurum (
  id, ad, kod, telefon_sabit, telefon_cep, yetkili_ad_soyad, vergi_no, vergi_dairesi,
  adres, aktif_mi, created_at, updated_at, gorunen_ad, slogan, favicon,
  login_arkaplan_rengi, login_arkaplan_rengi_2, tema_rengi
) VALUES (
  2, '3K Kampüs', '001', '04422331234', '05402331234', 'Taner Alper',
  '6920374763', 'Kazım Karabekir',
  'Lalapaşa Mah. İslam Hoca Sok. Ömer Erturan İş Merkezi No:5/3', true,
  '2026-07-04 21:48:04.174382+00', '2026-07-05 22:46:05.184123+00',
  '3K Kampüs', 'Yeni Nesil Eğitim Merkezi', 'kurum_branding/2/favicon.png',
  '#1e3a5f', '#2d5a87', '#0262a7'
)
ON CONFLICT (id) DO UPDATE SET
  ad = EXCLUDED.ad,
  kod = EXCLUDED.kod,
  gorunen_ad = EXCLUDED.gorunen_ad,
  slogan = EXCLUDED.slogan,
  favicon = EXCLUDED.favicon,
  updated_at = EXCLUDED.updated_at;

SELECT setval(
  pg_get_serial_sequence('kurum', 'id'),
  GREATEST((SELECT COALESCE(MAX(id), 1) FROM kurum), 2)
);

-- Kullanıcılar (sunucu yedeği — admin şifresi dahil)
INSERT INTO auth_user (
  id, password, last_login, is_superuser, username, first_name, last_name,
  email, is_staff, is_active, date_joined
) VALUES
(
  2,
  'pbkdf2_sha256$600000$6tdxFR6hkZA8MBH8DVcdoy$+jaEIfQq6kfG9N+Xu+Hn3BYrrL/WZEdfcGQSiaFGjPA=',
  '2026-07-10 09:31:45.779085+00', false, 'tb_korkmaz@hotmail.com', 'Tuba', 'Korkmaz',
  'tb_korkmaz@hotmail.com', false, true, '2026-07-04 22:21:12.248744+00'
),
(
  3,
  'pbkdf2_sha256$600000$HTcZYhyGrWocXiNAvmOwYu$oF1/1rNlqcHv0V0MymDHo2VLVNojeLEqLXc03R2mrW8=',
  NULL, false, 'mstf.44.kck@gmail.com', 'Mustafa', 'Koçak',
  'mstf.44.kck@gmail.com', false, true, '2026-07-06 00:54:42.200893+00'
)
ON CONFLICT (id) DO UPDATE SET
  password = EXCLUDED.password,
  last_login = EXCLUDED.last_login,
  username = EXCLUDED.username,
  first_name = EXCLUDED.first_name,
  last_name = EXCLUDED.last_name,
  email = EXCLUDED.email,
  is_active = EXCLUDED.is_active;

UPDATE auth_user SET
  password = 'pbkdf2_sha256$600000$izcR5E3DKPlU3q1EWOtLMx$Z10K47U6XQhwWRxNZu8Gz94wxeyiZyAEEI1q0wODDtU=',
  last_login = '2026-07-10 10:23:12.937481+00',
  first_name = 'Taner',
  last_name = 'Alper',
  is_superuser = true,
  is_staff = true,
  is_active = true
WHERE id = 1;

COMMIT;
