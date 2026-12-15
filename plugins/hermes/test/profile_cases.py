"""Two profiles in one gateway load the same plugin folder. Only Hermes and the CLI are stand-ins."""
import importlib.util
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

PLUGIN = Path(__file__).resolve().parent.parent


def cli(name):
    return f'"{sys.executable}" "{__file__}" --child {name}'


def start_child(adapter):
    hello = adapter.bridge.start()
    with adapter.bridge._proc:  # Close the test child's output pipes after it exits.
        adapter.bridge.close()
    return hello


def child():
    for line in sys.stdin:
        request = json.loads(line)
        result = {"cli": sys.argv[2], "home": os.getenv("OPEN_ARTIFACTS_HOME"),
                  "token": os.getenv("OPEN_ARTIFACTS_REMOTE_TOKEN"), "other": os.getenv("OTHER_SECRET")}
        print(json.dumps({"id": request["id"], "result": result}), flush=True)


class Profiles(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.launch = self.root / "gateway"
        env = {k: v for k, v in os.environ.items() if not k.startswith(("OPEN_ARTIFACT_", "OPEN_ARTIFACTS_"))}
        env.pop("OTHER_SECRET", None)
        env.update(HERMES_HOME=str(self.launch), OPEN_ARTIFACTS_HOME=str(self.root / "shared"),
                   OPEN_ARTIFACTS_CLI=cli("gateway"), OPEN_ARTIFACT_REMOTE_TOKEN="launch-only")
        scope = patch.dict(os.environ, env, clear=True)
        scope.start()
        self.addCleanup(scope.stop)

    def load(self, name, settings):
        home = self.root / name
        constants = SimpleNamespace(get_hermes_home=lambda: home, get_routing_process_hermes_home=lambda: self.launch,
                                    hermes_home_key=str)

        def profile_settings(path):
            self.assertEqual(path, home)
            return {**settings, "OTHER_SECRET": "unrelated"}

        secrets = SimpleNamespace(build_profile_secret_scope=profile_settings)
        local = SimpleNamespace(served_profile_child_env=lambda target_home: {**os.environ, "HERMES_HOME": str(target_home)})
        modules = {"hermes_constants": constants, "agent.secret_scope": secrets, "tools.environments.local": local}
        with patch.dict(sys.modules, modules):
            spec = importlib.util.spec_from_file_location("plugin_" + name, PLUGIN / "__init__.py")
            module = importlib.util.module_from_spec(spec)
            sys.modules[spec.name] = module
            spec.loader.exec_module(module)
            module.register(Mock(_manager=None))
            adapter = module._ADAPTER
            self.addCleanup(adapter.stop)
            return adapter

    def test_sessions_survive_both_profiles_saving(self):
        adapters = {name: self.load(name, {}) for name in ("alice", "bob")}
        for name, adapter in adapters.items():
            adapter.bridge = Mock(alive=True)
            adapter.bridge.request.return_value = {}
            adapter.ensure_attached(name, str(self.root))
        for name, adapter in adapters.items():
            self.assertEqual(list(adapter._load_sessions()), [name])
            self.assertEqual(adapter.data_dir, self.root / name / "plugin_data" / "open-artifacts")

    def test_each_child_starts_with_its_profiles_account_and_command(self):
        adapters = {name: self.load(name, {"OPEN_ARTIFACTS_HOME": str(self.root / name / "library"),
                                           "OPEN_ARTIFACTS_CLI": cli(name)}) for name in ("alice", "bob")}
        for name, adapter in adapters.items():
            # The supervisor starts the child after Hermes has left the registration context.
            self.assertEqual(start_child(adapter), {"cli": name, "home": str(self.root / name / "library"),
                                                    "token": None, "other": None})
        self.assertNotIn("OPEN_ARTIFACTS_REMOTE_TOKEN", os.environ)
        self.assertEqual(os.environ["OPEN_ARTIFACTS_HOME"], str(self.root / "shared"))

    def test_launch_profile_keeps_its_account(self):
        adapter = self.load("gateway", {})
        self.assertEqual(start_child(adapter), {"cli": "gateway", "home": str(self.root / "shared"),
                                               "token": "launch-only", "other": None})

    def test_unconfigured_profile_does_not_use_the_launch_account(self):
        adapter = self.load("carol", {"OPEN_ARTIFACT_CLI": cli("carol")})
        self.assertEqual(start_child(adapter), {"cli": "carol", "home": str(adapter.data_dir / "runtime"),
                                                "token": None, "other": None})


if __name__ == "__main__":
    if "--child" in sys.argv:
        child()
    else:
        unittest.main()
