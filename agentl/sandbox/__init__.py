"""Bacs à sable pour les hôtes AGENT-L.

``agentl.sandbox`` donne à un hôte un monde **jetable** où agir : une VM Linux
(unkernel) sans réseau, restaurable par snapshot. Les effets d'un outil y ont
lieu au lieu de la machine réelle ; le ``.agent`` garde la décision.

Le cœur d'AGENT-L ne dépend pas de ce module : il exige Node ≥ 24.20 et un
SDK npm posé par ``agentl sandbox install``.
"""
from .unkernel import (BridgeError, ExecResult, UnkernelVM, install,
                       is_installed, runtime_dir, status)

__all__ = ["BridgeError", "ExecResult", "UnkernelVM", "install",
           "is_installed", "runtime_dir", "status"]
