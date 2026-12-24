"""VM Linux jetable pour les hôtes AGENT-L, via unkernel.

`unkernel <https://github.com/pithings/unkernel>`_ exécute un vrai noyau Linux
compilé en WebAssembly. Le pont Node livré avec ce paquet
(``bridge/vm_bridge.mjs``) le pilote ; :class:`UnkernelVM` lui parle en JSON,
une ligne par requête. La VM :

- n'a **jamais** de réseau (le pont refuse toute option réseau) ;
- tourne en mémoire : rien de ce qu'elle écrit n'atteint le disque de l'hôte ;
- disparaît avec le pont (``close()``, ``with``, ou fin du processus Python).

Le SDK unkernel est un paquet npm : il n'est pas embarqué dans la roue Python.
``agentl sandbox install`` (ou :func:`install`) le pose une fois, à la version
épinglée par ``bridge/package-lock.json``, dans le cache de l'utilisateur.

Ce module ne prend aucune décision : il transporte des requêtes et rend des
faits (sortie, code de retour, identifiant de snapshot) ou lève
:class:`BridgeError`. Ce qu'il faut en faire appartient au programme ``.agent``.

Exemple ::

    from agentl.sandbox import UnkernelVM

    with UnkernelVM() as vm:
        vm.boot()
        snap = vm.snapshot()
        print(vm.exec("uname", ["-a"]).stdout)
        vm.restore(snap)
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional, Sequence

PACKAGED_BRIDGE = Path(__file__).resolve().parent / "bridge"
BRIDGE_FILES = ("vm_bridge.mjs", "package.json", "package-lock.json")
MIN_NODE = (24, 20)


class BridgeError(RuntimeError):
    """Une requête a échoué dans le pont ou dans la VM.

    ``code`` vaut par exemple ``ENOVM`` (pas de VM, ou VM qui s'est arrêtée),
    ``EINVAL`` (requête hors limites), ``EREMOTE`` (programme introuvable dans
    la VM), ``ENOENT`` (snapshot ou Node absent, SDK absent ou périmé),
    ``ETIMEDOUT`` (programme tué à son délai, ou pont figé), ``ENOBUFS``
    (programme tué, sortie trop grande).
    """

    def __init__(self, code: Optional[str], message: str, name: str = "BridgeError",
                 detail: Optional[dict] = None):
        super().__init__(f"{code or name}: {message}")
        self.code = code
        self.name = name
        self.detail = detail or {}


@dataclass(frozen=True)
class ExecResult:
    stdout: str
    stderr: str
    exit_code: Optional[int]   # None quand un signal a terminé le programme
    signal: Optional[int]
    ms: int


# ------------------------------------------------------------- installation

def _lock_digest() -> str:
    return hashlib.sha256((PACKAGED_BRIDGE / "package-lock.json").read_bytes()).hexdigest()[:12]


def runtime_dir() -> Path:
    """Répertoire où vit le pont installé (un par version épinglée du SDK).

    ``$AGENTL_SANDBOX_HOME`` le désigne explicitement ; sinon
    ``$XDG_CACHE_HOME/agentl/sandbox`` (défaut ``~/.cache``).
    """
    explicit = os.environ.get("AGENTL_SANDBOX_HOME")
    if explicit:
        return Path(explicit).expanduser()
    cache = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache")
    return cache / "agentl" / "sandbox" / f"unkernel-{_lock_digest()}"


def _sync_bridge_files(target: Path) -> None:
    """Recopie le pont livré par le paquet s'il a changé (mise à jour d'agentl)."""
    target.mkdir(parents=True, exist_ok=True)
    for name in BRIDGE_FILES:
        src, dst = PACKAGED_BRIDGE / name, target / name
        data = src.read_bytes()
        if not dst.is_file() or dst.read_bytes() != data:
            dst.write_bytes(data)


def node_binary() -> str:
    """Chemin d'un Node ≥ 24.20 (``$AGENTL_SANDBOX_NODE`` ou ``PATH``)."""
    node = os.environ.get("AGENTL_SANDBOX_NODE") or shutil.which("node")
    if not node:
        raise BridgeError("ENOENT", "Node introuvable (PATH ou $AGENTL_SANDBOX_NODE)")
    out = subprocess.run([node, "--version"], capture_output=True, text=True,
                         timeout=10).stdout.strip()
    try:
        major, minor = (int(x) for x in out.lstrip("v").split(".")[:2])
    except ValueError as exc:
        raise BridgeError("ENOENT", f"version de Node illisible : {out!r}") from exc
    # Prérequis du SDK unkernel (JSPI) : sous ce seuil le pont ne démarre pas.
    if (major, minor) < MIN_NODE:
        raise BridgeError("ENOTSUP", f"Node {out} : unkernel exige Node "
                                     f"{MIN_NODE[0]}.{MIN_NODE[1]} ou plus")
    return node


