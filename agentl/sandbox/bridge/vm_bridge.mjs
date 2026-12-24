// vm_bridge.mjs — pont entre un hôte AGENT-L (Python) et une VM unkernel.
//
// Protocole : une requête JSON par ligne sur stdin, une réponse JSON par ligne
// sur stdout. stdout est réservé au protocole ; tout le reste va sur stderr.
//
//   → {"id": 1, "op": "exec", "cmd": "uname", "args": ["-a"]}
//   ← {"id": 1, "ok": true, "result": {"stdout": "...", "stderr": "", "exitCode": 0, "signal": null}}
//   ← {"id": 1, "ok": false, "error": {"name": "PtyError", "code": "EREMOTE", "message": "..."}}
//
// `id` et `op` appartiennent au protocole ; un snapshot se désigne par `snapshot`.
//
// Opérations : boot, ping, exec, snapshot, restore, drop, shutdown.
//
// Ce que le pont garantit, quoi que demande l'hôte :
//   - la VM n'a JAMAIS de réseau (aucune option `net` n'est acceptée) ;
//   - une seule VM à la fois, requêtes traitées une par une, dans l'ordre ;
//   - chaque exec est borné en durée et en taille de sortie : au-delà, SIGKILL
//     au programme et à toute sa session (un descendant qui s'est détaché avec
//     setsid y échappe) ;
//   - le nombre de snapshots gardés est borné : au-delà, refus (pas d'éviction
//     silencieuse d'un point de restauration) ;
//   - stdin fermé (hôte mort) ⇒ la VM est arrêtée et le processus sort.
import { createInterface } from "node:readline";
import { createKernel, fetchDistro, encodeSnapshot, decodeSnapshot } from "unkernel";

// Rien du SDK ne doit écrire sur stdout : ce canal est le protocole.
console.log = (...a) => console.error(...a);
console.info = (...a) => console.error(...a);

const LIMITS = Object.freeze({
	distros: ["alpine", "debian"],
	memoryMiB: [128, 2048],
	cpus: [1, 2],
	execTimeoutMs: { default: 30_000, max: 120_000 },
	maxOutputBytes: 1 << 20,     // par flux (stdout, stderr)
	maxInputBytes: 4 << 20,
	maxSnapshots: 8,
	sweepMs: 10_000,             // pour tuer ce qui reste d'un exec interrompu
});

let vm = null;                    // la VM en service ; null dès qu'elle s'arrête, même d'elle-même
let ended = "";                   // pourquoi la dernière VM s'est arrêtée d'elle-même
let config = null;                // { distro: chemin, name, memoryMiB, cpus }
const snapshots = new Map();      // id -> Uint8Array (snapshot encodé)
let nextSnap = 1;

class BridgeError extends Error {
	constructor(code, message) { super(message); this.name = "BridgeError"; this.code = code; }
}

const int = (v, [lo, hi], what) => {
	if (!Number.isInteger(v) || v < lo || v > hi) throw new BridgeError("EINVAL", `${what}: entier entre ${lo} et ${hi} attendu`);
	return v;
};
const str = (v, what) => {
	if (typeof v !== "string") throw new BridgeError("EINVAL", `${what}: chaîne attendue`);
	return v;
};
const needVm = () => {
	if (!vm) throw new BridgeError("ENOVM", ended ? `la VM s'est arrêtée (${ended}) : boot ou restore` : "aucune VM démarrée (boot d'abord)");
	return vm;
};

async function stopVm() {
	if (!vm) return;
	const old = vm;
	vm = null;
	try { await old.stop(); } catch (e) { console.error("[bridge] arrêt de la VM :", e?.message ?? e); }
}

async function startVm(restore) {
	const me = await createKernel({
		distro: config.distro,
		memoryMiB: config.memoryMiB,
		cpus: config.cpus,
		log: (m) => console.error("[unkernel]", m),
		...(restore ? { restore } : {}),
	});
	vm = me;
	ended = "";
	void me.exited.then((r) => {
		console.error("[bridge] VM terminée :", r?.kind, r?.reason ?? "");
		if (vm !== me) return;    // arrêtée par stopVm, ou déjà remplacée
		vm = null;
		ended = r?.reason || r?.kind || "raison inconnue";
	});
}

