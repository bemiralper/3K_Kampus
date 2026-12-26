from django.urls import path
from . import views

urlpatterns = [
    path('overview/', views.api_overview, name='etut_overview'),
    path('floor/', views.api_floor, name='etut_floor'),
    path('seats/move/', views.api_move_seat, name='etut_move_seat'),

    # Salonlar & Masalar
    path('halls/', views.api_halls, name='etut_halls'),
    path('halls/<uuid:hall_id>/', views.api_hall_detail, name='etut_hall_detail'),
    path('halls/<uuid:hall_id>/seats/', views.api_hall_seats, name='etut_hall_seats'),
    path('halls/<uuid:hall_id>/seats/bulk/', views.api_hall_seats_bulk, name='etut_hall_seats_bulk'),
    path('halls/<uuid:hall_id>/seats/<uuid:seat_id>/', views.api_hall_seat_detail, name='etut_hall_seat_detail'),

    # Dolaplar
    path('lockers/', views.api_lockers, name='etut_lockers'),
    path('lockers/bulk/', views.api_lockers_bulk, name='etut_lockers_bulk'),
    path('lockers/<uuid:locker_id>/', views.api_locker_detail, name='etut_locker_detail'),

    # Öğrenci & Kaynak
    path('student-resources/', views.api_student_resources, name='etut_student_resources'),
    path('assignments/seats/', views.api_assign_seat, name='etut_assign_seat'),
    path('assignments/seats/<uuid:pk>/end/', views.api_end_seat_assignment, name='etut_end_seat_assignment'),
    path('assignments/lockers/', views.api_assign_locker, name='etut_assign_locker'),
    path('assignments/lockers/<uuid:pk>/end/', views.api_end_locker_assignment, name='etut_end_locker_assignment'),
    path('assignments/lockers/<uuid:pk>/key/', views.api_toggle_locker_key, name='etut_toggle_locker_key'),

    # Geçici Oturma
    path('temp-seatings/', views.api_temp_seatings, name='etut_temp_seatings'),
    path('temp-seatings/<uuid:pk>/end/', views.api_end_temp_seating, name='etut_end_temp_seating'),

    # Program & Şablonlar
    path('schedules/', views.api_schedules, name='etut_schedules'),
    path('schedules/<uuid:pk>/', views.api_schedule_detail, name='etut_schedule_detail'),
    path('schedule-templates/', views.api_schedule_templates, name='etut_schedule_templates'),
    path('schedule-templates/<uuid:pk>/', views.api_schedule_template_detail, name='etut_schedule_template_detail'),

    # Öğrenci İzinleri
    path('exemptions/', views.api_exemptions, name='etut_exemptions'),
    path('exemptions/<uuid:pk>/', views.api_exemption_detail, name='etut_exemption_detail'),
    path('exemptions/replace/', views.api_exemptions_replace, name='etut_exemptions_replace'),

    # Yoklama
    path('attendance/sessions/', views.api_attendance_sessions, name='etut_attendance_sessions'),
    path('attendance/sessions/<uuid:session_id>/', views.api_attendance_session_detail, name='etut_attendance_session_detail'),
    path('attendance/sessions/<uuid:session_id>/records/', views.api_attendance_records, name='etut_attendance_records'),
    path('attendance/sessions/<uuid:session_id>/status/', views.api_attendance_session_status, name='etut_attendance_session_status'),
    path('attendance/sessions/<uuid:session_id>/notify/status/', views.api_notify_status, name='etut_notify_status'),
    path('attendance/sessions/<uuid:session_id>/notify/preview/', views.api_notify_preview, name='etut_notify_preview'),
    path('attendance/sessions/<uuid:session_id>/notify/send/', views.api_notify_send, name='etut_notify_send'),
    path('notify-config/', views.api_notify_config, name='etut_notify_config'),

    # Raporlar, Audit Log & Export
    path('analytics/', views.api_analytics, name='etut_analytics'),
    path('audit-logs/', views.api_audit_logs, name='etut_audit_logs'),
    path('exports/csv/', views.api_export_csv, name='etut_export_csv'),
    path('exports/seats/', views.api_export_seats, name='etut_export_seats'),
    path('exports/seating-plan/', views.api_export_seating_plan, name='etut_export_seating_plan'),
    path('exports/lockers/', views.api_export_lockers, name='etut_export_lockers'),
    path('exports/schedule/', views.api_export_schedule, name='etut_export_schedule'),
    path('exports/attendance-sheet/', views.api_export_attendance_sheet, name='etut_export_attendance_sheet'),
]
