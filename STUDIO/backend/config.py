from __future__ import annotations

import os
import re
import sys
from pathlib import Path


STUDIO_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = STUDIO_ROOT.parent

# Le dépôt n'est pas installé : le rendre importable ici permet de lire la
# version réelle du paquet et du contrat d'auteur plutôt que de les recopier.
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))


def load_env_files() -> list[Path]:
    """Charge `STUDIO/.env` puis `AGENT-L/.env`.

    Une variable déjà présente dans l'environnement gagne toujours : le
    fichier complète, il ne redéfinit pas ce que l'opérateur a exporté.
    """
    loaded: list[Path] = []
    for candidate in (STUDIO_ROOT / ".env", REPO_ROOT / ".env"):
        if not candidate.is_file():
            continue
        try:
            lines = candidate.read_text(encoding="utf-8").splitlines()
        except OSError:
            continue
        for raw in lines:
            line = raw.strip().removeprefix("export ").strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            name, _, value = line.partition("=")
            name = name.strip()
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1]
            if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", name) and name not in os.environ:
                os.environ[name] = value
        loaded.append(candidate)
    return loaded


load_env_files()

DATA_ROOT = Path(
    os.environ.get("AGENTL_STUDIO_DATA_DIR", STUDIO_ROOT / ".data")
).expanduser().resolve()
PROJECTS_ROOT = DATA_ROOT / "projects"
RUNS_ROOT = DATA_ROOT / "runs"
DB_PATH = DATA_ROOT / "studio.sqlite3"

GRAMMAR_CONTRACT = REPO_ROOT / "SKILLS/agentl-author/references/generated/grammar-contract.md"
AUTHOR_SKILL = REPO_ROOT / "SKILLS/agentl-author/SKILL.md"
SYSTEM_SKILLS_ROOT = REPO_ROOT / "SKILLS"


def ensure_data_dirs() -> None:
    for path in (DATA_ROOT, PROJECTS_ROOT, RUNS_ROOT):
        path.mkdir(parents=True, exist_ok=True)


def safe_child(root: Path, *parts: str) -> Path:
    """Resolve a path and reject attempts to escape its assigned root."""
    target = root.joinpath(*parts).resolve()
    if target != root and root not in target.parents:
        raise ValueError("Chemin hors de l’espace de travail")
    return target


def agentl_version() -> str:
    """Version réelle du paquet, jamais une constante recopiée."""
    try:
        from agentl import __version__

        return str(__version__)
    except Exception:  # pragma: no cover - dépôt incomplet
        return "inconnue"


def authoring_contract_version() -> str:
    """Version du contrat d'auteur, lue dans le contrat généré."""
    try:
        text = GRAMMAR_CONTRACT.read_text(encoding="utf-8")
    except OSError:  # pragma: no cover - contrat absent
        return "inconnue"
    match = re.search(r"Contrat d'auteur\s*:\s*`([^`]+)`", text)
    return match.group(1) if match else "inconnue"


#: Noms de variables d'environnement acceptés pour une clé runtime. Un nom
#: libre transformait le réglage en canal d'exfiltration : le projet pouvait
#: nommer n'importe quel secret du serveur — `AWS_SECRET_ACCESS_KEY`, par
#: exemple — et l'adaptateur l'aurait envoyé à l'URL de base déclarée. Une
#: liste explicite, plus le suffixe `_API_KEY` qui ne désigne rien d'autre
#: qu'une clé de fournisseur, plus ce que l'opérateur ajoute lui-même.
API_KEY_ENV_ALLOWLIST = {
    "GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY",
}
API_KEY_ENV_PATTERN = r"^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_API_KEY$"


def allowed_key_envs() -> set[str]:
    extra = os.environ.get("AGENTL_STUDIO_EXTRA_KEY_ENVS", "")
    return API_KEY_ENV_ALLOWLIST | {
        name.strip() for name in extra.split(",") if name.strip()
    }


def key_env_allowed(name: str) -> bool:
    return name in allowed_key_envs() or bool(re.fullmatch(API_KEY_ENV_PATTERN, name))


#: Variables transmises aux sous-processus (portes, runs, agents auteurs).
#: L'hôte d'un projet est du code écrit par un LLM : il ne reçoit pas tout
#: l'environnement du serveur, seulement ce qui fait tourner un processus et
#: les clés que le projet nomme réellement. `AGENTL_STUDIO_PASS_ENV`
#: (noms séparés par des virgules) élargit la liste quand l'opérateur le veut.
SUBPROCESS_ENV_NAMES = {
    "PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LANGUAGE", "TERM", "TZ",
    "TMPDIR", "TEMP", "TMP", "VIRTUAL_ENV", "PYTHONHOME", "PYTHONIOENCODING",
    "SSL_CERT_FILE", "SSL_CERT_DIR", "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE",
    "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy",
}
SUBPROCESS_ENV_PREFIXES = ("LC_", "XDG_", "AGENTL_")
#: Jamais transmis, même par préfixe : le jeton protège l'API du Studio.
SUBPROCESS_ENV_DENIED = {"AGENTL_STUDIO_TOKEN"}


def subprocess_env(
    keys: "set[str] | frozenset[str]" = frozenset(),
    prefixes: tuple[str, ...] = (),
) -> dict[str, str]:
    """Environnement minimal d'un sous-processus, plus les clés demandées.

    Une clé demandée n'est transmise que si son nom est admis comme clé de
    fournisseur (`key_env_allowed`). `prefixes` sert aux CLI auteurs, dont
    la configuration vit sous `CODEX_*` ou `CLAUDE_*` / `ANTHROPIC_*`.
    """
    extra = {name.strip() for name in
             os.environ.get("AGENTL_STUDIO_PASS_ENV", "").split(",") if name.strip()}
    wanted = {name for name in keys if key_env_allowed(name)}
    env = {
        name: value for name, value in os.environ.items()
        if name not in SUBPROCESS_ENV_DENIED and (
            name in SUBPROCESS_ENV_NAMES or name in extra or name in wanted
            or name.startswith(SUBPROCESS_ENV_PREFIXES + prefixes))
    }
    current = env.get("PYTHONPATH") or os.environ.get("PYTHONPATH", "")
    env["PYTHONPATH"] = str(REPO_ROOT) + (os.pathsep + current if current else "")
    env["PYTHONUNBUFFERED"] = "1"
    return env