// Tue (SIGKILL) tous les processus de la session $1, jusqu'à n'en plus voir.
// Le SDK ne tue que le programme lancé, chef de sa session : ses enfants lui
// survivraient. Après « ) », /proc/PID/stat donne état, ppid, pgrp, session.
const SWEEP = `
n=0
while [ $n -lt 50 ]; do
	left=
	for d in /proc/[0-9]*; do
		{ read -r s < "$d/stat"; } 2>/dev/null || continue
		pid=\${d#/proc/}
		set -- "$1" \${s##*) }
		[ "$5" = "$1" ] && [ "$2" != Z ] && left="$left $pid"
	done
	[ -z "$left" ] && exit 0
	kill -KILL $left 2>/dev/null
	n=$((n + 1))
	sleep 0.05
done
exit 1`;

/** Vrai si plus aucun processus de la session `sid` ne tourne dans `k`. */
async function sweep(k, sid) {
	try {
		const r = await k.exec("/bin/sh", ["-c", SWEEP, "sweep", String(sid)],
			{ user: "root", cwd: "/", timeout: LIMITS.sweepMs, signal: AbortSignal.timeout(LIMITS.sweepMs) });
		return r.exitCode === 0;
	} catch (e) {
		console.error("[bridge] nettoyage de la session", sid, ":", e?.message ?? e);
		return false;
	}
}

/**
 * Comme `k.exec` (sortie en texte), mais borné pour de bon : au-delà du délai
 * (ETIMEDOUT) ou de la taille (ENOBUFS), toute la session est tuée.
 */
async function boundedExec(k, cmd, args, { input, timeoutMs, ...opts }) {
	const t0 = performance.now();
	const p = await k.spawn(cmd, args, { ...opts, pty: false, timeout: timeoutMs });
	let failure = null;
	const fail = (code, message) => {
		if (failure) return;
		failure = new BridgeError(code, message);
		p.kill("KILL");
	};
	const timer = setTimeout(() => fail("ETIMEDOUT", `programme tué : pas terminé en ${timeoutMs} ms`),
		Math.max(0, timeoutMs - (performance.now() - t0)));
	const collect = async (stream, name) => {
		const chunks = [];
		let n = 0;
		for await (const chunk of stream) {
			if (failure) continue;    // lire jusqu'au bout, sinon la fin n'arrive pas
			n += chunk.length;
			if (n > LIMITS.maxOutputBytes) fail("ENOBUFS", `programme tué : plus de ${LIMITS.maxOutputBytes} octets sur ${name}`);
			else chunks.push(chunk);
		}
		return new TextDecoder().decode(Buffer.concat(chunks));
	};
	const feed = async () => {
		const w = p.stdin.getWriter();
		// Un programme peut finir, ou fermer stdin, avant d'avoir tout lu.
		if (input) await w.write(input).catch(() => {});
		await w.close().catch(() => {});
	};
	let done, end;
	try {
		done = await Promise.all([collect(p.stdout, "stdout"), collect(p.stderr, "stderr"), feed()]);
		end = await p.ended;
	} catch (e) {
		await p.close().catch(() => {});
		if (!failure) throw e;
	} finally {
		clearTimeout(timer);
	}
	if (failure) {
		if (!await sweep(k, p.pid)) failure.message += " ; des processus qu'il a lancés tournent peut-être encore";
		throw failure;
	}
	if (end.type !== "exit" && end.type !== "signal") throw new BridgeError("ECONNRESET", "la VM a perdu le programme avant sa fin");
	return {
		stdout: done[0], stderr: done[1],
		exitCode: end.type === "exit" ? end.code : null,
		signal: end.type === "signal" ? end.signal : null,
	};
}

