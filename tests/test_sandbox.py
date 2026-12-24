"""agentl.sandbox : la VM unkernel, contre une vraie VM (Alpine en mémoire, sans réseau).

Les tests marqués ``vm`` sont ignorés si Node ≥ 24.20 ou le SDK
(``agentl sandbox install``) manquent. Le premier lancement télécharge l'image
Alpine dans ``~/.cache/unkernel``.
"""
from __future__ import annotations

import json
import os
import subprocess
import time

import pytest

from agentl.cli import main
from agentl.sandbox import BridgeError, UnkernelVM
from agentl.sandbox import unkernel as sbx


def _vm_unavailable():
    try:
        UnkernelVM().close()
    except BridgeError as exc:
        return str(exc)
    return None


_WHY = _vm_unavailable()
# En CI, le job « Bac à sable » pose Node 24 et le SDK : là, une VM absente est
# un échec, pas un saut silencieux.
if _WHY is not None and os.environ.get("AGENTL_SANDBOX_REQUIRED") == "1":
    raise RuntimeError(f"AGENTL_SANDBOX_REQUIRED=1 mais VM indisponible : {_WHY}")
needs_vm = pytest.mark.skipif(_WHY is not None, reason=f"VM unkernel indisponible : {_WHY}")


# ------------------------------------------------- sans VM (toujours joués)

def test_the_bridge_ships_inside_the_package():
    for name in sbx.BRIDGE_FILES:
        assert (sbx.PACKAGED_BRIDGE / name).is_file(), name
    lock = json.loads((sbx.PACKAGED_BRIDGE / "package-lock.json").read_text())
    pinned = lock["packages"]["node_modules/unkernel"]
    assert pinned["integrity"].startswith("sha512-")       # npm ci vérifie l'archive


def test_runtime_dir_is_keyed_by_the_pinned_lock(monkeypatch, tmp_path):
    monkeypatch.delenv("AGENTL_SANDBOX_HOME", raising=False)
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path))
    d = sbx.runtime_dir()
    assert d.parent == tmp_path / "agentl" / "sandbox"
    assert d.name == f"unkernel-{sbx._lock_digest()}"
    monkeypatch.setenv("AGENTL_SANDBOX_HOME", str(tmp_path / "ici"))
    assert sbx.runtime_dir() == tmp_path / "ici"


def test_a_stale_bridge_script_is_replaced(tmp_path):
    sbx._sync_bridge_files(tmp_path)
    (tmp_path / "vm_bridge.mjs").write_text("// ancienne version")
    sbx._sync_bridge_files(tmp_path)
    assert (tmp_path / "vm_bridge.mjs").read_bytes() == \
        (sbx.PACKAGED_BRIDGE / "vm_bridge.mjs").read_bytes()


def test_without_the_sdk_the_vm_refuses_to_start(monkeypatch, tmp_path):
    monkeypatch.setenv("AGENTL_SANDBOX_HOME", str(tmp_path))
    with pytest.raises(BridgeError) as e:
        UnkernelVM()
    assert e.value.code == "ENOENT" and "agentl sandbox install" in str(e.value)


def _fake_sdk(home, version):
    pkg = home / "node_modules" / "unkernel" / "package.json"
    pkg.parent.mkdir(parents=True, exist_ok=True)
    pkg.write_text(json.dumps({"name": "unkernel", "version": version}))


def test_an_sdk_of_another_version_is_not_the_installed_one(monkeypatch, tmp_path, capsys):
    monkeypatch.setenv("AGENTL_SANDBOX_HOME", str(tmp_path))
    _fake_sdk(tmp_path, "0.1.0-perime")
    assert not sbx.is_installed()
    with pytest.raises(BridgeError) as e:
        UnkernelVM()
    assert e.value.code == "ENOENT"
    assert "0.1.0-perime" in str(e.value) and sbx.pinned_version() in str(e.value)
    assert main(["sandbox", "status"]) == 1
    assert "agentl sandbox install" in capsys.readouterr().out


def test_install_replaces_an_sdk_of_another_version(monkeypatch, tmp_path):
    monkeypatch.setenv("AGENTL_SANDBOX_HOME", str(tmp_path))
    monkeypatch.setattr(sbx, "node_binary", lambda: "/n/existe/pas/node")
    monkeypatch.setattr(sbx, "_npm_binary", lambda node: "npm")
    calls = []

    def npm(cmd, cwd, env):
        calls.append(cmd[:2])
        _fake_sdk(tmp_path, sbx.pinned_version())
        return subprocess.CompletedProcess(cmd, 0)

    monkeypatch.setattr(sbx.subprocess, "run", npm)
    _fake_sdk(tmp_path, "0.1.0-perime")
    sbx.install()
    sbx.install()                                  # déjà à la bonne version
    assert calls == [["npm", "ci"]]


def test_an_old_node_is_refused(monkeypatch, tmp_path):
    fake = tmp_path / "node"
    fake.write_text("#!/bin/sh\necho v22.1.0\n")
    fake.chmod(0o755)
    monkeypatch.setenv("AGENTL_SANDBOX_NODE", str(fake))
    with pytest.raises(BridgeError) as e:
        sbx.node_binary()
    assert e.value.code == "ENOTSUP"


def test_cli_status_says_when_the_sdk_is_missing(monkeypatch, tmp_path, capsys):
    monkeypatch.setenv("AGENTL_SANDBOX_HOME", str(tmp_path))
    assert main(["sandbox", "status"]) == 1
    assert "agentl sandbox install" in capsys.readouterr().out


