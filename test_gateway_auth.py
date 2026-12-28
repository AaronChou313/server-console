import hashlib
import hmac
import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from server import main


class GatewayAuthTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)

    def test_standalone_default_requires_login(self):
        with patch.dict(os.environ, {}, clear=False):
            for k in ("SERVER_CONSOLE_NO_AUTH", "SERVER_CONSOLE_TRUSTED_GATEWAY_IPS", "SERVER_CONSOLE_TRUSTED_SECRET_FILE"):
                os.environ.pop(k, None)
            r = self.client.get("/api/auth")
            self.assertEqual(r.status_code, 200)
            self.assertFalse(r.json()["authenticated"])
            self.assertEqual(r.json()["mode"], "none")
            self.assertEqual(self.client.get("/api/tools").status_code, 401)

    def test_explicit_gateway_hmac_and_origin_csrf_enforced(self):
        with tempfile.TemporaryDirectory() as td:
            sec_file = Path(td) / "sec"
            secret = "console-unit-secret-0123456789"
            sec_file.write_text(secret)
            host = "console-gmk01-ubuntu.int.aetherbay.cn"
            ts = int(time.time())
            sig = hmac.new(
                secret.encode(),
                f"{host}\naaron\nmanager\ngmk01-ubuntu\n{ts}".encode(),
                hashlib.sha256,
            ).hexdigest()
            hdrs = {
                "Host": host,
                "X-Forwarded-Proto": "https",
                "X-Aether-User": "aaron",
                "X-Aether-Role": "manager",
                "X-Aether-Device": "gmk01-ubuntu",
                "X-Aether-Auth-Ts": str(ts),
                "X-Aether-Auth-Sig": sig,
            }
            with patch.dict(
                os.environ,
                {
                    "SERVER_CONSOLE_TRUSTED_GATEWAY_IPS": "testclient",
                    "SERVER_CONSOLE_TRUSTED_SECRET_FILE": str(sec_file),
                },
            ):
                os.environ.pop("SERVER_CONSOLE_NO_AUTH", None)
                r = self.client.get("/api/auth", headers=hdrs)
                self.assertEqual(r.status_code, 200)
                self.assertTrue(r.json()["authenticated"])
                self.assertEqual(r.json()["mode"], "gateway")
                self.assertEqual(self.client.get("/api/tools", headers=hdrs).status_code, 200)
                # Forged signature fails
                self.assertEqual(self.client.get("/api/tools", headers={**hdrs, "X-Aether-Auth-Sig": "0" * 64}).status_code, 401)
                # Cross-site Origin rejected
                self.assertEqual(
                    self.client.post("/api/logout", headers={**hdrs, "Origin": "https://evil.example", "X-Server-Console": "1"}).status_code,
                    403,
                )
                # Missing CSRF header rejected
                self.assertEqual(
                    self.client.post("/api/logout", headers={**hdrs, "Origin": f"https://{host}"}).status_code,
                    403,
                )
                # Valid Origin + CSRF succeeds
                self.assertEqual(
                    self.client.post("/api/logout", headers={**hdrs, "Origin": f"https://{host}", "X-Server-Console": "1"}).status_code,
                    200,
                )
                # Untrusted peer cannot spoof headers
                with patch.dict(os.environ, {"SERVER_CONSOLE_TRUSTED_GATEWAY_IPS": "10.77.1.1"}):
                    self.assertEqual(self.client.get("/api/tools", headers=hdrs).status_code, 401)


if __name__ == "__main__":
    unittest.main()
