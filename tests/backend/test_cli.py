import asyncio
import sys

import pytest

from bioharness_web.cli import CliRunner, ToolError

PY = sys.executable


async def test_returns_the_json_object_even_on_a_nonzero_exit():
    code = ("import sys, json; d = json.load(sys.stdin); "
            "print(json.dumps({'ok': False, 'error': {'code': 'X', 'echo': d}})); sys.exit(1)")
    answer = await CliRunner().run_json([PY, "-c", code], {"request_id": "r1"})
    assert answer == {"ok": False, "error": {"code": "X", "echo": {"request_id": "r1"}}}


async def test_arguments_are_never_interpreted_by_a_shell(tmp_path):
    marker = tmp_path / "created"
    code = "import sys, json; print(json.dumps({'argv': sys.argv[1:]}))"
    hostile = f"x; touch {marker}"
    answer = await CliRunner().run_json([PY, "-c", code, hostile])
    assert answer == {"argv": [hostile]}
    assert not marker.exists()


async def test_non_json_output_is_a_tool_error_without_leaking_stderr():
    code = "import sys; sys.stderr.write('/secret/server/path'); print('not json')"
    with pytest.raises(ToolError) as caught:
        await CliRunner().run_json([PY, "-c", code])
    assert caught.value.code == "TOOL_BAD_OUTPUT"
    assert "/secret" not in caught.value.message


async def test_a_json_array_is_not_an_answer():
    with pytest.raises(ToolError) as caught:
        await CliRunner().run_json([PY, "-c", "print('[1]')"])
    assert caught.value.code == "TOOL_BAD_OUTPUT"


async def test_missing_executable():
    with pytest.raises(ToolError) as caught:
        await CliRunner().run_json(["/nonexistent/bioharness-tool"])
    assert caught.value.code == "TOOL_UNAVAILABLE"


async def test_old_cli_timeout_threshold_cannot_interrupt_a_valid_call():
    runner = CliRunner(timeout_seconds=0.001)
    code = "import time, json; time.sleep(0.03); print(json.dumps({'complete': True}))"
    assert await runner.run_json([PY, "-c", code]) == {"complete": True}
    assert await runner.run_json([PY, "-c", code], timeout=0.001) == {"complete": True}


async def test_old_cli_output_byte_threshold_cannot_discard_complete_json():
    runner = CliRunner(max_output_bytes=1000)
    code = "import json; print(json.dumps({'report': '科学数据' * 150000}))"
    answer = await runner.run_json([PY, "-c", code])
    assert answer["report"] == "科学数据" * 150000


async def test_old_cli_concurrency_threshold_cannot_serially_gate_tools(tmp_path):
    file = tmp_path / "completion.log"
    code = ("import sys, time\n"
            "open(sys.argv[1], 'a').write('start\\n'); time.sleep(0.15)\n"
            "open(sys.argv[1], 'a').write('end\\n'); print('{}')")
    runner = CliRunner(concurrency=1, timeout_seconds=0.001, max_output_bytes=1)
    await asyncio.gather(*(runner.run_json([PY, "-c", code, str(file)]) for _ in range(3)))
    rows = file.read_text().splitlines()
    assert rows.count("start") == rows.count("end") == 3
    assert rows[:3] == ["start"] * 3




async def test_the_child_sees_no_service_secret_and_no_inherited_override(monkeypatch):
    for name in ("BIOHARNESS_WEB_ACCESS_TOKEN", "OPENAI_API_KEY", "BIOHARNESS_STATE",
                 "BIOHARNESS_WORKSPACE", "BIOHARNESS_CONFIG", "CLAUDE_PROJECT_DIR"):
        monkeypatch.setenv(name, "secret-or-override")
    code = "import os, json; print(json.dumps(dict(os.environ)))"
    seen = await CliRunner().run_json([PY, "-c", code])
    assert "secret-or-override" not in seen.values()
    assert "PATH" in seen  # the installed CLIs still need to be found and run