def test_cli_exec_without_a_command_is_a_usage_error(capsys):
    assert main(["sandbox", "exec"]) == 2


# ------------------------------------------------------------ vraie VM


@pytest.fixture(scope="module")
def vm():
    if _WHY is not None:
        pytest.skip(_WHY)
    with UnkernelVM() as v:
        info = v.boot()
        assert info["network"] is False
        yield v


def test_exec_runs_in_an_arm64_guest(vm):
    r = vm.exec("uname", ["-m"])
    assert (r.stdout.strip(), r.exit_code) == ("aarch64", 0)


def test_a_failing_program_is_a_result_not_an_error(vm):
    r = vm.sh("echo oups >&2; exit 3")
    assert (r.exit_code, r.stderr.strip()) == (3, "oups")


def test_a_missing_program_is_an_error(vm):
    with pytest.raises(BridgeError) as e:
        vm.exec("/n/existe/pas")
    assert e.value.code == "EREMOTE"


def test_the_guest_has_no_network_interface_but_loopback(vm):
    r = vm.sh("ls /sys/class/net")
    assert r.stdout.split() == ["lo"]


def test_restore_undoes_writes_and_the_snapshot_is_reusable(vm):
    vm.sh("rm -f /home/user/marque")
    snap = vm.snapshot()
    for _ in range(2):
        vm.sh("echo sale > /home/user/marque")
        assert vm.sh("test -e /home/user/marque").exit_code == 0
        vm.restore(snap)
        assert vm.sh("test -e /home/user/marque").exit_code == 1
    assert vm.drop(snap) is True


def test_a_command_past_its_deadline_is_killed(vm):
    t0 = time.monotonic()
    with pytest.raises(BridgeError) as e:
        vm.exec("sleep", ["30"], timeout_ms=1000)
    assert e.value.code == "ETIMEDOUT"
    assert time.monotonic() - t0 < 10
    assert vm.exec("true").exit_code == 0          # la VM sert encore


def _sleepers(vm):
    return {a.split()[-1] for a in vm.sh("ps -o args").stdout.splitlines()
            if a.startswith("sleep ")}


def test_what_an_interrupted_command_started_dies_with_it(vm):
    vm.sh("sleep 901 >/dev/null 2>&1 &")           # laissé là par un exec terminé
    for script, code in (
            ("sleep 902 & (sleep 903 &); sudo -n sleep 904 & sleep 30", "ETIMEDOUT"),
            ("sleep 905 & yes", "ENOBUFS")):
        with pytest.raises(BridgeError) as e:
            vm.sh(script, timeout_ms=3000)
        assert e.value.code == code and "peut-être" not in str(e.value)
        assert _sleepers(vm) == {"901"}
    vm.sh("pkill -f 'sleep 901'")


def test_exec_passes_input_environment_directory_and_user(vm):
    r = vm.exec("sh", ["-c", 'cat; echo "$X $PWD $(id -un)"; kill -TERM $$'],
                input="é\n", env={"X": "1"}, cwd="/tmp", user="root")
    assert (r.stdout, r.exit_code, r.signal) == ("é\n1 /tmp root\n", None, 15)
    gros = "x" * 1_000_000
    assert vm.exec("cat", input=gros).stdout == gros
    assert vm.exec("true", input=gros).exit_code == 0      # stdin jamais lu


def test_bad_requests_are_refused(vm):
    with pytest.raises(BridgeError) as e:
        vm.boot()
    assert e.value.code == "EBUSY"
    with pytest.raises(BridgeError) as e:
        vm.restore("s999")
    assert e.value.code == "ENOENT"
    with pytest.raises(BridgeError) as e:
        vm._request("exec", cmd="true", timeoutMs=10 ** 9)
    assert e.value.code == "EINVAL"
    with pytest.raises(BridgeError) as e:
        vm._request("eval", code="process.exit()")
    assert e.value.code == "ENOSYS"


@needs_vm
def test_exec_before_boot_is_refused():
    with UnkernelVM() as v, pytest.raises(BridgeError) as e:
        v.exec("true")
    assert e.value.code == "ENOVM"


@needs_vm
def test_a_guest_that_powers_off_leaves_no_ghost():
    def poweroff(v):
        with pytest.raises(BridgeError):
            v.exec("poweroff", ["-f"], user="root", timeout_ms=10_000)
        assert v.ping()["running"] is False
        with pytest.raises(BridgeError) as e:
            v.exec("true")
        assert e.value.code == "ENOVM" and "s'est arrêtée" in str(e.value)

    with UnkernelVM() as v:
        v.boot()
        snap = v.snapshot()
        poweroff(v)
        v.boot()                                   # plus d'EBUSY
        assert v.exec("true").exit_code == 0
        poweroff(v)
        v.restore(snap)
        assert v.exec("true").exit_code == 0


@needs_vm
def test_close_stops_the_bridge():
    v = UnkernelVM()
    v.boot()
    v.close()
    assert v._proc.poll() is not None
    with pytest.raises(BridgeError):
        v.ping()


@needs_vm
def test_cli_exec_returns_the_guest_exit_code(capfd):
    assert main(["sandbox", "exec", "--", "sh", "-c", "uname -m; exit 3"]) == 3
    assert capfd.readouterr().out.strip() == "aarch64"