const ops = {
	async boot(req) {
		if (vm) throw new BridgeError("EBUSY", "une VM est déjà démarrée");
		const name = req.distro ?? "alpine";
		if (!LIMITS.distros.includes(name)) throw new BridgeError("EINVAL", `distro: ${LIMITS.distros.join(" ou ")}`);
		const memoryMiB = int(req.memoryMiB ?? 512, LIMITS.memoryMiB, "memoryMiB");
		const cpus = int(req.cpus ?? 1, LIMITS.cpus, "cpus");
		const t0 = performance.now();
		config = { distro: await fetchDistro(name), name, memoryMiB, cpus };
		await startVm();
		return { distro: name, memoryMiB, cpus, network: false, bootMs: Math.round(performance.now() - t0) };
	},

	async ping() {
		return { running: !!vm, snapshots: [...snapshots.keys()], config: config && { distro: config.name, memoryMiB: config.memoryMiB, cpus: config.cpus } };
	},

	async exec(req) {
		const k = needVm();
		const cmd = str(req.cmd, "cmd");
		const args = req.args ?? [];
		if (!Array.isArray(args) || !args.every((a) => typeof a === "string")) throw new BridgeError("EINVAL", "args: liste de chaînes attendue");
		const timeoutMs = int(req.timeoutMs ?? LIMITS.execTimeoutMs.default, [1, LIMITS.execTimeoutMs.max], "timeoutMs");
		const opts = { timeoutMs };
		if (req.user !== undefined) opts.user = str(req.user, "user");
		if (req.cwd !== undefined) opts.cwd = str(req.cwd, "cwd");
		if (req.input !== undefined) {
			const input = str(req.input, "input");
			if (Buffer.byteLength(input) > LIMITS.maxInputBytes) throw new BridgeError("E2BIG", "input trop grand");
			opts.input = input;
		}
		if (req.env !== undefined) {
			if (typeof req.env !== "object" || req.env === null || Object.values(req.env).some((v) => typeof v !== "string"))
				throw new BridgeError("EINVAL", "env: objet de chaînes attendu");
			opts.env = req.env;
		}
		const t0 = performance.now();
		const r = await boundedExec(k, cmd, args, opts);
		return { ...r, ms: Math.round(performance.now() - t0) };
	},

	async snapshot() {
		const k = needVm();
		if (snapshots.size >= LIMITS.maxSnapshots) throw new BridgeError("ENOSPC", `au plus ${LIMITS.maxSnapshots} snapshots gardés : en abandonner un (drop) d'abord`);
		const t0 = performance.now();
		// La machine continue de tourner. Aucun disque inscriptible n'est attaché
		// à la VM : ce qu'elle écrit est en mémoire, donc dans le snapshot.
		const snap = await k.snapshot();
		const bytes = encodeSnapshot(snap);
		const id = `s${nextSnap++}`;
		snapshots.set(id, bytes);
		return { id, bytes: bytes.byteLength, ms: Math.round(performance.now() - t0) };
	},

	async restore(req) {
		const id = str(req.snapshot, "snapshot");
		const bytes = snapshots.get(id);
		if (!bytes) throw new BridgeError("ENOENT", `snapshot inconnu : ${id}`);
		if (!config) throw new BridgeError("ENOVM", "aucune configuration de VM (boot d'abord)");
		const t0 = performance.now();
		await stopVm();
		await startVm(decodeSnapshot(bytes));   // le snapshot reste disponible pour d'autres restaurations
		return { id, ms: Math.round(performance.now() - t0) };
	},

	async drop(req) {
		const id = str(req.snapshot, "snapshot");
		return { id, dropped: snapshots.delete(id) };
	},

	async shutdown() {
		await stopVm();
		snapshots.clear();
		return { stopped: true };
	},
};

function reply(obj) {
	process.stdout.write(JSON.stringify(obj) + "\n");
}

function describe(e) {
	return {
		name: e?.name ?? "Error",
		code: e?.code ?? null,
		message: String(e?.message ?? e),
		...(e?.stage ? { stage: e.stage } : {}),
		...(e?.guestCode ? { guestCode: e.guestCode } : {}),
	};
}

// File d'attente : une requête à la fois, dans l'ordre d'arrivée.
let chain = Promise.resolve();
let quitting = false;

async function handle(line) {
	let req;
	try { req = JSON.parse(line); } catch { return reply({ id: null, ok: false, error: { name: "BridgeError", code: "EPARSE", message: "ligne JSON invalide" } }); }
	const id = req?.id ?? null;
	const op = ops[req?.op];
	if (!op || !Object.hasOwn(ops, req.op)) return reply({ id, ok: false, error: { name: "BridgeError", code: "ENOSYS", message: `opération inconnue : ${req?.op}` } });
	try {
		reply({ id, ok: true, result: await op(req) });
	} catch (e) {
		reply({ id, ok: false, error: describe(e) });
	}
	if (req.op === "shutdown") quit(0);
}

async function quit(code) {
	if (quitting) return;
	quitting = true;
	await stopVm();
	process.exit(code);
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
	if (!line.trim()) return;
	chain = chain.then(() => handle(line));
});
rl.on("close", () => { chain = chain.then(() => quit(0)); });
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => void quit(0));
