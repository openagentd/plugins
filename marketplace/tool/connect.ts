// Test-connects a connector: a `none` one must answer `initialize`, an
// `oauth` one must ask for sign-in and offer automatic client registration,
// and a key one must answer at all.

import { type Obj, isHttps } from "./rules.ts";

const UA = { "user-agent": "openagentd-marketplace-check/1" };

async function getJson(url: string): Promise<Obj | null> {
	try {
		const r = await fetch(url, { headers: { accept: "application/json", ...UA }, signal: AbortSignal.timeout(10_000) });
		if (!r.ok) return null;
		const v: unknown = await r.json();
		return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : null;
	} catch {
		return null;
	}
}

/** The status an MCP `initialize` gets; the body is dropped, since a server
 * that answers with an event stream may keep it open. */
async function initializeStatus(url: string): Promise<number> {
	const r = await fetch(url, {
		method: "POST",
		headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...UA },
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method: "initialize",
			params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "marketplace-check", version: "1" } },
		}),
		signal: AbortSignal.timeout(15_000),
	});
	await r.body?.cancel().catch(() => {});
	return r.status;
}

/** Whether a connector's address behaves as its auth says, and why. */
export async function probe(e: Obj): Promise<[boolean, string]> {
	const url = String(e.url);
	let status: number;
	try {
		status = await initializeStatus(url);
	} catch (err) {
		return [false, `unreachable: ${(err as Error).message}`];
	}
	if (e.auth === "none") return [status === 200, `initialize answered ${status}`];
	if (typeof e.auth === "object") return [[200, 401, 403].includes(status), `answered ${status} without a key`];
	if (status !== 401) return [false, `expected a sign-in request (401), got ${status}`];
	const u = new URL(url);
	const path = u.pathname.replace(/\/+$/, "");
	const prm =
		(await getJson(`${u.origin}/.well-known/oauth-protected-resource${path}`)) ??
		(await getJson(`${u.origin}/.well-known/oauth-protected-resource`)) ??
		{};
	const servers = Array.isArray(prm.authorization_servers) ? prm.authorization_servers : [];
	const issuer = typeof servers[0] === "string" && isHttps(servers[0]) ? servers[0] : u.origin;
	const a = new URL(issuer);
	const ap = a.pathname.replace(/\/+$/, "");
	const meta =
		(await getJson(`${a.origin}/.well-known/oauth-authorization-server${ap}`)) ??
		(await getJson(`${a.origin}/.well-known/openid-configuration${ap}`)) ??
		(await getJson(`${a.origin}${ap}/.well-known/openid-configuration`)) ??
		{};
	return meta.registration_endpoint ? [true, "signs in with automatic registration"] : [false, "no automatic client registration found"];
}
