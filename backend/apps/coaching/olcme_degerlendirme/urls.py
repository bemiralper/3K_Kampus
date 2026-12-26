"""
Ölçme & Değerlendirme — URL Router
"""
from django.urls import path, include
from rest_framework.routers import DefaultRouter

from .views.exam_views import ExamViewSet, exam_list_pdf
from .views.roster_views import (
    preview_participants, search_candidate_students, exam_audience, exam_participants,
    exam_participant_add, exam_participant_detail, exam_participant_search,
    exam_participants_missing,
    exam_participants_bulk_attendance,
    exam_participants_swap,
    exam_rooms, exam_seating, exam_roster_export, deneme_salonlari, deneme_salonlari_ozet, deneme_salon_detail,
    exam_hatirlatma_preview, exam_hatirlatma_send,
)
from .views.publish_views import (
    exam_publish_status, exam_publish_preview, exam_publish_send_now,
    exam_publish_reschedule, exam_answer_key_pdf,
)
from .views.answer_key_views import AnswerKeyViewSet
from .views.dual_dat_views import dual_dat_session, upload_dual_dat
from .views.result_views import (
    upload_dat, parse_dat,
    list_results, list_sessions, delete_session,
    update_student_booklet, update_student_match, delete_result_row,
    session_results, search_students, suggest_students, rematch_unmatched,
    rematch_all_exams,
    session_audit, student_optical_sheet, update_student_answers,
    realign_session_view, export_session_results, export_corrected_dat,
)
from .views.analysis_views import (
    exam_analysis_summary,
    exam_analysis_sections,
    exam_analysis_students,
    exam_analysis_student_detail,
    exam_analysis_classes,
    exam_analysis_rankings,
    exam_analysis_questions,
    exam_analysis_strategy,
    exam_analysis_comparison,
)
from .views.karne_views import (
    exam_karne_html,
    exam_karne_pdf,
    exam_karneler_pdf,
    exam_karne_notify_preview,
    exam_karne_notify_send,
    exam_karne_notify_bulk_preview,
    exam_karne_notify_bulk_start,
    exam_karne_notify_bulk_queue,
    exam_karne_notify_bulk_progress,
    exam_karne_notify_bulk_send,
)
from .views.mapping_template_views import (
    list_mapping_templates, create_mapping_template, delete_mapping_template,
)
from .views.student_exam_views import student_exam_development, student_exam_results, student_exam_study_action
from .views.parent_report_views import (
    student_parent_report_pdf,
    student_parent_report_preview,
    student_parent_report_send,
)
from .views.scoring_settings_views import (
    puan_ayarlari, puan_ayarlari_katsayilar, puan_ayarlari_reset,
)
from .views.oturum_ayar_views import (
    oturum_ayarlari_seviyeler, oturum_ayarlari_ogrenciler,
)
from .views.optik_form_views import (
    optik_form_list, optik_form_detail, optik_form_alanlar, optik_form_onizleme,
    exam_optik_yazdir,
)
from .views.optik_daire_views import (
    optik_daire_list, optik_daire_detail, optik_daire_belge, optik_daire_kopyala,
    optik_daire_layout,
    optik_daire_sayfa, optik_daire_algila, optik_daire_fmt, optik_daire_onizleme, optik_daire_test_baski,
    optik_daire_veri_kaynaklari, exam_optik_daire_yazdir, optik_daire_tarama_kalibrasyon,
    optik_yazici_profilleri, optik_yazici_profili_detail,
)
from .views.omr_views import (
    omr_jobs, omr_job_detail, omr_process, omr_page_review, omr_confirm, omr_page_image,
)
from .views.optik_okuma_views import (
    optik_okuma_oturumlar, optik_okuma_detay, optik_okuma_isle,
    optik_okuma_sayfa, optik_okuma_gorsel, optik_okuma_incele, optik_okuma_dogrula,
)
from .views.curriculum_views import (
    subject_list, subject_detail,
    topic_list, topic_detail,
    outcome_list, outcome_detail,
    sub_outcome_create, sub_outcome_detail,
    bulk_import, bulk_text_import,
    catalog_export, catalog_import, curriculum_excel,
    link_subject_to_section, unlink_subject_from_section,
    reorder_topics,
    match_outcomes,
)

router = DefaultRouter()
router.register(r'exams', ExamViewSet, basename='exam')

