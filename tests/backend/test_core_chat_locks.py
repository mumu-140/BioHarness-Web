"""Ordinary chats share the "~chat" route id but not a Core mutation lock."""
import asyncio

from bioharness_web.core import CoreHost
from bioharness_web.settings import CHAT_ROUTE, Settings, Workspace

from conftest import TOKEN


class BlockingRunner:
    env_passthrough = ()

    def __init__(self):
        self.started: list[str] = []
        self.release = asyncio.Event()

    async def run_json(self, argv, payload, **_kw):
        self.started.append(argv[2])
        await self.release.wait()
        return {"ok": True}


async def test_science_begin_in_two_chat_directories_is_not_serialized(tmp_path):
    first, second = tmp_path / "conv-0000000000000001", tmp_path / "conv-0000000000000002"
    first.mkdir()
    second.mkdir()
    settings = Settings(service_id="fixture", access_token=TOKEN, workspaces={})
    runner = BlockingRunner()
    core = CoreHost(settings, runner)
    calls = [asyncio.ensure_future(core.call(Workspace(CHAT_ROUTE, path, (path,)), "science_begin",
                                             {"question": "synthetic"}))
             for path in (first, second)]
    # Let both tasks run until they block; a shared lock would hold the second one back.
    for _ in range(20):
        await asyncio.sleep(0)
    assert not any(call.done() for call in calls)
    assert sorted(runner.started) == [f"--workspace={first}", f"--workspace={second}"]
    runner.release.set()
    assert await asyncio.gather(*calls) == [{"ok": True}, {"ok": True}]