def _npm_binary(node: str) -> str:
    beside = Path(node).resolve().parent / "npm"
    npm = str(beside) if beside.is_file() else shutil.which("npm")
    if not npm:
        raise BridgeError("ENOENT", "npm introuvable")
    return npm


def pinned_version() -> str:
    """Version du SDK épinglée par le verrou livré avec ce paquet."""
    lock = json.loads((PACKAGED_BRIDGE / "package-lock.json").read_text(encoding="utf-8"))
    return lock["packages"]["node_modules/unkernel"]["version"]


def installed_version() -> Optional[str]:
    """Version du SDK présente dans :func:`runtime_dir`, ``None`` si aucune n'est lisible."""
    pkg = runtime_dir() / "node_modules" / "unkernel" / "package.json"
    try:
        return json.loads(pkg.read_text(encoding="utf-8")).get("version")
    except (OSError, ValueError, AttributeError):
        return None


def is_installed() -> bool:
    """Vrai si le SDK est là **à la version épinglée**.

    ``$AGENTL_SANDBOX_HOME`` désigne un répertoire fixe, qui peut garder le SDK
    d'une version précédente d'agentl.
    """
    return installed_version() == pinned_version()


def install(*, quiet: bool = False) -> Path:
    """Installe le SDK unkernel à la version épinglée (``npm ci``, sans script).

    Idempotent : ne refait rien si cette version est déjà là, remplace toute
    autre. Rend le répertoire du pont.
    """
    target = runtime_dir()
    _sync_bridge_files(target)
    if is_installed():
        return target
    node = node_binary()
    cmd = [_npm_binary(node), "ci", "--omit=dev", "--ignore-scripts",
           "--no-audit", "--no-fund", "--no-update-notifier"]
    if quiet:
        cmd.append("--silent")
    env = dict(os.environ)
    env["PATH"] = str(Path(node).resolve().parent) + os.pathsep + env.get("PATH", "")
    done = subprocess.run(cmd, cwd=str(target), env=env)
    if done.returncode != 0 or not is_installed():
        raise BridgeError("EIO", f"`npm ci` a échoué dans {target} (code {done.returncode})")
    return target


def status() -> dict:
    """État de l'installation, sans rien démarrer ni télécharger."""
    info: dict[str, Any] = {"runtime_dir": str(runtime_dir()), "installed": is_installed()}
    try:
        info["node"] = node_binary()
        info["node_ok"] = True
    except BridgeError as exc:
        info["node"], info["node_ok"] = str(exc), False
    found = installed_version()
    if found is not None:
        info["sdk_version"] = found
    info["pinned_version"] = pinned_version()
    return info


# ----------------------------------------------------------------- client

