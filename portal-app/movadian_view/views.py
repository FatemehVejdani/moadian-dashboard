import json
import re
import urllib.error
import urllib.request
from http.cookiejar import CookieJar
from pathlib import Path

from django.contrib.auth.decorators import login_required
from django.http import Http404, HttpResponse, HttpResponseForbidden
from django.shortcuts import render
from django.views.decorators.http import require_GET

CONF = Path.home() / "movadian" / "portal-app" / "viewer.conf"
PERM = "shaygan.view_shaygan"
ALLOWED = [
    re.compile(r"^inv/meta$"),
    re.compile(r"^inv/list$"),
    re.compile(r"^notices/meta$"),
    re.compile(r"^notices/list$"),
    re.compile(r"^notice-content/\d+$"),
]

_jar = CookieJar()
_opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(_jar))


def _conf():
    out = {}
    for line in CONF.read_text().splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            k, v = line.split("=", 1)
            out[k.strip()] = v.strip()
    return out


def _login(c):
    body = json.dumps({"username": c["VIEWER_USER"], "password": c["VIEWER_PASS"]}).encode()
    req = urllib.request.Request(
        c["DASHBOARD_URL"] + "/api/login",
        data=body,
        headers={"Content-Type": "application/json"},
    )
    _opener.open(req, timeout=10).read()


def _get(c, url):
    return _opener.open(urllib.request.Request(url), timeout=20)


@login_required
@require_GET
def index(request):
    if not request.user.has_perm(PERM):
        return HttpResponseForbidden("403")
    return render(request, "movadian_view/index.html")


@login_required
@require_GET
def proxy(request, subpath):
    if not request.user.has_perm(PERM):
        return HttpResponseForbidden("403")
    if not any(p.match(subpath) for p in ALLOWED):
        raise Http404()
    c = _conf()
    url = c["DASHBOARD_URL"] + "/api/" + subpath
    qs = request.META.get("QUERY_STRING", "")
    if qs:
        url += "?" + qs
    try:
        try:
            resp = _get(c, url)
        except urllib.error.HTTPError as e:
            if e.code != 401:
                raise
            _login(c)
            resp = _get(c, url)
        data = resp.read()
        ctype = resp.headers.get("Content-Type", "application/json")
    except Exception:
        return HttpResponse("upstream error", status=502)
    return HttpResponse(data, content_type=ctype)


ASSET_DIR = Path.home() / "movadian" / "dashbord" / "public"
ASSET_TYPES = {".js": "application/javascript", ".css": "text/css"}


@login_required
@require_GET
def asset(request, name):
    if not request.user.has_perm(PERM):
        return HttpResponseForbidden("403")
    p = ASSET_DIR / name
    if not p.is_file():
        raise Http404()
    return HttpResponse(p.read_bytes().removeprefix(b"\xef\xbb\xbf"), content_type=ASSET_TYPES[p.suffix] + "; charset=utf-8")
