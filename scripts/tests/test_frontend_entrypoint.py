"""Unit tests for docker/frontend-entrypoint.sh IP allowlist generation."""

# ruff: noqa: S603, S607

from __future__ import annotations

import os
import subprocess
import tempfile
import unittest
from pathlib import Path

ENTRYPOINT = Path(__file__).resolve().parents[2] / "docker/frontend-entrypoint.sh"


class FrontendEntrypointTests(unittest.TestCase):
    def _run(self, allowed_ips: str | None = None) -> tuple[subprocess.CompletedProcess[str], str]:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            htpasswd = tmp_path / ".htpasswd"
            allowed_file = tmp_path / "allowed-ips.inc"
            env = {
                **os.environ,
                "DOCKFLARE_BASIC_AUTH_USER": "admin",
                "DOCKFLARE_BASIC_AUTH_PASSWORD": "test-password",
                "DOCKFLARE_HTPASSWD_FILE": str(htpasswd),
                "DOCKFLARE_ALLOWED_IPS_FILE": str(allowed_file),
                "DOCKFLARE_ENTRYPOINT_DRY_RUN": "1",
            }
            if allowed_ips is not None:
                env["DOCKFLARE_ALLOWED_IPS"] = allowed_ips
            else:
                env.pop("DOCKFLARE_ALLOWED_IPS", None)

            result = subprocess.run(
                ["sh", str(ENTRYPOINT)],
                capture_output=True,
                text=True,
                env=env,
                timeout=10,
            )
            content = allowed_file.read_text() if allowed_file.exists() else ""
            return result, content

    def test_empty_allowed_ips_produces_empty_include_file(self) -> None:
        result, content = self._run()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(content, "")

    def test_renders_ipv4_ipv6_and_cidr_entries(self) -> None:
        result, content = self._run("203.0.113.10, 2001:db8::1, 198.51.100.0/24")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(
            content,
            "allow 203.0.113.10;\nallow 2001:db8::1;\nallow 198.51.100.0/24;\n",
        )

    def test_rejects_directive_injection_in_allowed_ips(self) -> None:
        result, _ = self._run("203.0.113.10;allow")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Invalid entry in DOCKFLARE_ALLOWED_IPS", result.stderr)


if __name__ == "__main__":
    unittest.main()
