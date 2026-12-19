import unittest

from server import main


class ConsoleScope(unittest.TestCase):
    def test_proxy_is_external(self):
        paths = {route.path for route in main.app.routes if hasattr(route, "path")}
        self.assertIn("/api/tools", paths)
        self.assertFalse(any(path.startswith("/api/mihomo") for path in paths))
        tools = main.tools()
        self.assertIn("zellij", tools)
        self.assertNotIn("mihomo", tools)
