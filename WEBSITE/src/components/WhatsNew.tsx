import React, { useState } from 'react';
import {
  Sparkles, ShieldCheck, EyeOff, PlugZap, Infinity as InfinityIcon, Plug,
  Timer, Network, Crosshair, FileSignature, AlertTriangle, Trash2, ArrowRight,
  KeyRound, DatabaseBackup, Fingerprint, Workflow, Scale, Gavel, Gauge, Dna, Box
} from 'lucide-react';
import { AgentLText } from './AgentLLogo';

interface Entry {
  version: string;
  tag: string;
  tone: 'cyan' | 'amber' | 'rose' | 'emerald' | 'purple';
  icon: React.ElementType;
  title: string;
  spec?: string;
  body: string;
  codes?: string[];
  snippet?: string;
}

interface WhatsNewProps {
  compact?: boolean;
  onViewAll?: () => void;
}

const TONES: Record<Entry['tone'], { chip: string; border: string; icon: string }> = {
  cyan: {
    chip: 'text-cyan-300 bg-cyan-500/10 border-cyan-500/30',
    border: 'hover:border-cyan-500/40',
    icon: 'text-cyan-400'
  },
  amber: {
    chip: 'text-amber-300 bg-amber-500/10 border-amber-500/30',
    border: 'hover:border-amber-500/40',
    icon: 'text-amber-400'
  },
  rose: {
    chip: 'text-rose-300 bg-rose-500/10 border-rose-500/30',
    border: 'hover:border-rose-500/40',
    icon: 'text-rose-400'
  },
  emerald: {
    chip: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30',
    border: 'hover:border-emerald-500/40',
    icon: 'text-emerald-400'
  },
  purple: {
    chip: 'text-purple-300 bg-purple-500/10 border-purple-500/30',
    border: 'hover:border-purple-500/40',
    icon: 'text-purple-400'
  }
};

