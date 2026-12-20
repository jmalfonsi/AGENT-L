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
//   - chaque exec est borné en durée (SIGKILL au-delà) et en taille de sortie ;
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
});

let vm = null;                    // la VM en service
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
	if (!vm) throw new BridgeError("ENOVM", "aucune VM démarrée (boot d'abord)");
	return vm;
};

async function stopVm() {
	if (!vm) return;
	const old = vm;
	vm = null;
	try { await old.stop(); } catch (e) { console.error("[bridge] arrêt de la VM :", e?.message ?? e); }
}

async function startVm(restore) {
	vm = await createKernel({
		distro: config.distro,
		memoryMiB: config.memoryMiB,
		cpus: config.cpus,
		log: (m) => console.error("[unkernel]", m),
		...(restore ? { restore } : {}),
	});
	void vm.exited.then((r) => console.error("[bridge] VM terminée :", r?.kind, r?.reason ?? ""));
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
		const opts = { signal: AbortSignal.timeout(timeoutMs), maxBuffer: LIMITS.maxOutputBytes, timeout: timeoutMs };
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
		const r = await k.exec(cmd, args, opts);
		return { stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode, signal: r.signal, ms: Math.round(performance.now() - t0) };
	},

	async snapshot() {
		const k = needVm();
		if (snapshots.size >= LIMITS.maxSnapshots) throw new BridgeError("ENOSPC", `au plus ${LIMITS.maxSnapshots} snapshots gardés : en abandonner un (drop) d'abord`);
		const t0 = performance.now();
		// La machine continue de tourner ; forkDisks garde avec le snapshot une
		// copie des disques en mémoire, donc chaque restauration repart d'eux.
		const snap = await k.snapshot({ forkDisks: true });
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
