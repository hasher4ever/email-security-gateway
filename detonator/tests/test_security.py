"""Security tests for detonator auth and SSRF firewall (DEV-6873)."""
from __future__ import annotations

import socket
import types

import pytest
from fastapi.testclient import TestClient

import app as app_module


class _FakeRoute:
    def __init__(self, url: str) -> None:
        self.request = types.SimpleNamespace(url=url)
        self.aborted_reason: str | None = None
        self.continued: bool = False

    async def abort(self, reason: str = "failed") -> None:
        self.aborted_reason = reason

    async def continue_(self) -> None:
        self.continued = True


def test_startup_fails_closed_without_detonator_token(cache, monkeypatch):
    monkeypatch.delenv("DETONATOR_API_TOKEN", raising=False)
    monkeypatch.setattr(app_module, "build_cache", lambda: cache)
    with pytest.raises(RuntimeError, match="DETONATOR_API_TOKEN"):
        with TestClient(app_module.app):
            pass


def test_scan_requires_valid_detonator_token(cache, monkeypatch):
    monkeypatch.setenv("DETONATOR_API_TOKEN", "secret-token")
    monkeypatch.setattr(app_module, "build_cache", lambda: cache)
    with TestClient(app_module.app) as c:
        assert c.get("/healthz").status_code == 200
        assert c.post("/scan", json={"url": "https://example.com"}).status_code == 401
        assert (
            c.post(
                "/scan",
                json={"url": "https://example.com"},
                headers={"X-Detonator-Token": "wrong-token"},
            ).status_code
            == 401
        )


@pytest.mark.parametrize(
    "blocked_url",
    [
        "http://127.0.0.1:7000/healthz",
        "http://169.254.169.254/latest/meta-data/",
        "http://10.0.0.1/admin",
        "http://172.16.0.5/",
        "http://192.168.1.1/",
        "http://100.64.0.1/",
        "http://[::1]:7000/healthz",
        "http://[fc00::1]/",
        "http://[fe80::1]/",
        "http://[::ffff:127.0.0.1]/",
        "http://[::ffff:169.254.169.254]/",
        "http://localhost/secret",
        "http://postgres:5432/",
        "http://redis:6379/",
        "http://service.internal/api",
        "http://metadata.google.internal/",
    ],
)
def test_scan_blocks_private_loopback_metadata_and_internal_targets(
    client, monkeypatch, blocked_url
):
    called = {"n": 0}

    async def should_not_run(url: str):
        called["n"] += 1
        return {"loaded": True, "final_url": url, "has_login_form": False, "screenshot_path": ""}

    monkeypatch.setattr(app_module.state, "renderer", should_not_run)
    r = client.post("/scan", json={"url": blocked_url})
    assert r.status_code == 400
    assert "blocked target" in r.json()["detail"]
    assert called["n"] == 0


def test_scan_blocks_public_hostname_resolving_to_private_ip(client, monkeypatch):
    def rebinding_dns(host, port, *args, **kwargs):
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("169.254.169.254", port or 80))]

    monkeypatch.setattr(app_module.state, "dns_resolver", rebinding_dns)
    r = client.post("/scan", json={"url": "https://rebind.evil.test/"})
    assert r.status_code == 400
    assert "blocked target" in r.json()["detail"]


@pytest.mark.asyncio
async def test_route_guard_blocks_redirects_and_subresource_ssrf():
    def resolver(host, port, *args, **kwargs):
        mapping = {
            "example.com": "93.184.216.34",
            "phish.example": "198.51.100.10",
            "internal-hop.example": "10.0.0.42",
        }
        if host not in mapping:
            raise socket.gaierror("NXDOMAIN")
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (mapping[host], port or 80))]

    guard = app_module.make_route_guard(resolver=resolver)

    # Public top-level page allowed
    pub_route = _FakeRoute("https://example.com/landing")
    await guard(pub_route)
    assert pub_route.continued is True
    assert pub_route.aborted_reason is None

    # Sub-resource <img src="http://169.254.169.254/..."> aborted before connect
    img_route = _FakeRoute("http://169.254.169.254/latest/meta-data/iam/security-credentials/")
    await guard(img_route)
    assert img_route.continued is False
    assert img_route.aborted_reason == "blockedbyclient"

    # 302 redirect or JS window.location to hostname resolving to RFC1918 aborted
    redir_route = _FakeRoute("http://internal-hop.example/admin")
    await guard(redir_route)
    assert redir_route.continued is False
    assert redir_route.aborted_reason == "blockedbyclient"

    # Internal container hostname sub-resource aborted
    docker_route = _FakeRoute("http://detonator:7000/healthz")
    await guard(docker_route)
    assert docker_route.continued is False
    assert docker_route.aborted_reason == "blockedbyclient"

    # Non-http(s) scheme aborted
    file_route = _FakeRoute("file:///etc/passwd")
    await guard(file_route)
    assert file_route.continued is False
    assert file_route.aborted_reason == "blockedbyclient"