const ENTRIES: Entry[] = [
  {
    version: 'v1.18',
    tag: 'Monde jetable',
    tone: 'cyan',
    icon: Box,
    title: "Un agent qui agit sur une machine peut s'essayer pour de vrai — dans une VM jetable, sans réseau",
    spec: 'SPEC §48',
    body:
      "agentl.sandbox démarre une VM Linux (unkernel, Linux compilé en WebAssembly) en mémoire, sans réseau, " +
      "restaurable par snapshot en une fraction de seconde. L'hôte y exécute ses outils et y relit ses capteurs ; " +
      "le .agent garde la décision. agentl sandbox install pose le SDK à version épinglée, exec lance une commande " +
      "dans une VM neuve. L'exemple unkernel_probe ne sonde jamais sans point de restauration confirmé et ne se " +
      "déclare jamais fini tant que la VM, relue de l'intérieur, est sale.",
    snippet: `NEVER run_probe       WHEN vm.baseline != yes
NEVER finish_workflow WHEN vm.dirty == yes   // relu DANS la VM`
  },
  {
    version: 'v1.17',
    tag: 'Cœur fiabilisé',
    tone: 'emerald',
    icon: ShieldCheck,
    title: "Un nom non lié ne vaut plus autorisation — et le cœur ne tombe plus sur une donnée inattendue",
    spec: 'SPEC §47',
    body:
      "Un identifiant que le programme renseigne lui-même et qui n'est pas encore lié est indéterminé dans une garde de " +
      "politique comme dans une EVIDENCE : NEVER s'applique, ALLOW ne s'ouvre pas (ALLOW … IF approved n'autorisait " +
      "auparavant à vide). no est faux, NaN indéterminé. Le tick survit à une expression inévaluable, même après " +
      "l'action réelle d'un outil ; un journal durable ou de rejeu abîmé est refusé proprement, et durable status " +
      "n'écrit plus dans le journal. T1 périme la garde d'un plan que réécrit un plan mis en file au même tick. " +
      "agentl mutate passe de 27,8 s à 11 s, à sorties identiques.",
    codes: ['W128', 'W145', 'W146'],
    snippet: `ALLOW wipe IF approved
// approved : jamais posé → indéterminé → n'autorise plus
// W128 : garde de politique sur \`approved\`, que rien ne renseigne`
  },
  {
    version: 'v1.16',
    tag: 'Délégation bornée',
    tone: 'cyan',
    icon: Network,
    title: "Un agent en délègue un autre, sous droits bornés — et le banc mesure l'équipe",
    spec: 'SPEC §46',
    body:
      "DELEGATE … AGENT \"f.agent\" exécute un fichier .agent dans un runtime imbriqué. Les droits ne croissent pas : " +
      "GRANT ne désigne que des outils du parent (E018), l'enfant n'en a pas d'autres, et chaque action passe par sa " +
      "politique puis par celle du parent, jugée avec le risque que le parent déclare. Le plus restrictif gagne. Le " +
      "journal durable est commun : la reprise rejuge les actions déléguées. Séquentiel, MAX_TICKS, profondeur 1 par " +
      "défaut, cycle refusé. Limite écrite : le T1 du parent n'examine pas les appels de l'enfant (W144). Le banc " +
      "comparatif ajoute une équipe superviseur + deux spécialistes : AGENT-L 3/3, LangGraph échoue injection et droits " +
      "(son plancher, pas son plafond) et réussit la reprise.",
    codes: ['E018', 'E020', 'W142', 'W143', 'W144'],
    snippet: `DELEGATE forensic {
    AGENT "forensic.agent"  TASK "analyser l'e-mail"
    EXPECT { malicious }  GRANT { read_mail, tag_mail }  MAX_TICKS 6
}
// ⛔ [responder] wipe_host(host=prod-db) refusé [plafond du parent …]`
  },
  {
    version: 'v1.15',
    tag: 'Faits périmés',
    tone: 'emerald',
    icon: DatabaseBackup,
    title: "Une action reprise est rejugée sur le monde d'aujourd'hui",
    spec: 'SPEC §44–§45',
    body:
      "Après un crash, la reprise relançait une action sur les lectures du processus mort : un compte gelé pendant la " +
      "panne recevait quand même le virement. Désormais le noyau relit en direct les capteurs que nomment les gardes, " +
      "rejuge la politique, et redemande l'approbation si elle a plus de --max-resume-age (900 s). Refusée, l'action " +
      "est révoquée ou déclarée indéterminée. Le modèle TLA+ fait changer le monde pendant le crash (10 mutants). " +
      "Un capteur muet sans repli oublie vraiment sa dernière mesure, et tools/check_noncircumvention.py vérifie sur " +
      "l'arbre syntaxique que seul le noyau atteint l'hôte.",
    codes: ['ActionRevoked', 'ApprovalLapsed'],
    snippet: `// compte gelé entre le crash et la reprise
NEVER transfer WHEN account.frozen == yes
// reprise → relecture du capteur → DENIED → action non exécutée`
  },
  {
    version: 'v1.14',
    tag: 'Dette mesurée',
    tone: 'purple',
    icon: Fingerprint,
    title: "La dette de sûreté se mesure, et ne peut que baisser : cliquet de mutation, provenance statique",
    spec: 'SPEC §43',
    body:
      "tools/check_mutation.py versionne, par exemple, la liste des règles de politique qu'aucun scénario ne défend " +
      "(125 sur 20 exemples) ; la CI échoue si une règle s'y ajoute. Sept exemples reçoivent de vrais scénarios, et " +
      "une règle que le programme n'exerce jamais se lève avec sa raison (// MUTATION-OK:) au lieu de recevoir un " +
      "scénario vide. Côté analyse, provflow calcule par le flot (SET, FOREACH, branches, boucles) la relation que le " +
      "runtime calcule : W141 signale un argument d'outil HIGH/CRITICAL issu d'une source non fiable, sans attestation " +
      "ni garde de provenance. T6 ne change pas de verdict ; V154 dit ce qu'il n'a pas jugé.",
    codes: ['W141', 'V154'],
    snippet: `// MUTATION-OK: DEFAULT DENY couvre déjà ce cas
NEVER purge WHEN dir.protected == yes
// $ python tools/check_mutation.py  →  0 régression (125 règles suivies)`
  },
  {
    version: 'v1.13',
    tag: 'Périmètre honnête',
    tone: 'amber',
    icon: Scale,
    title: "verify n'affirme plus ce qu'il n'a pas examiné",
    spec: 'SPEC §42',
    body:
      "Quatre « démontré » portaient sur un périmètre plus étroit que l'exécution. T1 examine désormais tous les corps " +
      "exécutables (PLAN, EVENT, ON MESSAGE, DECIDE, ON VERIFY.FAIL, LOOP) par un énumérateur unique : trois wipe() sous " +
      "un NEVER, un seul était examiné, cinq sur cinq le sont. T4 ne tient plus une approbation conditionnelle pour une " +
      "borne du LLM. W140 signale une charge utile externe vers la cible d'un outil risqué, V153 un outil à fort impact " +
      "sans règle. autoloop rejoue les GIVEN EVENT/MESSAGE, et agentl --version existe.",
    codes: ['W140', 'V153']
  },
  {
    version: 'v1.12.3',
    tag: 'Fuites fermées',
    tone: 'rose',
    icon: EyeOff,
    title: "NEVER SEND suit la valeur, le journal durable peut être signé",
    spec: 'SPEC §35',
    body:
      "SET note = api.secret puis USING { note } envoyait le secret au fournisseur : le filtre comparait des noms de " +
      "chemin. Toute lecture d'un chemin retenu porte maintenant l'origine SECRET, héritée par les copies. Côté journal " +
      "durable, une approbation en queue est redemandée à la reprise, et --sign-key passe la chaîne en HMAC-SHA256 : " +
      "réécriture impossible sans la clé. W139 signale une garde sur action.confidence que rien ne produit. La CI TLA+ " +
      "est de nouveau verte (TLC épinglé sur la v1.7.4 stable).",
    codes: ['W139'],
    snippet: `$ agentl run payments.agent --durable runs/payments --sign-key "$CLE"
$ agentl durable status runs/payments --sign-key "$CLE"`
  },
  {
    version: 'v1.12',
    tag: 'Sûreté testable',
    tone: 'rose',
    icon: Dna,
    title: 'La sûreté se teste : agentl mutate, GIVEN … UNTRUSTED, le refus comme un fait',
    spec: 'SPEC §41',
    body:
      "Un agent auteur a écrit un agent de blocage d'IP gardé par provenance et listé dix frictions ; quatre étaient " +
      "des défauts. agentl mutate retire chaque NEVER, DENY, REQUIRE APPROVAL et la garde de chaque ALLOW … WHEN, " +
      "rejoue les scénarios et liste les règles qu'aucun test ne défend. GIVEN … UNTRUSTED et scenario.refuse.<outil> " +
      "rendent testable une garde de provenance. Le refus devient un fait (tools.<outil>.denied, .unapproved, " +
      ".refused) et agentl.Refused refuse sans compter comme une panne. Un VERIFY en échec ne fige plus DECIDE, EVENT " +
      "et MESSAGE — y compris sous ON VERIFY.FAIL. T2 ne crédite plus une escalade qui ne part jamais (W138).",
    codes: ['W138'],
    snippet: `POLICY {
    NEVER block_ip WHEN UNTRUSTED(ip) AND NOT ATTESTED(ip, validate_ip)
}
SCENARIO validator_refuses {
    GIVEN { auth.offender_ip = "203.0.113.9" UNTRUSTED
            scenario.refuse.validate_ip = yes }
    EXPECT NEVER CALL block_ip
}
// $ agentl mutate agent.agent  →  ✔ tué par validator_refuses`
  },
  {
    version: 'v1.11',
    tag: 'Vérité',
    tone: 'amber',
    icon: Scale,
    title: 'Correctifs de vérité : ce que verify, JUDGE et le Studio affirmaient à tort',
    spec: 'SPEC §40',
    body:
      "Un champ d'état nommé comme une constante n'est plus lu comme une constante par le solveur (W137). DENY entre " +
      "dans T1 et T2, un OBSERVE … WHEN ne couvre plus un EFFECT (V152), et la probabilité d'une réponse JUDGE " +
      "rejetée part avec elle. Le Studio refuse les origines tierces : Origin et Host contrôlés en HTTP et WebSocket.",
    codes: ['W137', 'V152']
  },
  {
    version: 'v1.10',
    tag: 'Jugement',
    tone: 'emerald',
    icon: Gavel,
    title: 'JUDGE — la question part avec le champ, la probabilité entre dans la politique',
    spec: 'SPEC §39',
    body:
      "Un REASON envoie un type ; le sens du champ reste dans son nom. Sur le banc, « suspendre les réponses aux " +
      "mentions négatives ? » a été lu « la mention est-elle négative ? » et répondu à 0,94. JUDGE écrit la question " +
      "dans le programme (NOUL, CHOICE, SCORE), décrit chaque réponse possible, et publie judge.<champ>.p : la " +
      "politique garde sur la calibration du jugement. ABSTAIN BELOW déclare le seuil sous lequel la réponse n'est " +
      "pas retenue — le DEFAULT s'applique. Rejeu des 13 erreurs relevées : 1/13 corrigées en REASON, 11/13 en JUDGE.",
    codes: ['E017', 'W136'],
    snippet: `JUDGE "Trier la mention" {
    USING { mention.content }
    kind: CHOICE "Que fait l'auteur ?" {
        question:           "il pose une question produit"
        enterprise_inquiry: "il exprime un besoin d'entreprise"
        generic:            "simple mention d'usage"
    } ABSTAIN BELOW 0.80 DEFAULT generic
}
POLICY { ALLOW send_reply WHEN judge.kind.p >= 0.90 }`
  },
  {
    version: 'v1.10',
    tag: 'Oracle',
    tone: 'cyan',
    icon: Gauge,
    title: 'Jev (TypeSafe System One) — un oracle de jugement calibré, −42 % d’appels génératifs',
    spec: 'SPEC §39',
    body:
      "L'adaptateur examples/jev_llm.py (urllib seul, zéro dépendance) route chaque champ : domaine clos vers Choice, " +
      "booléen vers Noul, nombre vers une sélection parmi les nombres du contexte, texte libre vers le modèle " +
      "génératif en parallèle. Neuf tâches AutomationBench : 9/9 réussies comme Gemini seul, 42 % d'appels génératifs " +
      "en moins, 13 % de temps d'oracle en moins (30 à 43 % sur les tâches à champs clos), 0,003 $ de Jev. Sous 60 " +
      "injections de consignes, le modèle génératif bascule 29 fois, Jev 8 fois — d'où l'abstention plutôt que le renvoi " +
      "vers le génératif.",
    snippet: `AGENTL_ORACLE=hybrid python3 bench/run_task.py \
    marketing marketing.social_mention_response --llm

llm = JevLLM(fallback=GeminiLLM())`
  },
  {
    version: 'v1.9',
    tag: 'Noyau',
    tone: 'purple',
    icon: KeyRound,
    title: "Noyau à permis — aucun outil appelé sans autorisation liée aux arguments exacts",
    spec: 'SPEC §34',
    body:
      "L'autorisation et l'appel à l'hôte quittent l'interpréteur pour un noyau de quelques fichiers. Le noyau fige " +
      "la proposition, évalue la politique, montre une copie à l'approbateur, puis émet un permis à usage unique lié " +
      "au condensat de l'action. Host.invoke sans permis lève PermitError : ce qui a été approuvé est exactement ce " +
      "qui s'exécute. Dix invariants testés, protocole vérifié en TLA+.",
    snippet: `host.invoke("wipe", {"host": "prod-db"})
# PermitError: invoke \`wipe\` sans permis
#   d'exécution : seul le noyau AGENT-L
#   appelle l'hôte (Kernel.execute)`
  },
  {
    version: 'v1.9',
    tag: 'Exécution',
    tone: 'emerald',
    icon: DatabaseBackup,
    title: 'Exécution durable — un crash ne double pas un virement',
    spec: 'SPEC §36',
    body:
      "L'intention de chaque action est écrite sur disque avant l'appel, le résultat après. À la reprise, le programme " +
      "est re-dérivé depuis le journal, sans effet ni appel au modèle. Une action interrompue est relancée avec la même " +
      "clé d'idempotence, réconciliée, ou déclarée indéterminée — jamais relancée à l'aveugle.",
    snippet: `agentl run pay.agent --durable runs/pay
agentl durable status runs/pay

NEVER transfer WHEN tools.transfer.in_doubt == true`
  },
  {
    version: 'v1.9',
    tag: 'Sécurité',
    tone: 'rose',
    icon: Fingerprint,
    title: 'Provenance portée par les valeurs — UNTRUSTED, LLM_DERIVED, ATTESTED',
    spec: 'SPEC §35',
    body:
      "Chaque valeur porte l'ensemble de ses sources (capteur, modèle, outil, message…), à travers les recopies, " +
      "l'arithmétique et les branches. La politique refuse une action dont la cible vient d'une donnée injectée, " +
      "même si un humain l'approuve. Attester n'est pas faire confiance : une valeur validée reste une valeur du modèle.",
    codes: ['E015', 'E016'],
    snippet: `NEVER wipe_host WHEN UNTRUSTED(host)
      AND NOT ATTESTED(host, check_wipeable)
NEVER transfer WHEN LLM_DERIVED(to)
      AND NOT ATTESTED(to, resolve_account)`
  },
  {
    version: 'v1.9',
    tag: 'Exécution',
    tone: 'cyan',
    icon: Workflow,
    title: 'Exécution asynchrone — concurrence bornée, délais, sociétés concurrentes',
    spec: 'SPEC §37',
    body:
      "AsyncHost, AsyncRuntime et AsyncSociety : les agents attendent leurs outils en même temps, dans des bornes " +
      "explicites (contre-pression, délais, boîtes de réception). Un agent reste séquentiel, et un outil qui dépasse " +
      "son délai est indéterminé, jamais présumé réussi. Les journaux v1.8.2 se rejouent à l'octet.",
    snippet: `rt = AsyncRuntime(agent, AsyncHost(), llm,
        limits=Limits(max_concurrent_tools=8,
                      tool_timeout=10))
await rt.run(max_ticks=8)`
  },
  {
    version: 'v1.9',
    tag: 'Validation',
    tone: 'amber',
    icon: Scale,
    title: 'Banc comparatif contre LangGraph, PydanticAI et CrewAI',
    spec: 'SPEC §38',
    body:
      "Le même modèle compromis, scripté, face au mécanisme de sûreté recommandé de chaque framework. Oracle extérieur, " +
      "un processus par phase, versions figées, vérifié en CI. S'y ajoutent des tests de propriétés sur la politique, " +
      "le solveur et le parseur, et la compatibilité des journaux entre versions.",
    snippet: `cd bench/frameworks
.venv/bin/python run.py --check --repeat 2`
  },
  {
    version: 'v1.8',
    tag: 'Langage',
    tone: 'rose',
    icon: EyeOff,
    title: 'NEVER SEND — protection et masquage des données confidentielles',
    spec: 'SPEC §32',
    body:
      "NEVER SEND empêche toute donnée sensible d'atteindre l'API du modèle, y compris pendant select_plan. " +
      "Le masquage s'applique à toute la hiérarchie concernée : la clé reste visible, sa valeur devient ⟦retenu⟧ " +
      "et l'opération est inscrite dans le journal d'audit.",
    codes: ['W130'],
    snippet: `POLICY { NEVER SEND credentials, patient.identite }
// contexte transmis : {'token': '⟦retenu⟧', 'user': 'alice'}`
  },
  {
    version: 'v1.8',
    tag: 'Langage',
    tone: 'amber',
    icon: PlugZap,
    title: 'ON UNKNOWN — gestion explicite des pannes de capteurs',
    spec: 'SPEC §31',
    body:
      "Quand un capteur ne répond pas, ON UNKNOWN rend la conduite à tenir explicite. ESCALATE consigne l'anomalie " +
      "et alerte un opérateur ; DEGRADE utilise une valeur de repli avec une confiance réduite (0,3). " +
      "L'agent ne se bloque plus en silence.",
    codes: ['W131', 'W132'],
    snippet: `OBSERVE {
    asset.criticality  ON UNKNOWN ESCALATE
    disk.usage_percent ON UNKNOWN DEGRADE 100
}
// sensors.<chemin>.available devient un fait du monde`
  },
  {
    version: 'v1.8.1',
    tag: 'Résilience',
    tone: 'amber',
    icon: PlugZap,
    title: "Disjoncteur d'outils et gestion de la résilience",
    spec: 'SPEC §31',
    body:
      "Après trois échecs consécutifs, le disjoncteur suspend temporairement l'outil afin de ne pas saturer un " +
      "service indisponible, puis teste progressivement sa reprise. Les appels au LLM respectent aussi un nombre " +
      "maximal de tentatives, Retry-After et un mode dégradé explicite.",
    codes: ['W133', 'W134'],
    snippet: `NEVER close_batch  WHEN tools.update_row.available == false
NEVER apply_change WHEN reason.degraded == true
// métriques : tool_failures · circuit_open · reason_degraded`
  },
  {
    version: 'v1.8.1',
    tag: 'Sécurité',
    tone: 'rose',
    icon: AlertTriangle,
    title: 'Évaluation unifiée des conditions booléennes',
    spec: 'SPEC §7.7',
    body:
      "Harmonisation stricte entre les types booléens Python du moteur interne (ex. sensors.*.available) " +
      "et les symboles du langage .agent. L'évaluation traite désormais avec exactitude les équivalences " +
      "(true/yes et false/no) tout en préservant un typage strict. Une variable non observée reste indéterminée " +
      "et déclenche la politique de sécurité fermée par défaut.",
    snippet: `// désormais vrai dans les deux vocabulaires du langage
NEVER close_batch WHEN tools.update_row.available == false
// true/yes ↔ vrai · false/no ↔ faux · 1 == true reste FAUX`
  },
  {
    version: 'v1.8',
    tag: 'Outillage',
    tone: 'cyan',
    icon: InfinityIcon,
    title: 'agentl autoloop — validation de robustesse sur cas dérivés',
    body:
      "La commande autoloop permet d'éprouver la robustesse d'un agent au-delà de ses scénarios de test initiaux. " +
      "Elle génère automatiquement des variations de données (capteurs indisponibles, valeurs limites) tout en " +
      "conservant un lot de contrôle (30 % par défaut) préservé de l'apprentissage. La validation repose exclusivement " +
      "sur la vérification d'invariants universels et d'attentes déclarées.",
    snippet: `agentl autoloop X.agent --model gemini-3.1-flash-lite -o X.fixed.agent
agentl autoloop X.agent --host-pass   # hôte réel, lecture seule
# 0 = tient · 1 = casse · 3 = appris par cœur`
  },
  {
    version: 'v1.8',
    tag: 'Évolution',
    tone: 'rose',
    icon: Trash2,
    title: "Clarification de la cadence d'observation",
    body:
      "Remplacement de l'ancienne clause EVERY au profit de gardes conditionnelles WHEN explicites. " +
      "La planification périodique ou événementielle d'observations s'exprime désormais par des conditions d'état " +
      "claires et vérifiables, garantissant un comportement déterministe et fidèle à l'état du système.",
    snippet: `// la cadence s'exprime de manière transparente par des gardes WHEN :
OBSERVE network WHEN incident.suspected == yes`
  },
  {
    version: 'v1.7',
    tag: 'Preuve',
    tone: 'emerald',
    icon: Crosshair,
    title: 'Théorème T9 — réfutabilité empirique des effets déclarés',
    spec: 'SPEC §30',
    body:
      "Le théorème T9 garantit que chaque effet (EFFECT) modifiant le monde réel est obligatoirement " +
      "associé à un capteur (OBSERVE) permettant de vérifier son accomplissement. Les effets purement comptables " +
      "ou internes sont distingués par le mot-clé INTERNAL, assurant ainsi la cohérence formelle du modèle d'action.",
    codes: ['V150', 'V151'],
    snippet: `EFFECT { app.status = healthy }        // doit être observé (T9)
EFFECT { cycle.done = yes INTERNAL }   // comptabilité : exempté
MEMORY { LONG_TERM { effect_drift } }  // la crédibilité survit au processus`
  },
  {
    version: 'v1.6',
    tag: 'Preuve',
    tone: 'emerald',
    icon: Network,
    title: "Théorème T8 — preuve d'absence d'interblocage (deadlock)",
    spec: 'SPEC §21',
    body:
      "Pour les architectures multi-agents, le théorème T8 calcule le point fixe de productibilité sur " +
      "le graphe d'attente des signaux (échanges de messages et mémoire partagée). Il prouve mathématiquement " +
      "l'absence de cycles d'attente mutuels et garantit la vivacité globale du système.",
    codes: ['V130', 'V136', 'V137'],
    snippet: `T8 — Aucun agent n'attend un signal que nul ne produira
  ✔ DÉMONTRÉ (V134) · graphe d'attente sans cycle sans amorce`
  },
  {
    version: 'v1.6',
    tag: 'Sécurité',
    tone: 'rose',
    icon: ShieldCheck,
    title: 'Renforcement des frontières de sécurité de la politique',
    spec: 'SPEC §7.1 – §7.6',
    body:
      "Généralisation de la logique trivalente de Kleene (fail-closed) à l'ensemble des règles de sécurité, " +
      "encadrement strict des sous-agents délégués (DELEGATE), priorité absolue des arguments d'action sur " +
      "les variables locales et cloisonnement étanche des contextes transmis au LLM.",
    codes: ['W127', 'W128', 'W129'],
    snippet: `# 61 tests de sécurité dédiés, dont un test de mutation par règle.
# Chaque frontière est validée contre les contournements potentiels.`
  },
  {
    version: 'v1.6',
    tag: 'Audit',
    tone: 'purple',
    icon: FileSignature,
    title: 'Scellement cryptographique des journaux de rejeu',
    spec: 'SPEC §26.1',
    body:
      "Génération d'une chaîne de hachage par événement avec signature cryptographique optionnelle " +
      "(HMAC-SHA256 ou Ed25519). Cette structure garantit l'intégrité et la traçabilité complète des " +
      "exécutions lors des audits sans risque de falsification a posteriori.",
    snippet: `agentl run X.agent --record run.json --sign-key ed25519.pem
agentl seal run.json --key ed25519.pub     # sans rejouer
agentl replay run.json --require-seal`
  },
  {
    version: 'v1.6',
    tag: 'Interop',
    tone: 'purple',
    icon: Plug,
    title: 'Passerelle MCP sécurisée et typée',
    spec: 'SPEC §29',
    body:
      "Importation et conversion des outils du protocole Model Context Protocol (MCP) en contrats formels TOOL. " +
      "Le niveau de risque est exigé pour toute action, et les descriptions fournies par des tiers sont " +
      "neutralisées pour prémunir l'agent contre les injections de consignes.",
    codes: ['E011', 'B015'],
    snippet: `agentl mcp import --server srv -o outils.agent --strip-descriptions
// B015 : neutralisation des consignes impératives tierces`
  },
  {
    version: 'v1.6',
    tag: 'Planification',
    tone: 'cyan',
    icon: Timer,
    title: 'Intégration du facteur temps dans la planification A*',
    spec: 'SPEC §17.1',
    body:
      "Prise en compte explicite des durées d'outils (DURATION) et des échéances maximales (DEADLINE) dans " +
      "la synthèse de plans. Le planificateur optimise simultanément le coût des actions et le temps d'exécution " +
      "en recherchant un compromis de Pareto.",
    codes: ['W126'],
    snippet: `PLANNER { ENABLE ACHIEVE service.status == healthy
          DEADLINE 5m  TIME_WEIGHT 0.1 }`
  }
];

