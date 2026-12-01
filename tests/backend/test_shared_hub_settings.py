import tempfile
import unittest
from pathlib import Path

from bioharness_web.settings import HubEndpoint, Settings, Workspace


class SharedHubSettingsTests(unittest.TestCase):
    def test_shared_listener_requires_distinct_workspace_credentials(self):
        with tempfile.TemporaryDirectory() as root:
            a, b = Path(root) / "a", Path(root) / "b"
            a.mkdir()
            b.mkdir()
            url = "http://127.0.0.1:27861/mcp"
            workspaces = {"a": Workspace("a", a, (a,)), "b": Workspace("b", b, (b,))}
            first = HubEndpoint(url, "a" * 32, "ws-a", "b" * 32)
            second = HubEndpoint(url, "c" * 32, "ws-b", "d" * 32)

            def settings(other):
                return Settings(service_id="test", access_token="e" * 32,
                                workspaces=workspaces, module_hubs={"a": first, "b": other})

            s = settings(second)
            self.assertEqual(s.module_servers(workspaces["a"])["bioharness-modules"], first)
            self.assertEqual(s.module_servers(workspaces["b"])["bioharness-modules"], second)
            for invalid in (
                HubEndpoint(url, "a" * 32, "ws-b", "d" * 32),
                HubEndpoint(url, "c" * 32, "ws-b", "b" * 32),
                HubEndpoint(url, "b" * 32, "ws-b", "d" * 32),
                HubEndpoint(url, "c" * 32),
                HubEndpoint(url, "c" * 32, "ws-a", "d" * 32),
            ):
                with self.subTest(invalid=invalid):
                    with self.assertRaises(ValueError):
                        settings(invalid)

    def test_default_shared_service_and_independent_mcp(self):
        with tempfile.TemporaryDirectory() as root:
            a, b = Path(root) / "a", Path(root) / "b"
            a.mkdir()
            b.mkdir()
            workspaces = {"a": Workspace("a", a, (a,)), "b": Workspace("b", b, (b,))}
            profile = HubEndpoint("http://127.0.0.1:27861/mcp", "a"*32,
                                  "ws-profile", "b"*32, execution_node="fixture")
            s = Settings(service_id="test", access_token="e"*32,
                         workspaces=workspaces, default_module_hub=profile,
                         mcp_servers={"user-provider": ("provider",), "old-managed": ("old",)},
                         managed_stdio_servers=("old-managed",))
            for workspace in workspaces.values():
                routes = s.module_servers(workspace)
                self.assertEqual(set(routes), {"bioharness-modules", "user-provider"})
                self.assertEqual(routes["bioharness-modules"].execution_path, str(workspace.path))
                self.assertEqual(routes["bioharness-modules"].manager_workspace_id, "ws-profile")
                self.assertEqual(routes["user-provider"], ("provider",))
            self.assertIsNone(profile.execution_path)
