"""
Personel Sözleşmeleri — API Views (modüler facade).

Geriye dönük uyumluluk için tüm görünüm ve yardımcılar `sozlesme_api` alt
modüllerinden yeniden dışa aktarılır.
"""
from apps.personel.interfaces.sozlesme_api.common import (  # noqa: F401
    _AY_ADLARI,
    _aktif_sube_ctx,
    _ay_adi,
    _ctx,
    _dec,
    _guard_contract,
    _guard_contract_update,
    _parse_int,
    _parse_json_dict,
    _personel_iban_fields,
    _reject_if_other_sube,
    _serialize_avans,
    _serialize_hakedis,
    _serialize_hakedis_list,
    _serialize_sozlesme,
    logger,
)
from apps.personel.interfaces.sozlesme_api.contracts import (  # noqa: F401
    api_sozlesme_detail,
    api_sozlesme_durum,
    api_sozlesme_fesih_etkisi,
    api_sozlesme_helper_data,
    api_sozlesme_list_create,
    api_sozlesme_pdf,
    api_sozlesme_preview_hesap,
    api_sozlesme_print_data,
    api_sozlesme_print_html,
    api_sozlesme_print_token,
    api_sozlesme_stats,
    api_sozlesme_taslak,
)
from apps.personel.interfaces.sozlesme_api.payroll import (  # noqa: F401
    _bulk_approval_ids,
    _bulk_payroll_ids,
    _bulk_payroll_people,
    api_hakedis_detail,
    api_hakedis_gecmis,
    api_hakedis_kontroller,
    api_hakedis_list_create,
    api_hakedis_odeme_iptal,
    api_hakedis_odendi,
    api_hakedis_onay_geri_al,
    api_hakedis_onayla,
    api_hakedis_ozel_ders_geri_al,
    api_hakedis_stats,
    api_hakedis_toplu_olustur,
    api_hakedis_toplu_odendi,
    api_hakedis_toplu_onay_geri_al,
    api_hakedis_toplu_onayla,
)
from apps.personel.interfaces.sozlesme_api.advances_reports import (  # noqa: F401
    _load_personel_odeme_gecmisi,
    api_avans_detail,
    api_avans_iptal,
    api_avans_list_create,
    api_personel_odeme_gecmisi,
    api_rapor_yillik,
)
from apps.personel.interfaces.sozlesme_api.exports_finance import (  # noqa: F401
    _MONEY_SEPARATORS,
    _bordro_odeme_etiket,
    _bordro_odeme_grubu,
    _bordro_pdf_amount,
    _build_bordro_pdf_single,
    _default_logo_path,
    _kurum_primary_hex,
    _resolve_kurum_logo_path,
    api_bordro_eft_excel,
    api_bordro_liste_excel,
    api_bordro_pdf_tekil,
    api_bordro_pdf_toplu,
    api_finans_odeme_secenekleri,
    api_gider_kategorileri,
    api_maas_gider_kaydet,
    api_personel_odeme_gecmisi_pdf,
)
