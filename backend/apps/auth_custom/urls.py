"""
Authentication URLs
"""
from django.urls import path
from .interfaces.views import (
    change_password_api,
    impersonate_candidates_api,
    impersonate_start_api,
    impersonate_stop_api,
    login_api,
    logout_api,
    me_api,
    my_avatar_api,
    profile_summary_api,
    select_portal_api,
)

app_name = 'auth_custom'

urlpatterns = [
    path('api/login/', login_api, name='login'),
    path('api/logout/', logout_api, name='logout'),
    path('api/me/', me_api, name='me'),
    path('api/me/avatar/', my_avatar_api, name='my-avatar'),
    path('api/profile-summary/', profile_summary_api, name='profile-summary'),
    path('api/portal/', select_portal_api, name='select-portal'),
    path('api/change-password/', change_password_api, name='change-password'),
    path('api/impersonate/candidates/', impersonate_candidates_api, name='impersonate-candidates'),
    path('api/impersonate/start/', impersonate_start_api, name='impersonate-start'),
    path('api/impersonate/stop/', impersonate_stop_api, name='impersonate-stop'),
]
