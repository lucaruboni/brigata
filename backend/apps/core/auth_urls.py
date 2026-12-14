from django.urls import path

from . import auth_views as v

urlpatterns = [
    path("csrf/", v.CsrfView.as_view(), name="auth-csrf"),
    path("register/", v.RegisterView.as_view(), name="auth-register"),
    path("login/", v.LoginView.as_view(), name="auth-login"),
    path("logout/", v.LogoutView.as_view(), name="auth-logout"),
    path("me/", v.MeView.as_view(), name="auth-me"),
    path("me/ricettario-personale/", v.PersonalRicettarioView.as_view(), name="auth-me-ricettario-personale"),
    path("password-reset/", v.PasswordResetView.as_view(), name="auth-password-reset"),
    path("password-reset/confirm/", v.PasswordResetConfirmView.as_view(), name="auth-password-reset-confirm"),
    path("password-change/", v.PasswordChangeView.as_view(), name="auth-password-change"),
]