answer_key_list = AnswerKeyViewSet.as_view({
    'get': 'list',
    'post': 'create',
})
answer_key_detail = AnswerKeyViewSet.as_view({
    'get': 'retrieve',
    'delete': 'destroy',
})
answer_key_bulk_import = AnswerKeyViewSet.as_view({
    'post': 'bulk_import',
})
answer_key_outcomes = AnswerKeyViewSet.as_view({
    'get': 'outcomes',
})
answer_key_update_item = AnswerKeyViewSet.as_view({
    'patch': 'update_item',
})
answer_key_bulk_update_items = AnswerKeyViewSet.as_view({
    'patch': 'bulk_update_items',
})
answer_key_bulk_assign_outcomes = AnswerKeyViewSet.as_view({
    'post': 'bulk_assign_outcomes',
})

urlpatterns = [
    path('exams/list-pdf/', exam_list_pdf, name='exam-list-pdf'),
    path('exams/preview-participants/', preview_participants, name='exam-preview-participants'),
    path('exams/students/search/', search_candidate_students, name='exam-candidate-student-search'),
    path('deneme-salonlari/', deneme_salonlari, name='deneme-salonlari'),
    path('deneme-salonlari/ozet/', deneme_salonlari_ozet, name='deneme-salonlari-ozet'),
    path('deneme-salonlari/<int:salon_id>/', deneme_salon_detail, name='deneme-salon-detail'),
    path('exams/rematch-all/', rematch_all_exams, name='result-rematch-all'),
    path('exams/mapping-templates/', list_mapping_templates, name='mapping-template-list'),
    path('exams/mapping-templates/create/', create_mapping_template, name='mapping-template-create'),
    path('exams/mapping-templates/<int:template_pk>/', delete_mapping_template, name='mapping-template-delete'),

    path('puan-ayarlari/', puan_ayarlari, name='olcme-puan-ayarlari'),
    path('puan-ayarlari/katsayilar/<int:year>/', puan_ayarlari_katsayilar, name='olcme-puan-katsayilar'),
    path('puan-ayarlari/katsayilar/<int:year>/reset/', puan_ayarlari_reset, name='olcme-puan-katsayilar-reset'),
    path('oturum-ayarlari/seviyeler/', oturum_ayarlari_seviyeler, name='olcme-oturum-seviyeler'),
    path('oturum-ayarlari/ogrenciler/', oturum_ayarlari_ogrenciler, name='olcme-oturum-ogrenciler'),
    path('optik-formlar/', optik_form_list, name='optik-form-list'),
    path('optik-formlar/<int:form_pk>/', optik_form_detail, name='optik-form-detail'),
    path('optik-formlar/<int:form_pk>/alanlar/', optik_form_alanlar, name='optik-form-alanlar'),
    path('optik-formlar/<int:form_pk>/onizleme/', optik_form_onizleme, name='optik-form-onizleme'),
    path('exams/<int:exam_pk>/optik-yazdir/', exam_optik_yazdir, name='exam-optik-yazdir'),
    path('optik-daire-sablonlar/veri-kaynaklari/', optik_daire_veri_kaynaklari, name='optik-daire-kaynaklar'),
    path('optik-yazici-profilleri/', optik_yazici_profilleri, name='optik-yazici-profilleri'),
    path('optik-yazici-profilleri/<int:profil_pk>/', optik_yazici_profili_detail, name='optik-yazici-profili-detail'),
    path('optik-daire-sablonlar/', optik_daire_list, name='optik-daire-list'),
    path('optik-daire-sablonlar/<int:sablon_pk>/', optik_daire_detail, name='optik-daire-detail'),
    path('optik-daire-sablonlar/<int:sablon_pk>/belge/', optik_daire_belge, name='optik-daire-belge'),
    path('optik-daire-sablonlar/<int:sablon_pk>/layout/', optik_daire_layout, name='optik-daire-layout'),
    path('optik-daire-sablonlar/<int:sablon_pk>/kopyala/', optik_daire_kopyala, name='optik-daire-kopyala'),
    path('optik-daire-sablonlar/<int:sablon_pk>/sayfa/', optik_daire_sayfa, name='optik-daire-sayfa'),
    path('optik-daire-sablonlar/<int:sablon_pk>/algila/', optik_daire_algila, name='optik-daire-algila'),
    path('optik-daire-sablonlar/<int:sablon_pk>/fmt/', optik_daire_fmt, name='optik-daire-fmt'),
    path('optik-daire-sablonlar/<int:sablon_pk>/onizleme/', optik_daire_onizleme, name='optik-daire-onizleme'),
    path('optik-daire-sablonlar/<int:sablon_pk>/test-baski/', optik_daire_test_baski, name='optik-daire-test'),
    path(
        'optik-daire-sablonlar/<int:sablon_pk>/tarama-kalibrasyon/',
        optik_daire_tarama_kalibrasyon,
        name='optik-daire-tarama-kalibrasyon',
    ),
    path('exams/<int:exam_pk>/optik-daire-yazdir/', exam_optik_daire_yazdir, name='exam-optik-daire-yazdir'),
    path('exams/<int:exam_pk>/omr/', omr_jobs, name='omr-jobs'),
    path('exams/<int:exam_pk>/omr/<int:job_pk>/', omr_job_detail, name='omr-job-detail'),
    path('exams/<int:exam_pk>/omr/<int:job_pk>/process/', omr_process, name='omr-process'),
    path('exams/<int:exam_pk>/omr/<int:job_pk>/confirm/', omr_confirm, name='omr-confirm'),
    path('exams/<int:exam_pk>/omr/<int:job_pk>/pages/<int:page_pk>/', omr_page_review, name='omr-page-review'),
    path('omr/pages/<int:page_pk>/image/', omr_page_image, name='omr-page-image'),
    path('optik-okuma/', optik_okuma_oturumlar, name='optik-okuma'),
    path('optik-okuma/<int:oturum_pk>/', optik_okuma_detay, name='optik-okuma-detay'),
    path('optik-okuma/<int:oturum_pk>/isle/', optik_okuma_isle, name='optik-okuma-isle'),
    path('optik-okuma/sayfalar/<int:sayfa_pk>/', optik_okuma_sayfa, name='optik-okuma-sayfa'),
    path('optik-okuma/sayfalar/<int:sayfa_pk>/gorsel/', optik_okuma_gorsel, name='optik-okuma-gorsel'),
    path('optik-okuma/sayfalar/<int:sayfa_pk>/incele/', optik_okuma_incele, name='optik-okuma-incele'),
    path('optik-okuma/sayfalar/<int:sayfa_pk>/dogrula/', optik_okuma_dogrula, name='optik-okuma-dogrula'),

    path('exams/<int:exam_pk>/audience/', exam_audience, name='exam-audience'),
    path('exams/<int:exam_pk>/participants/', exam_participants, name='exam-participants'),
    path('exams/<int:exam_pk>/participants/search/', exam_participant_search, name='exam-participant-search'),
    path('exams/<int:exam_pk>/participants/missing/', exam_participants_missing, name='exam-participants-missing'),
    path('exams/<int:exam_pk>/participants/add/', exam_participant_add, name='exam-participant-add'),
    path('exams/<int:exam_pk>/participants/bulk-attendance/', exam_participants_bulk_attendance, name='exam-participants-bulk-attendance'),
    path('exams/<int:exam_pk>/participants/swap/', exam_participants_swap, name='exam-participants-swap'),
    path('exams/<int:exam_pk>/participants/<int:participant_pk>/', exam_participant_detail, name='exam-participant-detail'),
    path('exams/<int:exam_pk>/publish-dispatch/', exam_publish_status, name='exam-publish-status'),
    path('exams/<int:exam_pk>/publish-dispatch/preview/', exam_publish_preview, name='exam-publish-preview'),
    path('exams/<int:exam_pk>/publish-dispatch/send-now/', exam_publish_send_now, name='exam-publish-send-now'),
    path('exams/<int:exam_pk>/publish-dispatch/reschedule/', exam_publish_reschedule, name='exam-publish-reschedule'),
    path('exams/<int:exam_pk>/answer-key-pdf/', exam_answer_key_pdf, name='exam-answer-key-pdf'),
    path('exams/<int:exam_pk>/rooms/', exam_rooms, name='exam-rooms'),
    path('exams/<int:exam_pk>/seating/', exam_seating, name='exam-seating'),
    path('exams/<int:exam_pk>/roster-export/', exam_roster_export, name='exam-roster-export'),
    path('exams/<int:exam_pk>/hatirlatma/preview/', exam_hatirlatma_preview, name='exam-hatirlatma-preview'),
    path('exams/<int:exam_pk>/hatirlatma/send/', exam_hatirlatma_send, name='exam-hatirlatma-send'),
    path('', include(router.urls)),
    path('exams/<int:exam_pk>/answer-keys/', answer_key_list, name='answer-key-list'),
    path('exams/<int:exam_pk>/answer-keys/<int:pk>/', answer_key_detail, name='answer-key-detail'),
    path('exams/<int:exam_pk>/answer-keys/bulk-import/', answer_key_bulk_import, name='answer-key-bulk-import'),
    path('exams/<int:exam_pk>/answer-keys/outcomes/', answer_key_outcomes, name='answer-key-outcomes'),
    path('exams/<int:exam_pk>/answer-keys/<int:pk>/update-item/', answer_key_update_item, name='answer-key-update-item'),
    path('exams/<int:exam_pk>/answer-keys/<int:pk>/bulk-update-items/', answer_key_bulk_update_items, name='answer-key-bulk-update-items'),
    path('exams/<int:exam_pk>/answer-keys/<int:pk>/bulk-assign-outcomes/', answer_key_bulk_assign_outcomes, name='answer-key-bulk-assign-outcomes'),

    path('exams/<int:exam_pk>/results/', list_results, name='result-list'),
    path('exams/<int:exam_pk>/results/dual-dat/', upload_dual_dat, name='dual-dat-upload'),
    path('exams/<int:exam_pk>/results/dual-dat/<int:session_pk>/', dual_dat_session, name='dual-dat-session'),
    path('exams/<int:exam_pk>/results/upload/', upload_dat, name='result-upload'),
    path('exams/<int:exam_pk>/results/sessions/', list_sessions, name='result-sessions'),
    path('exams/<int:exam_pk>/results/sessions/<int:session_pk>/', delete_session, name='result-session-delete'),
    path('exams/<int:exam_pk>/results/<int:session_pk>/parse/', parse_dat, name='result-parse'),
    path('exams/<int:exam_pk>/results/sessions/<int:session_pk>/results/', session_results, name='session-results'),
    path('exams/<int:exam_pk>/results/sessions/<int:session_pk>/audit/', session_audit, name='session-audit'),
    path('exams/<int:exam_pk>/results/sessions/<int:session_pk>/realign/', realign_session_view, name='session-realign'),
    path('exams/<int:exam_pk>/results/sessions/<int:session_pk>/export/', export_session_results, name='session-export'),
    path('exams/<int:exam_pk>/results/sessions/<int:session_pk>/export-dat/', export_corrected_dat, name='session-export-dat'),
    path('exams/<int:exam_pk>/results/students/search/', search_students, name='student-search'),
    path('exams/<int:exam_pk>/results/students/<int:answer_pk>/suggestions/', suggest_students, name='student-suggest'),
    path('exams/<int:exam_pk>/results/students/<int:answer_pk>/sheet/', student_optical_sheet, name='student-sheet'),
    path('exams/<int:exam_pk>/results/students/<int:answer_pk>/answers/', update_student_answers, name='student-answers-update'),
    path('exams/<int:exam_pk>/results/students/<int:answer_pk>/booklet/', update_student_booklet, name='student-booklet-update'),
    path('exams/<int:exam_pk>/results/students/<int:answer_pk>/match/', update_student_match, name='student-match-update'),
    path('exams/<int:exam_pk>/results/students/<int:answer_pk>/', delete_result_row, name='result-row-delete'),
    path('exams/<int:exam_pk>/results/rematch/', rematch_unmatched, name='result-rematch'),

    path('exams/<int:exam_pk>/analysis/summary/', exam_analysis_summary, name='analysis-summary'),
    path('student-exams/<int:student_id>/parent-report/preview/', student_parent_report_preview, name='student-parent-report-preview'),
    path('student-exams/<int:student_id>/parent-report/pdf/', student_parent_report_pdf, name='student-parent-report-pdf'),
    path('student-exams/<int:student_id>/parent-report/send/', student_parent_report_send, name='student-parent-report-send'),
    path('student-exams/<int:student_id>/study-action/', student_exam_study_action, name='student-exam-study-action'),
    path('student-exams/<int:student_id>/development/', student_exam_development, name='student-exam-development'),
    path('student-exams/<int:student_id>/', student_exam_results, name='student-exam-results'),
    path('exams/<int:exam_pk>/analysis/sections/', exam_analysis_sections, name='analysis-sections'),
    path('exams/<int:exam_pk>/analysis/students/', exam_analysis_students, name='analysis-students'),
    path('exams/<int:exam_pk>/analysis/students/karneler-pdf/', exam_karneler_pdf, name='analysis-karneler-pdf'),
    path('exams/<int:exam_pk>/analysis/students/notify-bulk-preview/', exam_karne_notify_bulk_preview, name='analysis-karne-notify-bulk-preview'),
    path('exams/<int:exam_pk>/analysis/students/notify-bulk-start/', exam_karne_notify_bulk_start, name='analysis-karne-notify-bulk-start'),
    path('exams/<int:exam_pk>/analysis/students/notify-bulk-progress/', exam_karne_notify_bulk_progress, name='analysis-karne-notify-bulk-progress'),
    path('exams/<int:exam_pk>/analysis/students/notify-bulk-queue/', exam_karne_notify_bulk_queue, name='analysis-karne-notify-bulk-queue'),
    path('exams/<int:exam_pk>/analysis/students/notify-bulk/', exam_karne_notify_bulk_send, name='analysis-karne-notify-bulk-send'),
    path('exams/<int:exam_pk>/analysis/students/<int:answer_pk>/karne-pdf/', exam_karne_pdf, name='analysis-karne-pdf'),
    path('exams/<int:exam_pk>/analysis/students/<int:answer_pk>/karne-html/', exam_karne_html, name='analysis-karne-html'),
    path('exams/<int:exam_pk>/analysis/students/<int:answer_pk>/notify-preview/', exam_karne_notify_preview, name='analysis-karne-notify-preview'),
    path('exams/<int:exam_pk>/analysis/students/<int:answer_pk>/notify/', exam_karne_notify_send, name='analysis-karne-notify-send'),
    path('exams/<int:exam_pk>/analysis/students/<int:answer_pk>/detail/', exam_analysis_student_detail, name='analysis-student-detail'),
    path('exams/<int:exam_pk>/analysis/classes/', exam_analysis_classes, name='analysis-classes'),
    path('exams/<int:exam_pk>/analysis/rankings/', exam_analysis_rankings, name='analysis-rankings'),
    path('exams/<int:exam_pk>/analysis/questions/', exam_analysis_questions, name='analysis-questions'),
    path('exams/<int:exam_pk>/analysis/strategy/', exam_analysis_strategy, name='analysis-strategy'),
    path('exams/<int:exam_pk>/analysis/comparison/', exam_analysis_comparison, name='analysis-comparison'),

    path('curriculum/subjects/', subject_list, name='subject-list'),
    path('curriculum/subjects/<int:subject_pk>/', subject_detail, name='subject-detail'),
    path('curriculum/subjects/<int:subject_pk>/topics/', topic_list, name='topic-list'),
    path('curriculum/subjects/<int:subject_pk>/topics/<int:topic_pk>/', topic_detail, name='topic-detail'),
    path('curriculum/subjects/<int:subject_pk>/reorder-topics/', reorder_topics, name='reorder-topics'),
    path('curriculum/subjects/<int:subject_pk>/match-outcomes/', match_outcomes, name='match-outcomes'),
    path('curriculum/subjects/<int:subject_pk>/topics/<int:topic_pk>/outcomes/', outcome_list, name='outcome-list'),
    path('curriculum/subjects/<int:subject_pk>/topics/<int:topic_pk>/outcomes/<int:outcome_pk>/', outcome_detail, name='outcome-detail'),
    path('curriculum/subjects/<int:subject_pk>/topics/<int:topic_pk>/outcomes/<int:outcome_pk>/sub-outcomes/', sub_outcome_create, name='sub-outcome-create'),
    path('curriculum/subjects/<int:subject_pk>/topics/<int:topic_pk>/outcomes/<int:outcome_pk>/sub-outcomes/<int:sub_outcome_pk>/', sub_outcome_detail, name='sub-outcome-detail'),
    path('curriculum/bulk-import/', bulk_import, name='curriculum-bulk-import'),
    path('curriculum/bulk-text-import/', bulk_text_import, name='curriculum-bulk-text-import'),
    path('curriculum/catalog/export/', catalog_export, name='curriculum-catalog-export'),
    path('curriculum/catalog/export-excel/', curriculum_excel, name='curriculum-excel'),
    path('curriculum/catalog/import/', catalog_import, name='curriculum-catalog-import'),
    path('curriculum/link-section/', link_subject_to_section, name='curriculum-link-section'),
    path('curriculum/unlink-section/', unlink_subject_from_section, name='curriculum-unlink-section'),
]
