'use client';

import type React from 'react';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import { clamp, roundMm } from './geometry';
import {
  TUR_ETIKETLERI,
  VERI_KAYNAKLARI,
  alanUyarilari,
  etiketler,
  kutuDilimleri,
  varsayilanMetinKutusu,
} from './kodlama';
import type { DaireAlan, DaireTur, KutuYonu, MetinKutusu, SolIz } from './types';
import s from './daireDizisi.module.css';

export function withTur(alan: DaireAlan, tur: DaireTur): DaireAlan {
  const next = { ...alan, tur };
  const fresh = alan.tur === 'daire_dizisi' && alan.satir === 1 && alan.sutun === 1;
  if (tur === 'metin') {
    return { ...next, ad: alan.ad === 'Daire dizisi' ? 'Metin alanı' : alan.ad, veri_kaynagi: alan.veri_kaynagi || 'ad_soyad' };
  }
  if (!fresh) return next;
  if (tur === 'tc_kimlik') {
    return { ...next, ad: 'T.C. Kimlik No', satir: 11, sutun: 10, veri_kaynagi: 'tc', etiketler: [], kodlama_yonu: 'satir_karakter' };
  }
  if (tur === 'ogrenci_numarasi') {
    return { ...next, ad: 'Öğrenci numarası', satir: 5, sutun: 10, veri_kaynagi: 'ogrenci_no', etiketler: [] };
  }
  if (tur === 'sinav_numarasi') {
    return { ...next, ad: 'Sınav numarası', satir: 4, sutun: 10, veri_kaynagi: 'sinav_no', etiketler: [] };
  }
  if (tur === 'sayisal_kodlama') {
    return { ...next, ad: 'Sayısal kod', satir: 4, sutun: 10, etiketler: [] };
  }
  if (tur === 'kitapcik_turu') {
    return { ...next, ad: 'Kitapçık türü', satir: 1, sutun: 4, etiketler: ['A', 'B', 'C', 'D'], veri_kaynagi: 'kitapcik' };
  }
  if (tur === 'tek_secim' || tur === 'coklu_secim') {
    return { ...next, ad: tur === 'tek_secim' ? 'Tek seçim' : 'Çoklu seçim', satir: 1, sutun: 4, etiketler: ['A', 'B', 'C', 'D'] };
  }
  if (tur === 'cevap_bloku') {
    return {
      ...next,
      ad: 'Cevap bloğu',
      satir: 20,
      sutun: 5,
      etiketler: ['A', 'B', 'C', 'D', 'E'],
      veri_kaynagi: '',
      cevap_bloku: {
        bolum_id: '',
        soru_baslangic: 1,
        soru_sayisi: 20,
        secenekler: ['A', 'B', 'C', 'D', 'E'],
        fiziksel_sira: [],
        coklu_isaret: false,
      },
    };
  }
  return next;
}

export function KutuOlcuHandle({ alan, screenOf, onPointerDown }: {
  alan: DaireAlan;
  screenOf: (x: number, y: number) => { x: number; y: number };
  onPointerDown: (event: React.PointerEvent) => void;
}) {
  const kutu = alan.metin_kutusu;
  const dilimler = kutuDilimleri(alan, '');
  if (!kutu || !dilimler.length) return null;
  const minX = Math.min(...dilimler.map(item => item.x_mm));
  const maxX = Math.max(...dilimler.map(item => item.x_mm + item.genislik_mm));
  const minY = Math.min(...dilimler.map(item => item.y_mm));
  const maxY = Math.max(...dilimler.map(item => item.y_mm + item.yukseklik_mm));
  const yatay = kutu.yon === 'ust' || kutu.yon === 'alt';
  const point = screenOf(
    kutu.yon === 'sol' ? minX : kutu.yon === 'sag' ? maxX : (minX + maxX) / 2,
    kutu.yon === 'ust' ? minY : kutu.yon === 'alt' ? maxY : (minY + maxY) / 2,
  );
  return (
    <Handle
      title={yatay ? 'Yükseklik' : 'Genişlik'}
      className={yatay ? s.handleHeight : s.handleCap}
      x={point.x}
      y={point.y}
      onPointerDown={onPointerDown}
    />
  );
}

