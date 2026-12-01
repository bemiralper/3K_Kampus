"""
Taksit Service
Taksit planı oluşturma, güncelleme, yeniden hesaplama

Integer-Only: Tüm parasal hesaplamalar tam sayı aritmetiğiyle yapılır.
Decimal KULLANILMAZ.
"""
from dateutil.relativedelta import relativedelta

from apps.odeme_takip.domain.models import Taksit, SozlesmeGecmisi
from apps.odeme_takip.domain.enums import TaksitDurum, TaksitPeriyodu, GecmisIslemTuru
from apps.odeme_takip.infrastructure.repositories.taksit_repository import TaksitRepository


class TaksitService:

    def __init__(self):
        self.repo = TaksitRepository()

    @staticmethod
    def _installment_count_for_equal_plan(taksit_sayisi, pesinat=0):
        """UI ile uyum: taksit_sayisi peşinat dahil toplam satır sayısı."""
        count = max(1, int(taksit_sayisi or 1))
        if int(pesinat or 0) > 0:
            return max(1, count - 1)
        return count

    @staticmethod
    def _split_equal_amounts(net, count):
        """Frontend buildEqualTaksitRows ile uyumlu — 100 TL aşağı yuvarlama."""
        net = int(net)
        count = int(count)
        if count <= 0:
            return []
        if count == 1:
            return [net]
        base = (net // count // 100) * 100
        last = net - base * (count - 1)
        return [last if i == count - 1 else base for i in range(count)]

    # ─── SORGULAR ────────────────────────
    def get_vadesi_gecenler(self, kurum_id=None, sube_id=None, egitim_yili_id=None):
        """Vadesi geçmiş taksitler — repository / overdue.py."""
        return self.repo.get_vadesi_gecenler(
            kurum_id=kurum_id,
            sube_id=sube_id,
            egitim_yili_id=egitim_yili_id,
        )

    def get_vadesi_gelecekler(self, kurum_id=None, sube_id=None, egitim_yili_id=None, baslangic=None, bitis=None, arama=''):
        """Vadesi gelecek (yaklaşan) taksitler — Bugün/Yarın/Bu Hafta/Bu Ay."""
        return self.repo.get_vadesi_gelecekler(
            kurum_id=kurum_id,
            sube_id=sube_id,
            egitim_yili_id=egitim_yili_id,
            baslangic=baslangic,
            bitis=bitis,
            arama=arama,
        )

    def get_by_sozlesme(self, sozlesme_id):
        """Sözleşmeye ait tüm taksitleri getir"""
        return Taksit.objects.filter(
            sozlesme_id=sozlesme_id
        ).order_by('taksit_no')

    # ─── TAKSİT PLANI OLUŞTUR ────────────
    def _preview_equal_rows(self, sozlesme, taksit_sayisi, ilk_odeme_tarihi, periyot='aylik', pesinat=0):
        """Eşit plan satırlarını kaydetmeden üretir."""
        if isinstance(ilk_odeme_tarihi, str):
            from datetime import date as _date
            ilk_odeme_tarihi = _date.fromisoformat(ilk_odeme_tarihi[:10])

        net = int(sozlesme.net_tutar)
        pesinat = int(pesinat or 0)
        rows = []
        if pesinat > 0:
            rows.append({'tutar': pesinat, 'vade_tarihi': ilk_odeme_tarihi})
            net -= pesinat
        count = self._installment_count_for_equal_plan(taksit_sayisi, pesinat)
        for i, tutar in enumerate(self._split_equal_amounts(max(net, 0), count)):
            rows.append({
                'tutar': tutar,
                'vade_tarihi': self._hesapla_vade(
                    ilk_odeme_tarihi, i, periyot, has_pesinat=(pesinat > 0),
                ),
            })
        return rows

    def create_plan(self, sozlesme, taksit_sayisi, ilk_odeme_tarihi, periyot='aylik', pesinat=0):
        """
        Taksit planı oluştur — Integer-Only.
        pesinat: İlk taksit olarak peşin alınacak tutar (TL).
        """
        # String tarihi date objesine çevir
        if isinstance(ilk_odeme_tarihi, str):
            from datetime import date as _date
            ilk_odeme_tarihi = _date.fromisoformat(ilk_odeme_tarihi)

        net = sozlesme.net_tutar
        pesinat = int(pesinat)

        # Eğer peşinat varsa ilk taksit olarak ekle
        taksit_no = 1
        if pesinat > 0:
            Taksit.objects.create(
                sozlesme=sozlesme,
                taksit_no=taksit_no,
                vade_tarihi=ilk_odeme_tarihi,
                tutar=pesinat,
                odenen_tutar=0,
                kalan_tutar=pesinat,
                durum=TaksitDurum.BEKLEMEDE,
            )
            taksit_no += 1
            net -= pesinat

        # Kalan tutarı eşit taksitlere böl (100 TL yuvarlama — frontend önizleme ile uyumlu)
        installment_count = self._installment_count_for_equal_plan(taksit_sayisi, pesinat)
        amounts = self._split_equal_amounts(net, installment_count)

        for i, tutar in enumerate(amounts):
            vade = self._hesapla_vade(ilk_odeme_tarihi, i, periyot, has_pesinat=(pesinat > 0))

            Taksit.objects.create(
                sozlesme=sozlesme,
                taksit_no=taksit_no + i,
                vade_tarihi=vade,
                tutar=tutar,
                odenen_tutar=0,
                kalan_tutar=tutar,
                durum=TaksitDurum.BEKLEMEDE,
            )

    # ─── MANUEL TAKSİT PLANI ─────────────
    def create_manual_plan(self, sozlesme, taksitler):
        """
        Kullanıcının manuel belirlediği taksit planı.
        taksitler: [{'tutar': 1000, 'vade_tarihi': '2025-02-01'}, ...]
        """
        # Mevcut taksitleri temizle
        Taksit.objects.filter(sozlesme=sozlesme).delete()

        toplam = 0
        for i, t in enumerate(taksitler, 1):
            tutar = int(t['tutar'])
            toplam += tutar
            Taksit.objects.create(
                sozlesme=sozlesme,
                taksit_no=i,
                vade_tarihi=t['vade_tarihi'],
                tutar=tutar,
                odenen_tutar=0,
                kalan_tutar=tutar,
                durum=TaksitDurum.BEKLEMEDE,
                odeme_yontemi_id=t.get('odeme_yontemi_id') or None,
            )

        # Toplam kontrolü (±1 TL tolerans)
        net = sozlesme.net_tutar
        if abs(toplam - net) > 1:
            raise ValueError(
                f'Taksit toplamı ({toplam} TL) sözleşme net tutarıyla ({net} TL) uyuşmuyor'
            )

    def apply_plan_preserving_paid(self, sozlesme, taksitler):
        """Ödemesi olan sözleşmede kullanıcının taksit planını yazar.

        Kasa tahsilatı silinmez. Taksit yüzü ödenenin altına inerse fazla tutar
        sonraki taksitlere yazılır. Örnek: 25.000 ₺ tahsil, yeni taksit 15.000 ₺
        ise 15.000 ₺ bu taksitte kalır, 10.000 ₺ sonraki taksite geçer.
        """
        from collections import defaultdict
        from datetime import date as date_cls

        from django.db.models.deletion import ProtectedError

        from apps.odeme_takip.domain.enums import TahsilatDurum, TahsilatTuru
        from apps.odeme_takip.domain.models import Tahsilat, TahsilatDagitim

        rows = []
        for raw in taksitler or []:
            tutar = int(round(float(raw['tutar'])))
            vade = raw['vade_tarihi']
            if isinstance(vade, str):
                vade = date_cls.fromisoformat(vade[:10])
            rows.append({
                'tutar': tutar,
                'vade_tarihi': vade,
                'odeme_yontemi_id': raw.get('odeme_yontemi_id') or None,
            })
        if not rows:
            raise ValueError('Taksit listesi boş')

        toplam = sum(row['tutar'] for row in rows)
        net = int(sozlesme.net_tutar)
        if abs(toplam - net) > 1:
            raise ValueError(
                f'Taksit toplamı ({toplam} TL) sözleşme net tutarıyla ({net} TL) uyuşmuyor'
            )

        existing = list(
            Taksit.objects.filter(sozlesme=sozlesme).order_by('taksit_no', 'id')
        )
        slices_by_index = {}
        for index, taksit in enumerate(existing):
            dags = list(
                TahsilatDagitim.objects.filter(
                    taksit=taksit,
                    tahsilat__durum=TahsilatDurum.AKTIF,
                ).exclude(
                    tahsilat__tahsilat_turu=TahsilatTuru.IADE,
                ).order_by('id')
            )
            if dags:
                slices_by_index[index] = [(d.tahsilat_id, int(d.tutar)) for d in dags]
                continue
            legacy = Tahsilat.objects.filter(
                taksit=taksit,
                durum=TahsilatDurum.AKTIF,
            ).exclude(
                tahsilat_turu=TahsilatTuru.IADE,
            ).order_by('id')
            slices_by_index[index] = [(th.id, int(th.tutar)) for th in legacy]

        assignments = [[] for _ in rows]
        carry = []
        for index, row in enumerate(rows):
            bucket = carry + slices_by_index.get(index, [])
            carry = []
            room = int(row['tutar'])
            for tahsilat_id, amount in bucket:
                amount = int(amount)
                if amount <= 0:
                    continue
                if room <= 0:
                    carry.append((tahsilat_id, amount))
                    continue
                take = min(room, amount)
                assignments[index].append((tahsilat_id, take))
                room -= take
                if amount > take:
                    carry.append((tahsilat_id, amount - take))

        extra = []
        for index, slices in slices_by_index.items():
            if index >= len(rows):
                extra.extend(slices)
        for tahsilat_id, amount in extra:
            left = int(amount)
            for index in range(len(rows) - 1, -1, -1):
                if left <= 0:
                    break
                used = sum(part for _, part in assignments[index])
                room = int(rows[index]['tutar']) - used
                if room <= 0:
                    continue
                take = min(room, left)
                assignments[index].append((tahsilat_id, take))
                left -= take
            if left > 0:
                carry.append((tahsilat_id, left))

        fazla = sum(int(amount) for _, amount in carry)
        if fazla > 0:
            raise ValueError(
                f'Alınan ödeme yeni taksit planına sığmıyor ({fazla} TL fazla). '
                'Taksit tutarlarını artırın veya fazla tahsilatı iptal edin.'
            )

        TahsilatDagitim.objects.filter(tahsilat__sozlesme=sozlesme).delete()
        Tahsilat.objects.filter(sozlesme=sozlesme).update(taksit=None)

        for index, taksit in enumerate(existing):
            taksit.taksit_no = 1000 + index
            taksit.save(update_fields=['taksit_no', 'updated_at'])

        kept = []
        for index, row in enumerate(rows):
            if index < len(existing):
                taksit = existing[index]
                taksit.taksit_no = index + 1
                taksit.tutar = row['tutar']
                taksit.vade_tarihi = row['vade_tarihi']
                taksit.odenen_tutar = 0
                taksit.kalan_tutar = row['tutar']
                taksit.durum = TaksitDurum.BEKLEMEDE
                taksit.odeme_tarihi = None
                if row['odeme_yontemi_id']:
                    taksit.odeme_yontemi_id = row['odeme_yontemi_id']
                taksit.save()
                kept.append(taksit)
            else:
                kept.append(Taksit.objects.create(
                    sozlesme=sozlesme,
                    taksit_no=index + 1,
                    vade_tarihi=row['vade_tarihi'],
                    tutar=row['tutar'],
                    odenen_tutar=0,
                    kalan_tutar=row['tutar'],
                    durum=TaksitDurum.BEKLEMEDE,
                    odeme_yontemi_id=row['odeme_yontemi_id'] or None,
                ))

        extra_ids = [taksit.id for taksit in existing[len(rows):]]
        if extra_ids:
            try:
                Taksit.objects.filter(id__in=extra_ids).delete()
            except ProtectedError as exc:
                raise ValueError(
                    'Ödemesi olan bir taksit silinemedi. Fazla tahsilat sonraki taksitlere yazılamadı.'
                ) from exc

        first_taksit = {}
        for index, taksit in enumerate(kept):
            merged = defaultdict(int)
            for tahsilat_id, amount in assignments[index]:
                merged[tahsilat_id] += int(amount)
            for tahsilat_id, amount in merged.items():
                if amount <= 0:
                    continue
                TahsilatDagitim.objects.create(
                    tahsilat_id=tahsilat_id,
                    taksit=taksit,
                    tutar=amount,
                )
                first_taksit.setdefault(tahsilat_id, taksit)

        for tahsilat_id, taksit in first_taksit.items():
            Tahsilat.objects.filter(id=tahsilat_id).update(taksit=taksit)

        for taksit in kept:
            taksit.bakiye_guncelle()
            taksit.save()

    # ─── YÜZDE BAZLI TAKSİT PLANI ────────
    def create_percentage_plan(self, sozlesme, yuzde_listesi, tarih_listesi):
        """
        Yüzde bazlı taksit planı.
        yuzde_listesi: [30, 30, 40]  — toplam %100 olmalı
        tarih_listesi: ['2025-02-01', '2025-03-01', '2025-04-01']
        """
        Taksit.objects.filter(sozlesme=sozlesme).delete()

        net = sozlesme.net_tutar
        toplam = 0

        for i, (yuzde, tarih) in enumerate(zip(yuzde_listesi, tarih_listesi), 1):
            if i < len(yuzde_listesi):
                tutar = round(net * yuzde / 100)
            else:
                tutar = net - toplam  # Son taksit: kalanı al
            toplam += tutar

            Taksit.objects.create(
                sozlesme=sozlesme,
                taksit_no=i,
                vade_tarihi=tarih,
                tutar=tutar,
                odenen_tutar=0,
                kalan_tutar=tutar,
                durum=TaksitDurum.BEKLEMEDE,
            )

    def _payment_locked_taksits(self, sozlesme):
        """Tahsilatı olan veya ödenmiş/kısmi taksitler. Silinmez."""
        from django.db.models import Q

        from apps.odeme_takip.domain.enums import TahsilatDurum
        from apps.odeme_takip.domain.models import Tahsilat

        linked_ids = Tahsilat.objects.filter(
            sozlesme=sozlesme,
            taksit__isnull=False,
        ).exclude(
            durum=TahsilatDurum.IPTAL_EDILDI,
        ).values_list('taksit_id', flat=True)
        locked_qs = Taksit.objects.filter(sozlesme=sozlesme).filter(
            Q(id__in=linked_ids)
            | Q(durum__in=[TaksitDurum.ODENDI, TaksitDurum.KISMI_ODENDI])
            | Q(odenen_tutar__gt=0)
        ).order_by('taksit_no', 'id')
        locked = []
        seen = set()
        for taksit in locked_qs:
            if taksit.id in seen:
                continue
            seen.add(taksit.id)
            locked.append(taksit)
        return locked

    def _delete_unlocked_taksits(self, sozlesme, locked):
        from django.db.models.deletion import ProtectedError

        qs = Taksit.objects.filter(sozlesme=sozlesme)
        if locked:
            qs = qs.exclude(id__in=[taksit.id for taksit in locked])
        try:
            qs.delete()
        except ProtectedError as exc:
            raise ValueError(
                'Ödemesi olan bir taksit silinemedi. Ödenmiş satırlar planda kalmalı.'
            ) from exc

    def _remaining_debt(self, sozlesme, locked):
        """Net tutardan tahsil edilmiş kısmı düşer. Taksit yüzü değil, ödenen tutar."""
        odenen = sum(int(taksit.odenen_tutar or 0) for taksit in locked)
        return int(sozlesme.net_tutar) - odenen

    def replace_unpaid_plan(self, sozlesme, taksitler):
        """Ödenmiş taksitleri bırakır; bekleyenleri verilen satırlarla değiştirir.

        Satırlar kalan borca eşittir, ödenmiş taksiti içermez.
        """
        from datetime import date as date_cls

        rows = []
        for raw in taksitler or []:
            vade = raw['vade_tarihi']
            if isinstance(vade, str):
                vade = date_cls.fromisoformat(vade[:10])
            rows.append({
                'tutar': int(round(float(raw['tutar']))),
                'vade_tarihi': vade,
                'odeme_yontemi_id': raw.get('odeme_yontemi_id') or None,
            })
        if not rows:
            raise ValueError('Taksit listesi boş')

        locked = self._payment_locked_taksits(sozlesme)
        kalan = self._remaining_debt(sozlesme, locked)
        toplam = sum(row['tutar'] for row in rows)
        if abs(toplam - kalan) > 1:
            raise ValueError(
                f'Kalan plan toplamı ({toplam} TL) kalan borçla ({kalan} TL) uyuşmuyor. '
                'Ödenmiş taksit bu listeye yazılmaz.'
            )

        self._delete_unlocked_taksits(sozlesme, locked)
        son_no = max((taksit.taksit_no for taksit in locked), default=0)
        for offset, row in enumerate(rows):
            Taksit.objects.create(
                sozlesme=sozlesme,
                taksit_no=son_no + 1 + offset,
                vade_tarihi=row['vade_tarihi'],
                tutar=row['tutar'],
                odenen_tutar=0,
                kalan_tutar=row['tutar'],
                durum=TaksitDurum.BEKLEMEDE,
                odeme_yontemi_id=row['odeme_yontemi_id'] or None,
            )

    # ─── KALAN TUTAR İÇİN YENİ PLAN ─────
    def create_remaining_plan(self, sozlesme, taksit_sayisi, ilk_odeme_tarihi, periyot='aylik'):
        """
        Aktif sözleşmelerde: ödenmemiş kalan tutarı yeni taksitlere böl.
        Mevcut ödenmiş/kısmi taksitler korunur.
        taksit_sayisi, ödenmişlerin üstüne eklenecek yeni satır sayısıdır.
        """
        locked = self._payment_locked_taksits(sozlesme)
        self._delete_unlocked_taksits(sozlesme, locked)

        kalan_borc = self._remaining_debt(sozlesme, locked)
        if kalan_borc <= 0:
            return

        son_no = max((taksit.taksit_no for taksit in locked), default=0)
        installment_count = max(1, int(taksit_sayisi or 1))
        amounts = self._split_equal_amounts(kalan_borc, installment_count)

        for i, tutar in enumerate(amounts):
            vade = self._hesapla_vade(ilk_odeme_tarihi, i, periyot)
            Taksit.objects.create(
                sozlesme=sozlesme,
                taksit_no=son_no + 1 + i,
                vade_tarihi=vade,
                tutar=tutar,
                odenen_tutar=0,
                kalan_tutar=tutar,
                durum=TaksitDurum.BEKLEMEDE,
            )

    # ─── TAKSİT PLANINI YENİDEN OLUŞTUR ──
    def recreate_plan(self, sozlesme, taksit_sayisi, ilk_odeme_tarihi, periyot='aylik', pesinat=0):
        """Mevcut planı sil, yeniden oluştur (sadece taslak sözleşmeler)"""
        Taksit.objects.filter(sozlesme=sozlesme).delete()
        self.create_plan(sozlesme, taksit_sayisi, ilk_odeme_tarihi, periyot, pesinat)

    # ─── AKILLI YENİDEN OLUŞTURMA ────────
    def smart_recreate(self, sozlesme, yontem='esit', taksit_sayisi=None,
                       ilk_odeme_tarihi=None, periyot='aylik', pesinat=0,
                       manuel_taksitler=None, yuzde_listesi=None,
                       taksit_odeme_yontemleri=None):
        """
        Yönteme göre farklı plan oluşturma stratejileri:
        - 'esit':    Eşit taksit
        - 'manuel':  Manuel tutar/tarih
        - 'yuzde':       Yüzde bazlı
        - 'kalani_bol':  Ödenmiş taksitleri koruyup kalan bakiyeyi böl
        Returns: (taksitler, None) veya (None, {'error': ...})
        """
        try:
            ilk_tarih = ilk_odeme_tarihi or sozlesme.ilk_odeme_tarihi or sozlesme.baslangic_tarihi

            if yontem == 'esit':
                if self._payment_locked_taksits(sozlesme):
                    self.apply_plan_preserving_paid(
                        sozlesme,
                        self._preview_equal_rows(
                            sozlesme,
                            taksit_sayisi or sozlesme.taksit_sayisi,
                            ilk_tarih,
                            periyot or sozlesme.taksit_periyodu,
                            pesinat,
                        ),
                    )
                else:
                    self.recreate_plan(
                        sozlesme=sozlesme,
                        taksit_sayisi=taksit_sayisi or sozlesme.taksit_sayisi,
                        ilk_odeme_tarihi=ilk_tarih,
                        periyot=periyot or sozlesme.taksit_periyodu,
                        pesinat=pesinat,
                    )
            elif yontem == 'manuel':
                if not manuel_taksitler:
                    return None, {'error': 'Manuel taksit listesi boş'}
                if self._payment_locked_taksits(sozlesme):
                    self.apply_plan_preserving_paid(sozlesme, manuel_taksitler)
                else:
                    self.create_manual_plan(sozlesme, manuel_taksitler)
            elif yontem == 'yuzde':
                if not yuzde_listesi:
                    return None, {'error': 'Yüzde listesi boş'}
                if self._payment_locked_taksits(sozlesme):
                    return None, {
                        'error': 'Ödemesi olan sözleşmede yüzde planı uygulanamaz. '
                                 'Taksit tutarlarını satır satır (manuel) güncelleyin.',
                    }
                # Yüzde bazlı: tarih listesini oluştur
                tarih_listesi = []
                for i in range(len(yuzde_listesi)):
                    vade = self._hesapla_vade(ilk_tarih, i, periyot)
                    tarih_listesi.append(vade)
                self.create_percentage_plan(sozlesme, yuzde_listesi, tarih_listesi)
            elif yontem == 'kalani_bol':
                if manuel_taksitler:
                    self.replace_unpaid_plan(sozlesme, manuel_taksitler)
                else:
                    if not ilk_tarih:
                        return None, {'error': 'İlk vade tarihi zorunludur'}
                    self.create_remaining_plan(
                        sozlesme=sozlesme,
                        taksit_sayisi=taksit_sayisi or sozlesme.taksit_sayisi or 1,
                        ilk_odeme_tarihi=ilk_tarih,
                        periyot=periyot or sozlesme.taksit_periyodu,
                    )
            else:
                return None, {'error': f'Geçersiz taksit yöntemi: {yontem}'}

            from apps.odeme_takip.domain.enums import OdemeTuru
            if sozlesme.odeme_turu != OdemeTuru.CEK_SENET:
                self._apply_contract_odeme_yontemi_to_taksits(sozlesme)
            self._apply_taksit_odeme_yontemleri(
                sozlesme, yontem, manuel_taksitler, taksit_odeme_yontemleri,
            )
            self._sync_cek_senet_plan(sozlesme)
            taksitler = list(Taksit.objects.filter(sozlesme=sozlesme).order_by('taksit_no'))
            return taksitler, None

        except ValueError as e:
            return None, {'error': str(e)}
        except Exception as e:
            return None, {'error': f'Taksit planı oluşturulamadı: {str(e)}'}

    # ─── TEK TAKSİT GÜNCELLE ─────────────
    def update_taksit(self, taksit_id, data, user=None):
        """Tek bir taksitin tutarını veya vadesini güncelle"""
        try:
            taksit = Taksit.objects.get(id=taksit_id)
        except Taksit.DoesNotExist:
            return None, {'error': 'Taksit bulunamadı'}

        if taksit.durum == TaksitDurum.ODENDI:
            return None, {'error': 'Ödenmiş taksit değiştirilemez'}

        if 'tutar' in data:
            yeni_tutar = int(data['tutar'])
            taksit.tutar = yeni_tutar
            taksit.kalan_tutar = yeni_tutar - taksit.odenen_tutar

        if 'vade_tarihi' in data:
            taksit.vade_tarihi = data['vade_tarihi']

        if 'odeme_yontemi_id' in data:
            taksit.odeme_yontemi_id = data['odeme_yontemi_id'] or None

        taksit.save()
        if 'odeme_yontemi_id' in data:
            from apps.finans.application.cek_senet.cek_senet_service import CekSenetService
            CekSenetService().sync_sozlesme_plan(taksit.sozlesme)
        return taksit, None

    # ─── VADE HESAPLAMA ──────────────────
    @staticmethod
    def _month_offset_date(anchor, month_offset: int):
        """Seçilen günü koruyarak ay ekler; ayda yoksa bir gün öncesini alır."""
        from calendar import monthrange
        from datetime import date as date_cls

        if isinstance(anchor, str):
            anchor = date_cls.fromisoformat(anchor)

        anchor_day = anchor.day
        total = (anchor.month - 1) + month_offset
        year = anchor.year + total // 12
        month = total % 12 + 1
        last_day = monthrange(year, month)[1]
        day = anchor_day if anchor_day <= last_day else min(anchor_day - 1, last_day)
        return date_cls(year, month, day)

    def _hesapla_vade(self, baslangic, index, periyot, has_pesinat=False):
        """Periyoda göre vade tarihi hesapla — her ay seçilen gün korunur."""
        if isinstance(baslangic, str):
            from datetime import date as _date
            baslangic = _date.fromisoformat(baslangic)

        offset = index + (1 if has_pesinat else 0)

        if periyot == TaksitPeriyodu.IKI_AYLIK:
            return self._month_offset_date(baslangic, offset * 2)
        if periyot == TaksitPeriyodu.UC_AYLIK:
            return self._month_offset_date(baslangic, offset * 3)
        return self._month_offset_date(baslangic, offset)

    def _apply_contract_odeme_yontemi_to_taksits(self, sozlesme):
        """Peşin/taksitli sözleşmede yöntemi boş taksitlere sözleşme yöntemini yazar.

        Satırda seçilmiş yöntem (örneğin taksitli planda tek çek) korunur.
        """
        from apps.odeme_takip.domain.enums import OdemeTuru
        if sozlesme.odeme_turu == OdemeTuru.CEK_SENET:
            return
        if sozlesme.odeme_yontemi_id:
            Taksit.objects.filter(
                sozlesme=sozlesme,
                odeme_yontemi_id__isnull=True,
            ).update(odeme_yontemi_id=sozlesme.odeme_yontemi_id)

    def _apply_taksit_odeme_yontemleri(
        self,
        sozlesme,
        yontem,
        manuel_taksitler,
        taksit_odeme_yontemleri,
    ):
        """Plan sonrası taksit başına ödeme yöntemi ata."""
        if manuel_taksitler and yontem in ('manuel', 'kalani_bol'):
            taksitler = list(
                Taksit.objects.filter(sozlesme=sozlesme).order_by('taksit_no', 'id')
            )
            if yontem == 'kalani_bol':
                targets = [
                    t for t in taksitler
                    if t.durum not in (TaksitDurum.ODENDI, TaksitDurum.KISMI_ODENDI)
                    and not (t.odenen_tutar and t.odenen_tutar > 0)
                ]
            else:
                targets = taksitler
            for i, row in enumerate(manuel_taksitler):
                if i >= len(targets):
                    break
                oy_id = row.get('odeme_yontemi_id')
                if oy_id:
                    targets[i].odeme_yontemi_id = oy_id
                    targets[i].save(update_fields=['odeme_yontemi_id'])
            return

        if not taksit_odeme_yontemleri:
            return

        for item in taksit_odeme_yontemleri:
            taksit_no = item.get('taksit_no')
            oy_id = item.get('odeme_yontemi_id')
            if not taksit_no or not oy_id:
                continue
            Taksit.objects.filter(sozlesme=sozlesme, taksit_no=taksit_no).update(
                odeme_yontemi_id=oy_id,
            )

    def _sync_cek_senet_plan(self, sozlesme):
        from apps.finans.application.cek_senet.cek_senet_service import CekSenetService
        CekSenetService().sync_sozlesme_plan(sozlesme)
