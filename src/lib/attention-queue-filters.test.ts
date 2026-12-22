import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  attentionKind,
  buildTodayFilterHref,
  filterAttentionItems,
  parseTodayFilters,
} from "./attention-queue-filters";
import type { AttentionItem } from "@/types/attention-item";

function item(partial: Partial<AttentionItem> & { id: string }): AttentionItem {
  return {
    sourceObjectId: partial.id,
    sourceObjectName: partial.sourceObjectName ?? partial.id,
    objectType: "Company",
    severity: "needs_attention",
    status: "open",
    recommendation: "Needs a decision.",
    suggestedAiAction: "Read and decide next step",
    href: "/x",
    ruleId: "stalled_opportunity",
    ...partial,
  };
}

describe("filterAttentionItems", () => {
  const rows = [
    item({
      id: "promise",
      ruleId: "due_today",
      ownerLabel: "Mats Borgersen",
      dueDate: "2026-12-22",
      companyName: "Rise PFI",
      sourceObjectName: "Send the PFI note",
    }),
    item({
      id: "mail",
      ruleId: "recent_inbound_mail",
      ownerLabel: "Mats Borgersen",
      dueDate: "2026-12-22",
      companyName: "GUARD AUTOMATION AS",
      recommendation: "New mail from Ellen",
    }),
    item({
      id: "quiet",
      ruleId: "no_recent_contact",
      ownerLabel: "Walter Aker",
      objectType: "Contact",
      sourceObjectName: "Brede Bergskaug",
      companyName: "ANTEC BIOGAS AS",
    }),
    item({
      id: "overdue",
      ruleId: "overdue_followup",
      ownerLabel: "Mats Borgersen",
      dueDate: "2026-12-20",
      companyName: "FjordFilter",
    }),
  ];

  it("classifies promise, mail, quiet, and other", () => {
    assert.equal(attentionKind(rows[0]!), "promise");
    assert.equal(attentionKind(rows[1]!), "mail");
    assert.equal(attentionKind(rows[2]!), "quiet");
    assert.equal(attentionKind(rows[3]!), "promise");
  });

  it("ANDs owner, kind, due, and search", () => {
    const matched = filterAttentionItems(rows, {
      owner: "Mine",
      kinds: ["promise"],
      due: "overdue",
      search: "fjord",
      currentUserName: "Mats Borgersen",
      today: "2026-12-22",
    });
    assert.deepEqual(
      matched.map((row) => row.id),
      ["overdue"],
    );
  });

  it("ORs kinds inside the kind filter", () => {
    const matched = filterAttentionItems(rows, {
      kinds: ["mail", "quiet"],
      today: "2026-12-22",
    });
    assert.deepEqual(
      matched.map((row) => row.id),
      ["mail", "quiet"],
    );
  });
});

describe("Today filter URLs", () => {
  it("defaults to Mine and round-trips kind, due, and search", () => {
    assert.equal(parseTodayFilters({}).owner, "Mine");
    const href = buildTodayFilterHref({
      owner: "Mine",
      kinds: ["mail"],
      due: "today",
      search: "guard",
    });
    assert.equal(href, "/?kind=mail&due=today&q=guard");
    assert.deepEqual(
      parseTodayFilters({ kind: "mail", due: "today", q: "guard" }),
      { owner: "Mine", kinds: ["mail"], due: "today", search: "guard" },
    );
  });
});