export function BoxHandles({ x, y, w, h, onWidth, onHeight, onCorner, screenOf }: {
  x: number;
  y: number;
  w: number;
  h: number;
  onWidth: (event: React.PointerEvent) => void;
  onHeight: (event: React.PointerEvent) => void;
  onCorner: (event: React.PointerEvent) => void;
  screenOf: (x: number, y: number) => { x: number; y: number };
}) {
  const right = screenOf(x + w, y + h / 2);
  const bottom = screenOf(x + w / 2, y + h);
  const corner = screenOf(x + w, y + h);
  return (
    <>
      <Handle title="Genişlik" className={s.handleCap} x={right.x} y={right.y} onPointerDown={onWidth} />
      <Handle title="Yükseklik" className={s.handleHeight} x={bottom.x} y={bottom.y} onPointerDown={onHeight} />
      <Handle title="Boyut" className={s.handleCount} x={corner.x} y={corner.y} onPointerDown={onCorner} />
    </>
  );
}

export function Handle({ title, className, x, y, onPointerDown }: { title: string; className: string; x: number; y: number; onPointerDown: (event: React.PointerEvent) => void }) {
  return (
    <button
      type="button"
      title={title}
      data-handle="1"
      className={`${s.handle} ${className}`}
      style={{ left: x, top: y }}
      onPointerDown={onPointerDown}
    />
  );
}

export function Num({ label, value, step, onChange, onFocus, onBlur }: {
  label: string;
  value: number;
  step: string;
  onChange: (value: number) => void;
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        step={step}
        value={Number.isFinite(value) ? value : 0}
        onFocus={onFocus}
        onBlur={onBlur}
        onChange={event => {
          const next = Number(event.target.value);
          if (Number.isFinite(next)) onChange(next);
        }}
      />
    </label>
  );
}

