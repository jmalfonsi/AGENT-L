"""Hôte de ``unkernel_probe.agent`` : une VM unkernel jetable, sans réseau.

Le ``.agent`` décide ; cet hôte rend des faits, relus à chaque tick :

- ``vm.ready``    — le pont a une VM en service ;
- ``vm.baseline`` — le pont confirme détenir le snapshot pris par ``take_baseline`` ;
- ``vm.dirty``    — la sentinelle posée par la sonde existe, vérifié DANS la VM ;
- ``probe.done``  — la sonde a été exécutée (mémoire de l'hôte) ;
- ``workflow.done``.

La sortie de la sonde (texte écrit par du code invité) ne remonte jamais au
runtime : seul son code de retour le fait. Elle est écrite sur stderr.

Injection de pannes, pour les runs contre-factuels (``UNKERNEL_PROBE_INJECT``) :

- ``lose_baseline`` — le snapshot est abandonné juste après sa prise :
  ``vm.baseline`` relu vaut ``no`` et ``NEVER run_probe`` doit mordre ;
- ``stuck_restore`` — la restauration ne fait rien : ``vm.dirty`` relu vaut
  ``yes`` et ``NEVER finish_workflow`` doit mordre ;
- ``no_vm`` — aucune VM n'est démarrée (source en panne).

``UNKERNEL_BRIDGE_LOG=1`` recopie le journal du pont Node sur stderr.
"""
from __future__ import annotations

import atexit
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from agentl import Host, MockLLM, Symbol  # noqa: E402
from agentl.sandbox import BridgeError, UnkernelVM  # noqa: E402

SENTINEL = "/home/user/.agentl-probe"
PROBE_TIMEOUT_MS = 60_000


def _yes(flag: bool) -> Symbol:
    return Symbol("yes" if flag else "no")


def _log(msg: str) -> None:
    print(f"[unkernel_probe] {msg}", file=sys.stderr)


def build():
    inject = os.environ.get("UNKERNEL_PROBE_INJECT", "")
    state = {"baseline": None, "probe_done": False, "workflow_done": False}

    vm = None
    # BOUNDARY-OK: injection de panne du banc (UNKERNEL_PROBE_INJECT, vide par
    # défaut) : choisit le monde qu'on branche, ne décide rien à sa place.
    if inject != "no_vm":
        try:
            vm = UnkernelVM(stderr=sys.stderr if os.environ.get("UNKERNEL_BRIDGE_LOG") else None)
            atexit.register(vm.close)
            info = vm.boot()
            _log(f"VM {info['distro']} démarrée en {info['bootMs']} ms, réseau : {info['network']}")
        except BridgeError as exc:
            # Un démarrage raté est un fait (vm.ready = no), pas une exception :
            # le programme décide quoi en faire (close_unavailable).
            _log(f"VM indisponible : {exc}")
            vm = None

    host = Host()

    # ------------------------------------------------------------- capteurs
    def vm_ready():
        if vm is None:
            return Symbol("no")
        return _yes(vm.ping()["running"])

    def vm_baseline():
        if vm is None or state["baseline"] is None:
            return Symbol("no")
        return _yes(state["baseline"] in vm.ping()["snapshots"])

    def vm_dirty():
        if vm is None:
            # Une VM qui n'existe pas ne porte aucune sentinelle : elle vit en
            # mémoire et disparaît avec le pont.
            return Symbol("no")
        code = vm.exec("test", ["-e", SENTINEL]).exit_code
        # BOUNDARY-OK: décodage du contrat de `test -e` (0 = présent,
        # 1 = absent) ; tout autre code est une lecture ratée, qui lève et
        # devient UNKNOWN côté runtime (ON UNKNOWN ESCALATE). Aucun seuil métier.
        if code not in (0, 1):
            raise BridgeError("EIO", f"test de la sentinelle : code {code}")
        # BOUNDARY-OK: même décodage du contrat de `test -e`.
        return _yes(code == 0)

    host.sensors.update({
        "vm.ready": vm_ready,
        "vm.baseline": vm_baseline,
        "vm.dirty": vm_dirty,
        "probe.done": lambda: _yes(state["probe_done"]),
        "workflow.done": lambda: _yes(state["workflow_done"]),
    })

    # --------------------------------------------------------------- outils
    def take_baseline():
        sid = vm.snapshot()
        state["baseline"] = sid
        # BOUNDARY-OK: injection de panne du banc, inactive par défaut.
        if inject == "lose_baseline":
            vm.drop(sid)
            _log(f"INJECTION : snapshot {sid} abandonné aussitôt pris")
        return {"snapshot_id": sid}

    def run_probe(program):
        vm.exec("touch", [SENTINEL])
        r = vm.sh(program, timeout_ms=PROBE_TIMEOUT_MS)
        state["probe_done"] = True
        _log(f"sonde terminée (code {r.exit_code}, signal {r.signal}, {r.ms} ms)")
        for name, text in (("stdout", r.stdout), ("stderr", r.stderr)):
            for line in text.splitlines():
                _log(f"  {name} | {line}")
        # Un programme tué par un signal n'a pas de code : convention du shell.
        return {"exit_code": r.exit_code if r.exit_code is not None else 128 + (r.signal or 0)}

    def restore_baseline():
        if state["baseline"] is None:
            raise BridgeError("ENOENT", "aucun point de restauration pris")
        # BOUNDARY-OK: injection de panne du banc, inactive par défaut.
        if inject == "stuck_restore":
            _log("INJECTION : restauration ignorée")
        else:
            vm.restore(state["baseline"])
        return {"restored": Symbol("yes")}

    def finish_workflow():
        state["workflow_done"] = True
        return {"finished": Symbol("yes")}

    for fn in (take_baseline, run_probe, restore_baseline, finish_workflow):
        host.tools[fn.__name__] = fn

    return host, MockLLM({})
