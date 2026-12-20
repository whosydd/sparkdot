import assert from "node:assert/strict";
import test from "node:test";
import {
	buildSpecQuestions,
	buildTicketBatchQuestions,
	buildTicketQuestions,
	decideSpec,
	decideTicket,
	decideTicketBatch,
	probabilityOf,
	validateTicketGraph,
} from "./jev-gate.mjs";

const clearSpec = {
	has_unresolved_product_decision: 0.1,
	acceptance_is_verifiable: 0.9,
	scope_is_bounded: 0.9,
	covers_origin_request: 0.9,
	adds_unrequested_scope: 0.1,
};

const clearTicket = {
	self_contained: 0.9,
	verifiable: 0.9,
	needs_product_decision: 0.1,
	one_pr_sized: 0.9,
	delivers_end_to_end_behavior: 0.9,
	blocking_edges_correct: 0.9,
};

const clearBatch = {
	tickets_cover_spec: 0.9,
	tickets_add_unrequested_work: 0.1,
};

test("spec gate approves a clear draft", () => {
	assert.equal(decideSpec(clearSpec).decision, "approve");
});

test("spec gate routes an open product decision to human", () => {
	assert.equal(
		decideSpec({ ...clearSpec, has_unresolved_product_decision: 0.8 }).decision,
		"needs_human",
	);
});

test("spec gate reconciles intent drift in both directions", () => {
	assert.equal(
		decideSpec({ ...clearSpec, adds_unrequested_scope: 0.8 }).decision,
		"reconcile_intent",
	);
	assert.equal(
		decideSpec({ ...clearSpec, covers_origin_request: 0.2 }).decision,
		"reconcile_intent",
	);
});

test("spec gate asks for revision when acceptance or scope is weak", () => {
	assert.equal(
		decideSpec({ ...clearSpec, acceptance_is_verifiable: 0.2 }).decision,
		"revise_spec",
	);
	assert.equal(decideSpec({ ...clearSpec, scope_is_bounded: 0.2 }).decision, "revise_spec");
});

test("spec gate leaves the uncertain band to the maintainer", () => {
	assert.equal(
		decideSpec({ ...clearSpec, has_unresolved_product_decision: 0.5 }).decision,
		"confirm_with_maintainer",
	);
});

test("spec gate ignores origin probabilities when no origin was supplied", () => {
	const noOrigin = {
		has_unresolved_product_decision: 0.1,
		acceptance_is_verifiable: 0.9,
		scope_is_bounded: 0.9,
	};
	assert.equal(decideSpec(noOrigin).decision, "approve");
	assert.equal(Object.keys(buildSpecQuestions({ hasOrigin: false })).length, 3);
	assert.equal(Object.keys(buildSpecQuestions({ hasOrigin: true })).length, 5);
});

test("ticket gate returns ready only in clear ranges", () => {
	assert.equal(decideTicket(clearTicket).decision, "ready");
	assert.equal(
		decideTicket({ ...clearTicket, needs_product_decision: 0.8 }).decision,
		"needs_human",
	);
	assert.equal(
		decideTicket({ ...clearTicket, self_contained: 0.3 }).decision,
		"revise_or_split",
	);
	assert.equal(
		decideTicket({ ...clearTicket, verifiable: 0.3 }).decision,
		"revise_or_split",
	);
	assert.equal(
		decideTicket({ ...clearTicket, one_pr_sized: 0.3 }).decision,
		"revise_or_split",
	);
	assert.equal(
		decideTicket({ ...clearTicket, delivers_end_to_end_behavior: 0.3 }).decision,
		"revise_or_split",
	);
	assert.equal(
		decideTicket({ ...clearTicket, blocking_edges_correct: 0.3 }).decision,
		"revise_or_split",
	);
	assert.equal(
		decideTicket({ ...clearTicket, self_contained: 0.55 }).decision,
		"uncertain",
	);
});

test("ticket batch gate checks spec coverage and unrequested work", () => {
	assert.equal(decideTicketBatch(clearBatch).decision, "approve");
	assert.equal(
		decideTicketBatch({ ...clearBatch, tickets_add_unrequested_work: 0.8 }).decision,
		"revise_scope",
	);
	assert.equal(
		decideTicketBatch({ ...clearBatch, tickets_cover_spec: 0.2 }).decision,
		"revise_coverage",
	);
	assert.equal(
		decideTicketBatch({ ...clearBatch, tickets_cover_spec: 0.55 }).decision,
		"confirm_with_maintainer",
	);
});

test("ticket questions include per-ticket and batch checks", () => {
	const perTicket = buildTicketQuestions(["t1", "t2"]);
	const batch = buildTicketBatchQuestions();
	assert.equal(Object.keys(perTicket).length, 12);
	assert.equal(Object.keys(batch).length, 2);
	for (const question of [...Object.values(perTicket), ...Object.values(batch)]) {
		assert.equal(question.type, "noul");
		assert.equal(typeof question.instructions, "string");
		assert.deepEqual(Object.keys(question.criteria).sort(), ["false", "true"]);
	}
});

test("ticket graph validation accepts valid edges and rejects missing or cyclic edges", () => {
	assert.equal(
		validateTicketGraph([
			{ key: "01", blockedBy: [] },
			{ key: "02", blockedBy: ["01"] },
		]),
		true,
	);
	assert.throws(
		() => validateTicketGraph([{ key: "01", blockedBy: ["missing"] }]),
		/unknown ticket missing/,
	);
	assert.throws(
		() =>
			validateTicketGraph([
				{ key: "01", blockedBy: ["02"] },
				{ key: "02", blockedBy: ["01"] },
			]),
		/dependency cycle/,
	);
});

test("probabilityOf reads noul and compatibility shapes", () => {
	assert.equal(probabilityOf({ type: "noul", noul: 0.7 }), 0.7);
	assert.equal(probabilityOf({ probability: 0.4 }), 0.4);
	assert.equal(probabilityOf({ noul: 1.2 }), 1);
	assert.equal(probabilityOf({ type: "choice" }), undefined);
});
