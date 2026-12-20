#!/usr/bin/env node
/**
 * Jev Gate A for the prepare-tickets wrapper skill.
 *
 * Jev supplies typed judgments (noul probabilities); this script owns the
 * question wording, thresholds, decision tables, fail-open behavior, and usage
 * logging. It never publishes or edits GitHub issues.
 *
 * Modes:
 *   spec    --draft-file <path> [--issue <n>] [--origin-file <path>] [--state-dir <dir>]
 *   tickets --tickets-file <path> [--state-dir <dir>]
 *
 * API failures and missing credentials return exit code 0 with
 * `"decision": "fallback"` / `"overall": "fallback"` so the wrapper skill can
 * continue the existing matt flow and report that the gate was skipped.
 * Invalid local inputs exit with a non-zero status.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

export const API_URL = "https://api.typesafe.ai/v1/systemone";
export const DEFAULT_MODEL = "jev-latest";
export const REQUEST_TIMEOUT_MS = 15000;
export const JEV_INPUT_USD_PER_MTOK = 0.042;

const MAX_DRAFT_CHARS = 32000;
const MAX_ORIGIN_CHARS = 10000;
const MAX_ISSUE_BODY_CHARS = 12000;
const MAX_COMMENT_CHARS = 2000;
const MAX_ORIGIN_COMMENTS = 5;
const MAX_TICKET_BODY_CHARS = 8000;
const MAX_TICKETS_PER_BATCH = 20;
const MAX_TOTAL_JUDGMENT_CHARS = 45000;

export const SPEC_THRESHOLDS = Object.freeze({
	decisionHigh: 0.65,
	decisionLow: 0.35,
	acceptanceLow: 0.45,
	scopeLow: 0.45,
	clarityHigh: 0.6,
	unrequestedScopeHigh: 0.65,
	intentLow: 0.5,
	intentClearHigh: 0.6,
});

export const TICKET_THRESHOLDS = Object.freeze({
	decisionHigh: 0.65,
	decisionLow: 0.35,
	selfContainedLow: 0.5,
	verifiableLow: 0.45,
	onePrSizedLow: 0.4,
	behaviorLow: 0.45,
	edgesLow: 0.45,
	clarityHigh: 0.6,
});

export const TICKET_BATCH_THRESHOLDS = Object.freeze({
	scopeCreepHigh: 0.65,
	coverageLow: 0.5,
	coverageClearHigh: 0.6,
	scopeCreepLow: 0.35,
});

export const ACTIONS = Object.freeze({
	spec: {
		approve: "Publish the spec per to-spec, apply ready-for-agent, and record the verdict.",
		revise_spec:
			"Revise the draft spec to add verifiable acceptance criteria and bounded scope, then rerun the gate.",
		reconcile_intent:
			"Reconcile the draft spec with the originating request, then rerun the gate.",
		needs_human:
			"Stop before publishing. List the open product or design decisions for the maintainer.",
		confirm_with_maintainer:
			"Show the probabilities and ask the maintainer to confirm before publishing.",
		fallback:
			"Jev is unavailable or returned an invalid response. Continue the existing to-spec flow, then report that the gate was skipped.",
	},
	tickets: {
		ready: "Eligible to publish with ready-for-agent once the whole batch is ready.",
		revise_or_split:
			"Revise the ticket brief, split the ticket further, or correct its blocking edges, then rerun the batch gate. Do not publish this batch yet.",
		needs_human:
			"Do not publish as ready-for-agent. Hold the ticket for maintainer input or route it to ready-for-human.",
		uncertain:
			"Leave the ticket unlabeled for maintainer review. Do not publish this batch yet.",
		fallback:
			"Jev is unavailable or returned an invalid response. Continue the existing to-tickets flow, including its user confirmation step, and report that the gate was skipped.",
	},
	ticketBatch: {
		approve: "The ticket batch covers the spec without unrequested work.",
		revise_scope:
			"Remove or realign work in the tickets that the spec does not require, then rerun the gate.",
		revise_coverage:
			"Add tickets or revise the split so the tickets cover every behavior required by the spec, then rerun the gate.",
		confirm_with_maintainer:
			"Show the batch probabilities and ask the maintainer to confirm before publishing.",
		fallback:
			"Jev is unavailable or returned an invalid response. Continue the existing to-tickets flow, including its user confirmation step, and report that the gate was skipped.",
	},
});

function noul(instructions, criteria) {
	return { type: "noul", instructions, criteria };
}

export function buildSpecQuestions({ hasOrigin }) {
	const questions = {
		has_unresolved_product_decision: noul(
			"Does `draft_spec.text` leave a product, UX, or policy decision open that an implementer cannot settle from the spec or origin alone?",
			{
				true: "An implementer would have to ask a product, UX, or policy question that the spec or origin does not answer.",
				false: "Every product, UX, and policy choice needed to implement the spec is already settled or visibly out of scope.",
			},
		),
		acceptance_is_verifiable: noul(
			"Does `draft_spec.text` state observable acceptance behavior or a verification method for the behavior it requires?",
			{
				true: "At least the core behavior has a concrete expected result, reproduction, or testable acceptance criterion that an implementer can check.",
				false: "Completion would be a judgment call because the spec only states aspirations or vague behavior.",
			},
		),
		scope_is_bounded: noul(
			"Does `draft_spec.text` make clear what is in scope and out of scope so an implementer can tell what not to build?",
			{
				true: "The spec defines the requested behavior and excludes or bounds adjacent work sufficiently to prevent scope drift.",
				false: "The spec is open-ended or leaves the boundaries of the change ambiguous.",
			},
		),
	};
	if (hasOrigin) {
		questions.covers_origin_request = noul(
			"Does `draft_spec.text` cover the behavior requested in `origin`?",
			{
				true: "The draft addresses the behavior described by the originating request or issue.",
				false: "The draft drops, contradicts, or misreads behavior requested by the origin.",
			},
		);
		questions.adds_unrequested_scope = noul(
			"Does `draft_spec.text` include behavior that `origin` did not ask for?",
			{
				true: "The draft adds features, changes, or constraints that go beyond the originating request.",
				false: "The draft stays within the behavior requested by the origin.",
			},
		);
	}
	return questions;
}

export function buildTicketQuestions(ticketIds) {
	const questions = {};
	for (const id of ticketIds) {
		const ref = `tickets.${id}`;
		questions[`self_contained::${id}`] = noul(
			`Does \`${ref}.title\` and \`${ref}.body\` contain enough context and acceptance detail for an implementer to complete it without reading the originating conversation?`,
			{
				true: "The ticket stands alone with the behavior, boundaries, and acceptance criteria an implementer needs.",
				false: "The ticket assumes context from an earlier conversation or leaves important behavior unspecified.",
			},
		);
		questions[`verifiable::${id}`] = noul(
			`Does \`${ref}\` state an observable completion criterion or verification for the behavior it requires?`,
			{
				true: "The ticket names an observable result, reproduction, or testable criterion that can show the work is done.",
				false: "The ticket describes work without a way to tell whether it is complete or correct.",
			},
		);
		questions[`needs_product_decision::${id}`] = noul(
			`Does implementing \`${ref}\` require a product, UX, or policy decision that is not settled in \`${ref}\`?`,
			{
				true: "An implementer would have to ask the maintainer a product or design question before finishing the ticket.",
				false: "The product and design choices needed for this ticket are settled by the ticket text.",
			},
		);
		questions[`one_pr_sized::${id}`] = noul(
			`Can \`${ref}\` be completed as one focused pull request without splitting it into independent deliverables?`,
			{
				true: "The ticket is a single coherent slice that can be implemented, verified, and reviewed in one PR.",
				false: "The ticket combines independently verifiable deliverables that should be separate tickets.",
			},
		);
		questions[`delivers_end_to_end_behavior::${id}`] = noul(
			`Does \`${ref}\` describe an end-to-end behavior that can be demonstrated or verified on its own, rather than one horizontal layer of a larger implementation?`,
			{
				true: "The ticket cuts through the layers needed to deliver a complete, testable behavior.",
				false: "The ticket is only a layer, schema step, or partial piece that cannot demonstrate behavior on its own.",
			},
		);
		questions[`blocking_edges_correct::${id}`] = noul(
			`Does \`${ref}.blocked_by\` list exactly the tickets from \`batch_tickets\` that must complete before \`${ref}\` can start?`,
			{
				true: "The list includes every true prerequisite from the batch and no ticket that is unrelated or comes later.",
				false: "The list is missing a prerequisite, includes a ticket that is not a prerequisite, or both.",
			},
		);
	}
	return questions;
}

export function buildTicketBatchQuestions() {
	return {
		tickets_cover_spec: noul(
			"Do the tickets together cover every behavior required by `spec.text`?",
			{
				true: "Together the tickets account for every behavior the spec requires; no required behavior is left without a ticket.",
				false: "At least one behavior required by the spec is missing from the tickets or only partially covered.",
			},
		),
		tickets_add_unrequested_work: noul(
			"Do the tickets include work that `spec.text` does not require?",
			{
				true: "At least one ticket asks for behavior, refactoring, or scope that the spec does not require.",
				false: "The tickets stay within the behavior required by the spec.",
			},
		),
	};
}

function clamp01(value) {
	if (!Number.isFinite(value)) return undefined;
	return Math.min(1, Math.max(0, value));
}

export function probabilityOf(answer) {
	if (!answer || typeof answer !== "object") return undefined;
	if (answer.type === "noul" && typeof answer.noul === "number") return clamp01(answer.noul);
	if (typeof answer.probability === "number") return clamp01(answer.probability);
	if (typeof answer.noul === "number") return clamp01(answer.noul);
	return undefined;
}

export function decideSpec(probabilities, thresholds = SPEC_THRESHOLDS) {
	const p = probabilities;
	if (p.has_unresolved_product_decision >= thresholds.decisionHigh) {
		return {
			decision: "needs_human",
			reason: "has_unresolved_product_decision is high; the spec still needs a product or design decision.",
		};
	}
	const hasOrigin =
		typeof p.covers_origin_request === "number" &&
		typeof p.adds_unrequested_scope === "number";
	if (hasOrigin) {
		if (p.adds_unrequested_scope >= thresholds.unrequestedScopeHigh) {
			return {
				decision: "reconcile_intent",
				reason: "adds_unrequested_scope is high; the draft goes beyond the originating request.",
			};
		}
		if (p.covers_origin_request < thresholds.intentLow) {
			return {
				decision: "reconcile_intent",
				reason: "covers_origin_request is low; the draft does not faithfully cover the originating request.",
			};
		}
	}
	if (
		p.acceptance_is_verifiable < thresholds.acceptanceLow ||
		p.scope_is_bounded < thresholds.scopeLow
	) {
		return {
			decision: "revise_spec",
			reason: "The draft needs verifiable acceptance criteria or a clearer scope boundary.",
		};
	}
	const clear =
		p.has_unresolved_product_decision <= thresholds.decisionLow &&
		p.acceptance_is_verifiable >= thresholds.clarityHigh &&
		p.scope_is_bounded >= thresholds.clarityHigh &&
		(!hasOrigin ||
			(p.covers_origin_request >= thresholds.intentClearHigh &&
				p.adds_unrequested_scope <= thresholds.decisionLow));
	if (clear) {
		return {
			decision: "approve",
			reason: "All spec readiness probabilities are in the clear ranges.",
		};
	}
	return {
		decision: "confirm_with_maintainer",
		reason: "At least one probability is in the uncertain band; confirm with the maintainer before publishing.",
	};
}

export function decideTicket(probabilities, thresholds = TICKET_THRESHOLDS) {
	const p = probabilities;
	if (p.needs_product_decision >= thresholds.decisionHigh) {
		return {
			decision: "needs_human",
			reason: "needs_product_decision is high; the ticket still depends on a product or design choice.",
		};
	}
	const weak = [];
	if (p.self_contained < thresholds.selfContainedLow) weak.push("self_contained");
	if (p.verifiable < thresholds.verifiableLow) weak.push("verifiable");
	if (p.one_pr_sized < thresholds.onePrSizedLow) weak.push("one_pr_sized");
	if (p.delivers_end_to_end_behavior < thresholds.behaviorLow) {
		weak.push("delivers_end_to_end_behavior");
	}
	if (p.blocking_edges_correct < thresholds.edgesLow) weak.push("blocking_edges_correct");
	if (weak.length > 0) {
		return {
			decision: "revise_or_split",
			reason: `Ticket needs revision: ${weak.join(", ")} below threshold.`,
		};
	}
	const clear =
		p.needs_product_decision <= thresholds.decisionLow &&
		p.self_contained >= thresholds.clarityHigh &&
		p.verifiable >= thresholds.clarityHigh &&
		p.one_pr_sized >= thresholds.clarityHigh &&
		p.delivers_end_to_end_behavior >= thresholds.clarityHigh &&
		p.blocking_edges_correct >= thresholds.clarityHigh;
	if (clear) {
		return {
			decision: "ready",
			reason: "All ticket readiness probabilities are in the clear ranges.",
		};
	}
	return {
		decision: "uncertain",
		reason: "At least one probability is in the uncertain band; leave the ticket for maintainer review.",
	};
}

export function decideTicketBatch(probabilities, thresholds = TICKET_BATCH_THRESHOLDS) {
	const p = probabilities;
	if (p.tickets_add_unrequested_work >= thresholds.scopeCreepHigh) {
		return {
			decision: "revise_scope",
			reason: "tickets_add_unrequested_work is high; the tickets include work outside the spec.",
		};
	}
	if (p.tickets_cover_spec < thresholds.coverageLow) {
		return {
			decision: "revise_coverage",
			reason: "tickets_cover_spec is low; required behavior is missing from the ticket set.",
		};
	}
	const clear =
		p.tickets_cover_spec >= thresholds.coverageClearHigh &&
		p.tickets_add_unrequested_work <= thresholds.scopeCreepLow;
	if (clear) {
		return {
			decision: "approve",
			reason: "The batch covers the spec without unrequested work in the clear ranges.",
		};
	}
	return {
		decision: "confirm_with_maintainer",
		reason: "At least one batch probability is in the uncertain band; confirm with the maintainer.",
	};
}
function hashText(value) {
	return createHash("sha256").update(String(value ?? "")).digest("hex");
}

function sliceText(value, maxChars) {
	const text = typeof value === "string" ? value : String(value ?? "");
	if (text.length <= maxChars) return { text, truncated: false };
	return { text: `${text.slice(0, maxChars)}\n[truncated]`, truncated: true };
}

function estimateCostUsd(inputTokens) {
	return (Math.max(0, inputTokens) * JEV_INPUT_USD_PER_MTOK) / 1_000_000;
}

function usageNumbers(body) {
	const usage = body?.usage ?? {};
	const input = Number(usage.input_tokens ?? usage.input ?? 0);
	const output = Number(usage.output_tokens ?? usage.output ?? 0);
	const inputTokens = Number.isFinite(input) ? input : 0;
	const outputTokens = Number.isFinite(output) ? output : 0;
	return {
		inputTokens,
		outputTokens,
		totalTokens: inputTokens + outputTokens,
	};
}

function retryable(error) {
	if (error?.retryable) return true;
	const message = error instanceof Error ? error.message : String(error);
	return /fetch failed|network|ECONN|ETIMEDOUT|ENOTFOUND|timeout|aborted/i.test(message);
}

function sleep(ms) {
	return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function callJev({ state, questions, model }) {
	const apiKey = process.env.TYPESAFE_API_KEY?.trim();
	if (!apiKey) throw new Error("TYPESAFE_API_KEY is not set");
	const startedAt = Date.now();
	let lastError;
	for (let attempt = 1; attempt <= 2; attempt += 1) {
		try {
			const response = await fetch(API_URL, {
				method: "POST",
				headers: {
					Authorization: `Bearer ${apiKey}`,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ model, state, questions }),
				signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
			});
			const text = await response.text();
			if (!response.ok) {
				const error = new Error(`HTTP ${response.status}: ${text.slice(0, 300)}`);
				error.retryable = response.status === 429 || response.status >= 500;
				throw error;
			}
			let body;
			try {
				body = JSON.parse(text);
			} catch {
				throw new Error(`invalid JSON response: ${text.slice(0, 200)}`);
			}
			const answers = body?.answers;
			if (!answers || typeof answers !== "object") {
				throw new Error("response is missing answers");
			}
			const probabilities = {};
			for (const id of Object.keys(questions)) {
				const value = probabilityOf(answers[id]);
				if (typeof value !== "number") {
					throw new Error(`response is missing a noul answer for ${id}`);
				}
				probabilities[id] = value;
			}
			const usage = usageNumbers(body);
			return {
				model: typeof body.model === "string" && body.model ? body.model : model,
				probabilities,
				usage,
				latencyMs: Date.now() - startedAt,
			};
		} catch (error) {
			lastError = error;
			if (attempt < 2 && retryable(error)) {
				await sleep(400);
				continue;
			}
			throw error;
		}
	}
	throw lastError;
}

async function appendLog(stateDir, record) {
	if (!stateDir) return;
	try {
		await mkdir(stateDir, { recursive: true });
		await appendFile(
			resolve(stateDir, "jev.jsonl"),
			`${JSON.stringify(record)}\n`,
			"utf8",
		);
	} catch {
		// Best effort: a logging failure never changes a gate decision.
	}
}

function fetchIssueContext(issueNumber) {
	const raw = execFileSync(
		"gh",
		[
			"issue",
			"view",
			String(issueNumber),
			"--json",
			"number,title,body,labels,comments",
		],
		{ encoding: "utf8", timeout: 15000, stdio: ["ignore", "pipe", "pipe"] },
	);
	const issue = JSON.parse(raw);
	const body = sliceText(issue.body ?? "", MAX_ISSUE_BODY_CHARS);
	const comments = Array.isArray(issue.comments) ? issue.comments.slice(-MAX_ORIGIN_COMMENTS) : [];
	return {
		number: issue.number ?? Number(issueNumber),
		title: issue.title ?? "",
		body: body.text,
		...(body.truncated ? { body_truncated: true } : {}),
		labels: Array.isArray(issue.labels)
			? issue.labels.map((label) => (typeof label === "string" ? label : label?.name)).filter(Boolean)
			: [],
		comments: comments.map((comment) => ({
			author: comment?.author?.login ?? "",
			body: sliceText(comment?.body ?? "", MAX_COMMENT_CHARS).text,
		})),
	};
}

async function readTextFile(path, label) {
	try {
		return await readFile(path, "utf8");
	} catch (error) {
		throw new Error(`cannot read ${label} (${path}): ${error instanceof Error ? error.message : String(error)}`);
	}
}

function fallbackSpec(error) {
	const reason = error instanceof Error ? error.message : String(error);
	return {
		ok: false,
		mode: "spec",
		model: process.env.JEV_MODEL?.trim() || DEFAULT_MODEL,
		error: reason,
		decision: "fallback",
		reason,
		action: ACTIONS.spec.fallback,
	};
}

function fallbackTickets(error, tickets = []) {
	const reason = error instanceof Error ? error.message : String(error);
	return {
		ok: false,
		mode: "tickets",
		model: process.env.JEV_MODEL?.trim() || DEFAULT_MODEL,
		error: reason,
		overall: "fallback",
		reason,
		next_action: ACTIONS.ticketBatch.fallback,
		batch: {
			decision: "fallback",
			reason,
			action: ACTIONS.ticketBatch.fallback,
		},
		tickets: tickets.map((ticket) => ({
			key: ticket.key,
			title: ticket.title,
			decision: "fallback",
			action: ACTIONS.tickets.fallback,
		})),
	};
}
export async function runSpec({
	draftFile,
	issueNumber,
	originFile,
	stateDir,
	model = process.env.JEV_MODEL?.trim() || DEFAULT_MODEL,
	apiCall = callJev,
}) {
	const draftRaw = await readTextFile(draftFile, "spec draft");
	const draft = sliceText(draftRaw, MAX_DRAFT_CHARS);
	const notes = [];
	if (draft.truncated) notes.push(`spec draft truncated to ${MAX_DRAFT_CHARS} chars for judgment`);

	let origin;
	if (issueNumber) {
		const issue = fetchIssueContext(issueNumber);
		origin = { ...(origin ?? {}), issue };
	}
	if (originFile) {
		const originRaw = await readTextFile(originFile, "origin file");
		const request = sliceText(originRaw, MAX_ORIGIN_CHARS);
		if (request.truncated) notes.push(`origin file truncated to ${MAX_ORIGIN_CHARS} chars for judgment`);
		origin = { ...(origin ?? {}), request: request.text };
	}
	if (!origin) notes.push("no origin issue or origin file; covers_origin_request/adds_unrequested_scope were not judged");

	const hasOrigin = Boolean(origin);
	const state = { draft_spec: { text: draft.text }, ...(origin ? { origin } : {}) };
	const questions = buildSpecQuestions({ hasOrigin });
	let result;
	try {
		result = await apiCall({ state, questions, model });
	} catch (error) {
		const fallback = fallbackSpec(error);
		await appendLog(stateDir, {
			at: new Date().toISOString(),
			mode: "spec",
			ok: false,
			model,
			error: fallback.error,
			decision: "fallback",
			inputHash: hashText(`${draftRaw}\n${issueNumber ?? ""}\n${originFile ?? ""}`),
		});
		return fallback;
	}
	const decided = decideSpec(result.probabilities);
	const output = {
		ok: true,
		mode: "spec",
		model: result.model,
		decision: decided.decision,
		reason: decided.reason,
		action: ACTIONS.spec[decided.decision],
		probabilities: result.probabilities,
		...(notes.length ? { notes } : {}),
		usage: {
			...result.usage,
			costUsd: estimateCostUsd(result.usage.inputTokens),
			latencyMs: result.latencyMs,
		},
	};
	await appendLog(stateDir, {
		at: new Date().toISOString(),
		mode: "spec",
		ok: true,
		model: result.model,
		decision: decided.decision,
		reason: decided.reason,
		probabilities: result.probabilities,
		usage: output.usage,
		inputHash: hashText(`${draftRaw}\n${issueNumber ?? ""}\n${originFile ?? ""}`),
	});
	return output;
}

function normalizeTickets(data) {
	const rawTickets = Array.isArray(data) ? data : data?.tickets;
	if (!Array.isArray(rawTickets) || rawTickets.length === 0) {
		throw new Error("tickets file must contain a non-empty array or { tickets: [...] }");
	}
	if (rawTickets.length > MAX_TICKETS_PER_BATCH) {
		throw new Error(
			`tickets file has ${rawTickets.length} tickets; at most ${MAX_TICKETS_PER_BATCH} fit one batch gate`,
		);
	}
	const seen = new Set();
	const tickets = rawTickets.map((raw, index) => {
		if (!raw || typeof raw !== "object") {
			throw new Error(`ticket at index ${index} must be an object`);
		}
		const key = String(raw.key ?? index + 1).trim() || String(index + 1);
		if (seen.has(key)) throw new Error(`duplicate ticket key: ${key}`);
		seen.add(key);
		const title = String(raw.title ?? "").trim();
		const body = String(raw.body ?? "").trim();
		if (!title) throw new Error(`ticket ${key} is missing title`);
		if (!body) throw new Error(`ticket ${key} is missing body`);
		if (raw.blocked_by != null && !Array.isArray(raw.blocked_by)) {
			throw new Error(`ticket ${key} blocked_by must be an array of ticket keys`);
		}
		const blockedBy = [...new Set((raw.blocked_by ?? []).map((value) => String(value).trim()).filter(Boolean))];
		return { key, title, body, blockedBy };
	});
	validateTicketGraph(tickets);
	return tickets;
}

export function validateTicketGraph(tickets) {
	const keys = new Set(tickets.map((ticket) => ticket.key));
	const errors = [];
	const deps = new Map();
	for (const ticket of tickets) {
		deps.set(ticket.key, ticket.blockedBy);
		for (const dep of ticket.blockedBy) {
			if (dep === ticket.key) errors.push(`ticket ${ticket.key} is blocked by itself`);
			else if (!keys.has(dep)) errors.push(`ticket ${ticket.key} is blocked by unknown ticket ${dep}`);
		}
	}
	const state = new Map();
	const stack = [];
	const visit = (key) => {
		const current = state.get(key) ?? 0;
		if (current === 1) {
			const cycleStart = stack.indexOf(key);
			const cycle = [...stack.slice(cycleStart), key].join(" -> ");
			errors.push(`ticket dependency cycle: ${cycle}`);
			return;
		}
		if (current === 2) return;
		state.set(key, 1);
		stack.push(key);
		for (const dep of deps.get(key) ?? []) {
			if (keys.has(dep)) visit(dep);
		}
		stack.pop();
		state.set(key, 2);
	};
	for (const ticket of tickets) visit(ticket.key);
	if (errors.length > 0) {
		throw new Error(`invalid ticket graph: ${errors.join("; ")}`);
	}
	return true;
}

export async function runTickets({
	ticketsFile,
	specFile,
	stateDir,
	model = process.env.JEV_MODEL?.trim() || DEFAULT_MODEL,
	apiCall = callJev,
}) {
	if (!specFile) throw new Error("specFile is required for tickets mode");
	const raw = await readTextFile(ticketsFile, "tickets file");
	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch (error) {
		throw new Error(`tickets file is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
	}
	const tickets = normalizeTickets(parsed);
	const specRaw = await readTextFile(specFile, "spec file");
	const spec = sliceText(specRaw, MAX_DRAFT_CHARS);
	const notes = [];
	if (spec.truncated) notes.push(`spec file truncated to ${MAX_DRAFT_CHARS} chars for judgment`);

	const idByKey = new Map();
	const ticketsState = {};
	const batchTickets = {};
	let totalChars = spec.text.length;
	for (let index = 0; index < tickets.length; index += 1) {
		const ticket = tickets[index];
		const id = `t${index + 1}`;
		idByKey.set(ticket.key, id);
		batchTickets[id] = ticket.title;
		totalChars += ticket.title.length;
	}
	for (const ticket of tickets) {
		const id = idByKey.get(ticket.key);
		const body = sliceText(ticket.body, MAX_TICKET_BODY_CHARS);
		if (body.truncated) {
			notes.push(`ticket ${ticket.key} body truncated to ${MAX_TICKET_BODY_CHARS} chars for judgment`);
		}
		totalChars += body.text.length;
		ticketsState[id] = {
			title: ticket.title,
			body: body.text,
			blocked_by: ticket.blockedBy.map((dep) => idByKey.get(dep)),
		};
	}
	if (totalChars > MAX_TOTAL_JUDGMENT_CHARS) {
		throw new Error(
			`ticket batch is too large for one Jev request (${totalChars} chars > ${MAX_TOTAL_JUDGMENT_CHARS}); split the batch or shorten ticket bodies`,
		);
	}
	const questions = { ...buildTicketQuestions(Object.keys(ticketsState)), ...buildTicketBatchQuestions() };
	let result;
	try {
		result = await apiCall({
			state: {
				spec: { text: spec.text },
				batch_tickets: batchTickets,
				tickets: ticketsState,
			},
			questions,
			model,
		});
	} catch (error) {
		const fallback = fallbackTickets(error, tickets);
		await appendLog(stateDir, {
			at: new Date().toISOString(),
			mode: "tickets",
			ok: false,
			model,
			error: fallback.error,
			decision: "fallback",
			inputHash: hashText(`${raw}\n${specRaw}`),
		});
		return fallback;
	}

	const results = tickets.map((ticket, index) => {
		const id = `t${index + 1}`;
		const probabilities = {
			self_contained: result.probabilities[`self_contained::${id}`],
			verifiable: result.probabilities[`verifiable::${id}`],
			needs_product_decision: result.probabilities[`needs_product_decision::${id}`],
			one_pr_sized: result.probabilities[`one_pr_sized::${id}`],
			delivers_end_to_end_behavior: result.probabilities[`delivers_end_to_end_behavior::${id}`],
			blocking_edges_correct: result.probabilities[`blocking_edges_correct::${id}`],
		};
		const decided = decideTicket(probabilities);
		return {
			key: ticket.key,
			title: ticket.title,
			probabilities,
			decision: decided.decision,
			reason: decided.reason,
			action: ACTIONS.tickets[decided.decision],
		};
	});
	const batchProbabilities = {
		tickets_cover_spec: result.probabilities.tickets_cover_spec,
		tickets_add_unrequested_work: result.probabilities.tickets_add_unrequested_work,
	};
	const batchDecided = decideTicketBatch(batchProbabilities);
	const allReady = results.every((item) => item.decision === "ready") && batchDecided.decision === "approve";
	const usage = {
		...result.usage,
		costUsd: estimateCostUsd(result.usage.inputTokens),
		latencyMs: result.latencyMs,
	};
	const output = {
		ok: true,
		mode: "tickets",
		model: result.model,
		overall: allReady ? "all_ready" : "not_ready",
		next_action: allReady
			? "All tickets and the batch check are clear. Publish in dependency order per to-tickets, apply ready-for-agent, and record verdict comments without asking the user to confirm the split again."
			: "Do not publish this batch yet. Handle non-ready tickets and batch decisions (revise/split or ask the maintainer), then rerun the batch gate.",
		batch: {
			probabilities: batchProbabilities,
			decision: batchDecided.decision,
			reason: batchDecided.reason,
			action: ACTIONS.ticketBatch[batchDecided.decision],
		},
		tickets: results,
		...(notes.length ? { notes } : {}),
		usage,
	};
	await appendLog(stateDir, {
		at: new Date().toISOString(),
		mode: "tickets",
		ok: true,
		model: result.model,
		overall: output.overall,
		batch: {
			decision: batchDecided.decision,
			probabilities: batchProbabilities,
		},
		decisions: results.map((item) => ({ key: item.key, decision: item.decision })),
		usage,
		inputHash: hashText(`${raw}\n${specRaw}`),
	});
	return output;
}
function printHelp() {
	console.log(`Usage:
  node jev-gate.mjs spec --draft-file <path> [--issue <n>] [--origin-file <path>] [--state-dir <dir>]
  node jev-gate.mjs tickets --tickets-file <path> --spec-file <path> [--state-dir <dir>]

Environment:
  TYPESAFE_API_KEY   TypeSafe API key (required for a live judgment)
  JEV_MODEL          Optional model override (default: jev-latest)

Exit codes:
  0  judgment produced, or fail-open fallback JSON produced
  2  invalid arguments or unreadable/invalid local input`);
}

async function main(argv) {
	const rawMode = argv[0];
	if (!rawMode || rawMode === "--help" || rawMode === "-h") {
		printHelp();
		process.exit(rawMode ? 0 : 2);
	}
	if (rawMode !== "spec" && rawMode !== "tickets") {
		console.error(`unknown mode: ${rawMode}`);
		printHelp();
		process.exit(2);
	}
	const options =
		rawMode === "spec"
			? {
					"draft-file": { type: "string" },
					issue: { type: "string" },
					"origin-file": { type: "string" },
					"state-dir": { type: "string" },
				}
			: {
					"tickets-file": { type: "string" },
					"spec-file": { type: "string" },
					"state-dir": { type: "string" },
				};
	let values;
	try {
		({ values } = parseArgs({ args: argv.slice(1), options, allowPositionals: false }));
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(2);
	}
	const stateDir = values["state-dir"] ? resolve(values["state-dir"]) : undefined;
	try {
		let output;
		if (rawMode === "spec") {
			if (!values["draft-file"]) throw new Error("--draft-file is required for spec mode");
			let issueNumber;
			if (values.issue) {
				if (!/^\d+$/.test(values.issue)) throw new Error("--issue must be a numeric issue number");
				issueNumber = Number(values.issue);
			}
			output = await runSpec({
				draftFile: resolve(values["draft-file"]),
				issueNumber,
				originFile: values["origin-file"] ? resolve(values["origin-file"]) : undefined,
				stateDir,
			});
		} else {
			if (!values["tickets-file"]) throw new Error("--tickets-file is required for tickets mode");
			if (!values["spec-file"]) throw new Error("--spec-file is required for tickets mode");
			output = await runTickets({
				ticketsFile: resolve(values["tickets-file"]),
				specFile: resolve(values["spec-file"]),
				stateDir,
			});
		}
		console.log(JSON.stringify(output, null, 2));
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(2);
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	main(process.argv.slice(2));
}