export function AlanFormu({ alan, readOnly = false, onPatch, onTur, onDelete, onDuplicate, onFocus, onBlur, onKutu, izler }: {
  alan: DaireAlan;
  readOnly?: boolean;
  onPatch: (patch: Partial<DaireAlan>) => void;
  onTur: (tur: DaireTur) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onFocus: () => void;
  onBlur: () => void;
  onKutu: () => void;
  izler: SolIz[];
}) {
  const uyarilar = alanUyarilari(alan);
  const daire = alan.tur !== 'metin';
  return (
    <fieldset disabled={readOnly} className={s.form} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
      <label className={s.check}>
        <input type="checkbox" checked={alan.aktif} onChange={event => onPatch({ aktif: event.target.checked })} />
        Bu alan baskı ve OMR’de aktif
      </label>
      <label>
        Alan adı
        <input value={alan.ad} onFocus={onFocus} onBlur={onBlur} onChange={event => onPatch({ ad: event.target.value })} />
      </label>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
        <span>Alan türü</span>
        <AuraSelect
          size="sm"
          disabled={readOnly}
          value={alan.tur}
          ariaLabel="Alan türü"
          options={TUR_ETIKETLERI.map(item => ({ value: item.id, label: item.label }))}
          onChange={val => onTur(val as DaireTur)}
        />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
        <span>Veri kaynağı</span>
        <AuraSelect
          size="sm"
          disabled={readOnly}
          value={alan.veri_kaynagi}
          ariaLabel="Veri kaynağı"
          options={[
            { value: '', label: 'Sabit değer' },
            ...VERI_KAYNAKLARI.map(item => ({ value: item.kod, label: item.etiket })),
          ]}
          onChange={val => onPatch({ veri_kaynagi: val })}
        />
      </div>
      <p className={s.kaynak}>
        {alan.veri_kaynagi
          ? VERI_KAYNAKLARI.find(item => item.kod === alan.veri_kaynagi)?.kaynak
          : 'Alan adı ile kayıtlı veri ayrıdır.'}
      </p>
      {!alan.veri_kaynagi && (
        <label>
          Sabit değer
          <input value={alan.sabit_deger} onFocus={onFocus} onBlur={onBlur} onChange={event => onPatch({ sabit_deger: event.target.value })} />
        </label>
      )}
      {daire && (
        <>
          <div className={s.grid2}>
            <Num label="Satır" value={alan.satir} step="1" onFocus={onFocus} onBlur={onBlur} onChange={value => onPatch({ satir: clamp(Math.round(value), 1, 80) })} />
            <Num label="Sütun" value={alan.sutun} step="1" onFocus={onFocus} onBlur={onBlur} onChange={value => onPatch({ sutun: clamp(Math.round(value), 1, 80) })} />
            <Num label="Daire çapı (mm)" value={alan.cap_mm} step="0.1" onFocus={onFocus} onBlur={onBlur} onChange={value => {
              const cap = roundMm(clamp(value, 0.8, 15));
              onPatch({ cap_mm: cap, isaret_cap_mm: Math.min(alan.isaret_cap_mm || cap * 0.68, cap) });
            }} />
            <Num label="Siyah işaret çapı (mm)" value={alan.isaret_cap_mm || roundMm(alan.cap_mm * 0.68)} step="0.1" onFocus={onFocus} onBlur={onBlur} onChange={value => onPatch({ isaret_cap_mm: roundMm(clamp(value, 0.4, alan.cap_mm)) })} />
            <Num label="Yatay aralık (mm)" value={alan.aralik_x_mm} step="0.1" onFocus={onFocus} onBlur={onBlur} onChange={value => onPatch({ aralik_x_mm: roundMm(clamp(value, 0.5, 50)) })} />
            <Num label="Dikey aralık (mm)" value={alan.aralik_y_mm} step="0.1" onFocus={onFocus} onBlur={onBlur} onChange={value => onPatch({ aralik_y_mm: roundMm(clamp(value, 0.5, 50)) })} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
            <span>Kodlama yönü</span>
            <AuraSelect
              size="sm"
              disabled={readOnly}
              value={alan.kodlama_yonu}
              ariaLabel="Kodlama yönü"
              options={[
                { value: 'satir_karakter', label: 'Satırlar karakter, sütunlar seçenek' },
                { value: 'sutun_karakter', label: 'Sütunlar karakter, satırlar seçenek' },
              ]}
              onChange={val => onPatch({ kodlama_yonu: val as DaireAlan['kodlama_yonu'] })}
            />
          </div>
          {izler.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              <span>Satır zaman izi</span>
              <AuraSelect
                size="sm"
                disabled={readOnly}
                value={alan.iz_id || ''}
                ariaLabel="Satır zaman izi"
                options={[
                  { value: '', label: 'Eski/varsayılan iz' },
                  ...izler.map((iz, index) => ({
                    value: iz.id || '',
                    label: `${iz.kenar === 'sag' ? 'Sağ' : 'Sol'} iz ${index + 1}`,
                  })),
                ]}
                onChange={val => onPatch({ iz_id: val })}
              />
            </div>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
            <span>Sayı hizası</span>
            <AuraSelect
              size="sm"
              disabled={readOnly}
              value={alan.kod_hizasi}
              ariaLabel="Sayı hizası"
              options={[
                { value: 'sol', label: 'Sola' },
                { value: 'sag', label: 'Sağa' },
              ]}
              onChange={val => onPatch({ kod_hizasi: val as 'sol' | 'sag' })}
            />
          </div>
          <label>
            Seçenek etiketleri
            <input
              value={alan.etiketler.join(',')}
              placeholder={etiketler(alan).join(',')}
              onFocus={onFocus}
              onBlur={onBlur}
              onChange={event => onPatch({
                etiketler: event.target.value.split(','),
              })}
            />
          </label>
          {alan.tur === 'cevap_bloku' && alan.cevap_bloku && (
            <>
              <div className={s.grid2}>
                <Num label="İlk soru" value={alan.cevap_bloku.soru_baslangic} step="1" onFocus={onFocus} onBlur={onBlur} onChange={value => onPatch({ cevap_bloku: { ...alan.cevap_bloku!, soru_baslangic: Math.max(1, Math.round(value)) } })} />
                <Num
                  label="Soru sayısı"
                  value={alan.cevap_bloku.soru_sayisi}
                  step="1"
                  onFocus={onFocus}
                  onBlur={onBlur}
                  onChange={value => {
                    const count = clamp(Math.round(value), 1, 500);
                    const characterRows = alan.kodlama_yonu === 'satir_karakter';
                    onPatch({
                      cevap_bloku: { ...alan.cevap_bloku!, soru_sayisi: count },
                      ...(characterRows ? { satir: count } : { sutun: count }),
                    });
                  }}
                />
              </div>
              <label>
                Bölüm kimliği (isteğe bağlı)
                <input
                  value={alan.cevap_bloku.bolum_id}
                  onFocus={onFocus}
                  onBlur={onBlur}
                  onChange={event => onPatch({ cevap_bloku: { ...alan.cevap_bloku!, bolum_id: event.target.value } })}
                />
              </label>
              <label className={s.check}>
                <input type="checkbox" checked={alan.cevap_bloku.coklu_isaret} onChange={event => onPatch({ cevap_bloku: { ...alan.cevap_bloku!, coklu_isaret: event.target.checked } })} />
                Bir soruda birden fazla işarete izin ver
              </label>
            </>
          )}
          <label className={s.check}>
            <input
              type="checkbox"
              checked={Boolean(alan.metin_kutusu?.aktif)}
              onChange={event => {
                if (event.target.checked) {
                  onPatch({
                    metin_kutusu: alan.metin_kutusu
                      ? { ...alan.metin_kutusu, aktif: true }
                      : varsayilanMetinKutusu(alan),
                  });
                  onKutu();
                  return;
                }
                if (alan.metin_kutusu) onPatch({ metin_kutusu: { ...alan.metin_kutusu, aktif: false } });
              }}
            />
            Metin kutusu
          </label>
          <p className={s.note}>
            {alan.metin_kutusu?.aktif
              ? `${kutuDilimleri(alan, '').length} kutu, birbirine yapışık.`
              : 'Kapalıyken kutu yoktur. Açınca her daire diliminin yanına bir kutu gelir.'}
          </p>
          {alan.metin_kutusu?.aktif && (
            <>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                <span>Kutu yönü</span>
                <AuraSelect
                  size="sm"
                  disabled={readOnly}
                  value={alan.metin_kutusu.yon}
                  ariaLabel="Kutu yönü"
                  options={[
                    { value: 'ust', label: 'Üst' },
                    { value: 'alt', label: 'Alt' },
                    { value: 'sol', label: 'Sol' },
                    { value: 'sag', label: 'Sağ' },
                  ]}
                  onChange={val => onPatch({ metin_kutusu: { ...alan.metin_kutusu!, yon: val as KutuYonu } })}
                />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                <span>Kutu veri kaynağı</span>
                <AuraSelect
                  size="sm"
                  disabled={readOnly}
                  value={alan.metin_kutusu.veri_kaynagi}
                  ariaLabel="Kutu veri kaynağı"
                  options={[
                    { value: '', label: 'Sabit değer' },
                    ...VERI_KAYNAKLARI.map(item => ({ value: item.kod, label: item.etiket })),
                  ]}
                  onChange={val => onPatch({ metin_kutusu: { ...alan.metin_kutusu!, veri_kaynagi: val } })}
                />
              </div>
              {!alan.metin_kutusu.veri_kaynagi && (
                <label>
                  Kutu sabit değeri
                  <input
                    value={alan.metin_kutusu.sabit_deger}
                    onFocus={onFocus}
                    onBlur={onBlur}
                    onChange={event => onPatch({ metin_kutusu: { ...alan.metin_kutusu!, sabit_deger: event.target.value } })}
                  />
                </label>
              )}
              <div className={s.grid2}>
                <Num
                  label={alan.metin_kutusu.yon === 'sol' || alan.metin_kutusu.yon === 'sag' ? 'Genişlik (mm)' : 'Yükseklik (mm)'}
                  value={alan.metin_kutusu.olcu_mm}
                  step="0.5"
                  onFocus={onFocus}
                  onBlur={onBlur}
                  onChange={value => onPatch({ metin_kutusu: { ...alan.metin_kutusu!, olcu_mm: roundMm(clamp(value, 1.5, 40)) } })}
                />
                <Num
                  label="Daire boşluğu (mm)"
                  value={alan.metin_kutusu.bosluk_mm}
                  step="0.1"
                  onFocus={onFocus}
                  onBlur={onBlur}
                  onChange={value => onPatch({ metin_kutusu: { ...alan.metin_kutusu!, bosluk_mm: roundMm(clamp(value, 0, 30)) } })}
                />
                <Num label="Punto" value={alan.metin_kutusu.punto} step="0.5" onFocus={onFocus} onBlur={onBlur} onChange={value => onPatch({ metin_kutusu: { ...alan.metin_kutusu!, punto: roundMm(value) } })} />
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                  <span>Hizalama</span>
                  <AuraSelect
                    size="sm"
                    disabled={readOnly}
                    value={alan.metin_kutusu.hizalama}
                    ariaLabel="Kutu hizalama"
                    options={[
                      { value: 'sol', label: 'Sol' },
                      { value: 'orta', label: 'Orta' },
                      { value: 'sag', label: 'Sağ' },
                    ]}
                    onChange={val => onPatch({ metin_kutusu: { ...alan.metin_kutusu!, hizalama: val as MetinKutusu['hizalama'] } })}
                  />
                </div>
              </div>
              <p className={s.note}>Kutular birbirine değer. Daire boşluğu, şerit ile dairelerin arasını açar. Sıfırken daireye yapışıktır.</p>
            </>
          )}
        </>
      )}
      {alan.tur === 'metin' && (
        <div className={s.grid2}>
          <Num label="Punto" value={alan.punto} step="0.5" onFocus={onFocus} onBlur={onBlur} onChange={value => onPatch({ punto: roundMm(value) })} />
          <Num label="Genişlik (mm)" value={alan.genislik_mm} step="0.5" onFocus={onFocus} onBlur={onBlur} onChange={value => onPatch({ genislik_mm: roundMm(value) })} />
          <Num label="Yükseklik (mm)" value={alan.yukseklik_mm} step="0.5" onFocus={onFocus} onBlur={onBlur} onChange={value => onPatch({ yukseklik_mm: roundMm(value) })} />
          <Num label="Karakter aralığı" value={alan.karakter_araligi} step="0.1" onFocus={onFocus} onBlur={onBlur} onChange={value => onPatch({ karakter_araligi: roundMm(value) })} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
            <span>Hizalama</span>
            <AuraSelect
              size="sm"
              disabled={readOnly}
              value={alan.hizalama}
              ariaLabel="Metin hizalama"
              options={[
                { value: 'sol', label: 'Sol' },
                { value: 'orta', label: 'Orta' },
                { value: 'sag', label: 'Sağ' },
              ]}
              onChange={val => onPatch({ hizalama: val as DaireAlan['hizalama'] })}
            />
          </div>
        </div>
      )}
      {uyarilar.map(uyari => <p key={uyari} className={s.warn}>{uyari}</p>)}
      <div className={s.rowActions}>
        <button type="button" className={s.ghost} disabled={readOnly} onClick={onDuplicate}>Çoğalt</button>
        <button type="button" className={s.danger} disabled={readOnly} onClick={onDelete}>Sil</button>
      </div>
    </fieldset>
  );
}