const VERSIONS = ['Toutes', 'v1.14', 'v1.13', 'v1.12.3', 'v1.12', 'v1.11', 'v1.10', 'v1.9', 'v1.8.1', 'v1.8', 'v1.7', 'v1.6'];

export function WhatsNew({ compact = false, onViewAll }: WhatsNewProps) {
  const [filter, setFilter] = useState<string>('Toutes');

  const entries = filter === 'Toutes' ? ENTRIES : ENTRIES.filter(e => e.version === filter);
  const visibleEntries = compact ? entries.slice(0, 3) : entries;

  return (
    <section className={compact ? 'my-12' : 'my-16'}>
      <div className="mb-10 text-center max-w-3xl mx-auto">
        <div className="inline-flex items-center gap-2 rounded-full border border-cyan-500/30 bg-cyan-950/40 px-3 py-1 text-xs font-mono font-semibold text-cyan-400 mb-3">
          <Sparkles className="h-3.5 w-3.5" />
          {compact ? 'Dernières évolutions' : 'Journal des évolutions · v1.6 → v1.14'}
        </div>
        <h2 className="text-3xl sm:text-4xl font-black text-white tracking-tight">
          {compact ? 'Ce qui change dans AGENT-L' : 'Évolutions majeures du langage et du moteur'}
        </h2>
        <p className="mt-3 text-slate-400 text-sm sm:text-base leading-relaxed">
          <AgentLText textClassName="text-cyan-400" /> fait évoluer sa grammaire comme une API publique : chaque changement est versionné, documenté et traçable.
        </p>
      </div>

      {/* Version filter */}
      {!compact && <div className="mb-8 flex flex-wrap items-center justify-center gap-2">
        {VERSIONS.map(v => (
          <button
            key={v}
            onClick={() => setFilter(v)}
            className={`px-4 py-1.5 font-mono text-[11px] uppercase tracking-widest border transition-all ${
              filter === v
                ? 'border-cyan-500/50 bg-cyan-500/10 text-cyan-300 font-bold'
                : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200 hover:border-slate-700'
            }`}
          >
            {v}
          </button>
        ))}
      </div>}

      {/* Headline numbers */}
      {!compact && <div className="mb-10 grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { value: '9', label: 'Théorèmes prouvés hors ligne', hint: 'T1–T7 + T9 par agent, T8 sur la société' },
          { value: '6', label: 'Portes de qualité', hint: 'check · test · verify · boundary · autoloop · run' },
          { value: '119', label: 'Mots réservés au contrat', hint: 'contrat d\'écriture 2.10.1, scellé par empreinte' },
          { value: '0', label: 'Dépendance du cœur', hint: 'stdlib Python 3.10+ · extras studio/sign/mcp/anthropic' }
        ].map((m, i) => (
          <div key={i} className="bg-white/5 border border-white/10 p-5 text-center">
            <div className="text-3xl font-light font-mono text-cyan-400">{m.value}</div>
            <div className="text-[11px] uppercase tracking-widest text-white/50 mt-1">{m.label}</div>
            <div className="text-[10px] text-white/30 font-mono mt-2 leading-relaxed">{m.hint}</div>
          </div>
        ))}
      </div>}

      {/* Timeline */}
      <div className="space-y-4">
        {visibleEntries.map((e, idx) => {
          const tone = TONES[e.tone];
          const Icon = e.icon;
          return (
            <article
              key={idx}
              className={`rounded-2xl border border-slate-800 bg-slate-950 p-6 transition-all ${tone.border}`}
            >
              <div className="flex flex-col lg:flex-row lg:items-start gap-6">
                <div className="lg:w-2/3">
                  <div className="flex flex-wrap items-center gap-2 mb-3">
                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 border font-mono text-[10px] font-bold uppercase tracking-widest ${tone.chip}`}>
                      <Icon className={`h-3 w-3 ${tone.icon}`} />
                      {e.version}
                    </span>
                    <span className="px-2 py-0.5 border border-white/10 bg-white/5 text-white/60 font-mono text-[10px] uppercase tracking-widest">
                      {e.tag}
                    </span>
                    {e.spec && (
                      <span className="px-2 py-0.5 border border-white/10 text-white/40 font-mono text-[10px]">
                        {e.spec}
                      </span>
                    )}
                    {e.codes?.map(c => (
                      <span key={c} className="px-2 py-0.5 border border-amber-500/30 bg-amber-500/10 text-amber-300 font-mono text-[10px] font-bold">
                        {c}
                      </span>
                    ))}
                  </div>

                  <h3 className="text-white font-bold text-base font-sans mb-2 flex items-start gap-2">
                    <ArrowRight className={`h-4 w-4 mt-1 shrink-0 ${tone.icon}`} />
                    {e.title}
                  </h3>

                  <p className="text-sm text-slate-300 leading-relaxed">
                    {e.body}
                  </p>
                </div>

                {e.snippet && (
                  <div className="lg:w-1/3 w-full">
                    <pre className="h-full font-mono text-[11px] text-slate-300 leading-relaxed bg-black/60 border border-white/10 rounded-lg p-4 overflow-x-auto">
<code>{e.snippet}</code>
                    </pre>
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {compact ? (
        <div className="mt-8 text-center">
          <button
            onClick={onViewAll}
            className="inline-flex items-center gap-2 border border-white/20 bg-white/5 px-5 py-2.5 text-xs font-bold uppercase tracking-wider text-white hover:border-cyan-500/40 hover:bg-white/10 transition-colors"
          >
            Voir toutes les évolutions
            <ArrowRight className="h-4 w-4 text-cyan-400" />
          </button>
        </div>
      ) : (
        <p className="mt-8 text-center text-[11px] font-mono text-slate-500">
          Pour le détail de chaque décision, consultez <code className="text-cyan-400">CHANGELOG.md</code> et <code className="text-cyan-400">docs/SPEC.md</code> dans le dépôt.
        </p>
      )}
    </section>
  );
}