class UnkernelVM:
    """Une VM unkernel pilotée par le pont Node. Une requête à la fois."""

    def __init__(self, *, stderr: Any = None, request_timeout: float = 180.0):
        bridge_dir = runtime_dir()
        if not is_installed():
            found = installed_version()
            what = f"en version {found}, {pinned_version()} attendue" if found else "absent"
            raise BridgeError("ENOENT", f"SDK unkernel {what} : lancer `agentl sandbox install`")
        _sync_bridge_files(bridge_dir)
        self._timeout = request_timeout
        self._lock = threading.Lock()
        self._next_id = 0
        self._proc = subprocess.Popen(
            [node_binary(), str(bridge_dir / "vm_bridge.mjs")],
            cwd=str(bridge_dir),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=stderr if stderr is not None else subprocess.DEVNULL,
            text=True,
            encoding="utf-8",
            bufsize=1,
        )

    # ------------------------------------------------------------ transport

    def _request(self, op: str, **fields: Any) -> Any:
        if "id" in fields or "op" in fields:
            raise BridgeError("EINVAL", "`id` et `op` sont réservés au protocole")
        with self._lock:
            if self._proc.poll() is not None:
                raise BridgeError("EPIPE", f"le pont est arrêté (code {self._proc.returncode})")
            self._next_id += 1
            rid = self._next_id
            line = json.dumps({"id": rid, "op": op, **fields}, ensure_ascii=False)
            try:
                self._proc.stdin.write(line + "\n")
                self._proc.stdin.flush()
            except BrokenPipeError as exc:
                raise BridgeError("EPIPE", "le pont ne lit plus ses requêtes") from exc
            answer = self._read_line()
            if answer is None:
                raise BridgeError("EPIPE", f"le pont s'est arrêté pendant « {op} »")
            msg = json.loads(answer)
            if msg.get("id") != rid:
                raise BridgeError("EPROTO", f"réponse {msg.get('id')} reçue pour la requête {rid}")
            if not msg.get("ok"):
                err = msg.get("error") or {}
                raise BridgeError(err.get("code"), err.get("message", "erreur inconnue"),
                                  err.get("name", "BridgeError"), err)
            return msg.get("result")

    def _read_line(self) -> Optional[str]:
        # readline() sans délai bloquerait pour toujours sur un pont figé :
        # on lit dans un fil et on abandonne (en tuant le pont) au-delà du délai.
        box: list = []
        reader = threading.Thread(target=lambda: box.append(self._proc.stdout.readline()),
                                  daemon=True)
        reader.start()
        reader.join(self._timeout)
        if reader.is_alive():
            self.kill()
            raise BridgeError("ETIMEDOUT", f"aucune réponse du pont en {self._timeout:.0f} s ; pont arrêté")
        line = box[0] if box else ""
        return line or None

    # ---------------------------------------------------------- opérations

    def boot(self, distro: str = "alpine", memory_mib: int = 512, cpus: int = 1) -> dict:
        return self._request("boot", distro=distro, memoryMiB=memory_mib, cpus=cpus)

    def ping(self) -> dict:
        return self._request("ping")

    def exec(self, cmd: str, args: Sequence[str] = (), *, user: Optional[str] = None,
             cwd: Optional[str] = None, env: Optional[dict] = None,
             input: Optional[str] = None, timeout_ms: int = 30_000) -> ExecResult:
        fields: dict[str, Any] = {"cmd": cmd, "args": list(args), "timeoutMs": timeout_ms}
        for key, value in (("user", user), ("cwd", cwd), ("env", env), ("input", input)):
            if value is not None:
                fields[key] = value
        r = self._request("exec", **fields)
        return ExecResult(r["stdout"], r["stderr"], r["exitCode"], r["signal"], r["ms"])

    def sh(self, script: str, **kw: Any) -> ExecResult:
        """``sh -c script`` dans la VM."""
        return self.exec("sh", ["-c", script], **kw)

    def snapshot(self) -> str:
        """Prend un point de restauration ; la VM continue de tourner. Rend son identifiant."""
        return self._request("snapshot")["id"]

    def restore(self, snapshot_id: str) -> dict:
        """Remplace la VM en service par l'état du snapshot (qui reste réutilisable)."""
        return self._request("restore", snapshot=snapshot_id)

    def drop(self, snapshot_id: str) -> bool:
        return self._request("drop", snapshot=snapshot_id)["dropped"]

    # ---------------------------------------------------------- cycle de vie

    def close(self) -> None:
        if self._proc.poll() is not None:
            return
        try:
            self._request("shutdown")
        except BridgeError:
            pass
        try:
            self._proc.stdin.close()
            self._proc.wait(timeout=15)
        except (OSError, subprocess.TimeoutExpired):
            self.kill()

    def kill(self) -> None:
        if self._proc.poll() is None:
            self._proc.kill()
            self._proc.wait(timeout=5)

    def __enter__(self) -> "UnkernelVM":
        return self

    def __exit__(self, *exc: Any) -> None:
        self.close()
