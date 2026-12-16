from django.urls import path, re_path

from . import views

app_name = "movadian_view"

urlpatterns = [
    re_path(r"^static/(?P<name>labels\.js|invoices-tab\.js|clock-fix\.js|modern\.css)$", views.asset, name="asset"),
    path("", views.index, name="index"),
    re_path(r"^api/(?P<subpath>[a-zA-Z0-9/_.-]+)$", views.proxy, name="proxy"),
]
