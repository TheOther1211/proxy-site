"use strict";
/**
 * @type {HTMLFormElement}
 */
const form = document.getElementById("sj-form");
/**
 * @type {HTMLInputElement}
 */
const address = document.getElementById("sj-address");
/**
 * @type {HTMLInputElement}
 */
const searchEngine = document.getElementById("sj-search-engine");
/**
 * @type {HTMLParagraphElement}
 */
const error = document.getElementById("sj-error");
/**
 * @type {HTMLPreElement}
 */
const errorCode = document.getElementById("sj-error-code");

const { ScramjetController } = $scramjetLoadController();

const scramjet = new ScramjetController({
	files: {
		wasm: "/scram/scramjet.wasm.wasm",
		all: "/scram/scramjet.all.js",
		sync: "/scram/scramjet.sync.js",
	},
});

scramjet.init();

const connection = new BareMux.BareMuxConnection("/baremux/worker.js");

form.addEventListener("submit", async (event) => {
	event.preventDefault();

	try {
		await registerSW();
	} catch (err) {
		error.textContent = "Failed to register service worker.";
		errorCode.textContent = err.toString();
		throw err;
	}

	const url = search(address.value, searchEngine.value);

	let wispUrl =
		(location.protocol === "https:" ? "wss" : "ws") +
		"://" +
		location.host +
		"/wisp/";
	if ((await connection.getTransport()) !== "/libcurl/index.mjs") {
		await connection.setTransport("/libcurl/index.mjs", [
			{ websocket: wispUrl },
		]);
	}
	const frame = scramjet.createFrame();
	frame.frame.id = "sj-frame";
	document.body.appendChild(frame.frame);
	attachUserscripts(frame);
	frame.go(url);
});


// Userscripts are stored only in this browser and run after a matching page loads.
const userscriptKey = "proxy-userscripts-v1";
let userscripts = [];
try { const saved = JSON.parse(localStorage.getItem(userscriptKey) || "[]"); if (Array.isArray(saved)) userscripts = saved; } catch (_) {}
let activeFrame = null;
const manager = document.createElement("details");
manager.id = "userscript-manager";
manager.style.cssText = "position:fixed;top:12px;right:12px;z-index:2147483647;width:min(380px,90vw);color:white;font:14px system-ui";
const view = [];
view.push(`<style>#userscript-manager summary{cursor:pointer;background:#343434;padding:10px;border-radius:8px;text-align:center}`);
view.push(`#userscript-manager .us-panel{background:#222;padding:12px;border:1px solid #777;border-radius:8px}`);
view.push(`#userscript-manager label{display:block;margin:8px 0 4px}#userscript-manager input:not([type=checkbox]),#userscript-manager textarea,#userscript-manager select{box-sizing:border-box;width:100%;background:#333;color:white;border:1px solid #777;padding:6px}`);
view.push(`#userscript-manager textarea{height:150px;font:12px monospace}#userscript-manager button{margin:8px 5px 0 0;padding:6px}#userscript-manager small{display:block;margin-top:8px}</style>`);
view.push(`<summary>Userscripts</summary><div class="us-panel"><select id="us-list" aria-label="Choose a script"></select>`);
view.push(`<label for="us-name">Name</label><input id="us-name"><label for="us-match">Match patterns (space-separated)</label><input id="us-match" placeholder="https://example.org/*">`);
view.push(`<label for="us-code">JavaScript</label><textarea id="us-code" spellcheck="false"></textarea><label><input id="us-enabled" type="checkbox" checked> Enabled</label>`);
view.push(`<button id="us-save" type="button">Save</button><button id="us-delete" type="button">Delete</button><button id="us-reload" type="button">Reload page</button>`);
view.push(`<small>Runs after page load. Basic page JavaScript only; GM APIs and special run-at modes are not supported. Use trusted scripts.</small><small id="us-status" role="status"></small></div>`);
manager.innerHTML = view.join("");
document.body.appendChild(manager);
const us = (id) => manager.querySelector("#us-" + id);
function persistUserscripts() { localStorage.setItem(userscriptKey, JSON.stringify(userscripts)); }
function fillUserscript() {
	const s = userscripts[Number(us("list").value)];
	us("name").value = s?.name || "";
	us("match").value = s?.match || "";
	us("code").value = s?.code || "";
	us("enabled").checked = s ? !!s.enabled : true;
	us("status").textContent = "";
}
function refreshUserscripts(index = -1) {
	const list = us("list");
	list.replaceChildren(new Option("New script", "-1"));
	userscripts.forEach((s, i) => list.add(new Option((s.enabled ? "" : "(off) ") + s.name, String(i))));
	list.value = String(index);
	fillUserscript();
}
us("list").addEventListener("change", fillUserscript);
function saveUserscript() {
	const name = us("name").value.trim();
	const match = us("match").value.trim();
	const code = us("code").value;
	if (!name || !match || !code.trim()) { us("status").textContent = "Name, match pattern and code are required."; return; }
	let i = Number(us("list").value);
	const s = { name, match, code, enabled: us("enabled").checked };
	if (i < 0) { i = userscripts.length; userscripts.push(s); } else userscripts[i] = s;
	try { persistUserscripts(); refreshUserscripts(i); us("status").textContent = "Saved. Reload the page to apply."; }
	catch (e) { us("status").textContent = "Could not save: " + e.message; }
}
us("save").onclick = saveUserscript;
function deleteUserscript() {
	const i = Number(us("list").value);
	if (i < 0 || !confirm("Delete this script?")) return;
	userscripts.splice(i, 1);
	try { persistUserscripts(); refreshUserscripts(); }
	catch (e) { us("status").textContent = e.message; }
}
us("delete").onclick = deleteUserscript;
us("reload").onclick = () => { if (activeFrame) activeFrame.reload(); };
refreshUserscripts();
function matchesPattern(pattern, target) {
	if (pattern === "<all_urls>") return /^https?:/.test(target);
	const m = /^(\*|https?):\/\/([^/]+)(\/.*)$/.exec(pattern);
	if (!m) return false;
	const u = new URL(target);
	if (u.protocol !== "http:" && u.protocol !== "https:") return false;
	if (m[1] !== "*" && u.protocol !== m[1] + ":") return false;
	const h = m[2].toLowerCase(), host = u.hostname.toLowerCase();
	if (h !== "*" && (h.startsWith("*.") ? host !== h.slice(2) && !host.endsWith("." + h.slice(2)) : host !== h)) return false;
	const path = u.pathname + u.search;
	let pos = 0;
	for (const part of m[3].split("*")) { const at = path.indexOf(part, pos); if (at < 0 || (pos === 0 && at !== 0)) return false; pos = at + part.length; }
	return m[3].endsWith("*") || pos === path.length;
}
function runUserscript(s, frame, target) {
	if (!s.enabled || typeof s.match !== "string" || typeof s.code !== "string") return;
	if (!s.match.split(/\s+/).some((p) => matchesPattern(p, target))) return;
	try { frame.frame.contentWindow.eval(s.code); }
	catch (e) { us("status").textContent = "Script error: " + e.message; }
}
function runFrameScripts(frame) {
	try { const target = String(frame.url); us("status").textContent = "Page: " + target; userscripts.forEach((s) => runUserscript(s, frame, target)); }
	catch (e) { us("status").textContent = "Could not run scripts: " + e.message; }
}
function attachUserscripts(frame) {
	activeFrame = frame;
	frame.frame.addEventListener("load", () => runFrameScripts(frame));
}