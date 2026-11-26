import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
const ctx = vm.createContext({ window: {} });
vm.runInContext(await readFile("web/models.js", "utf8"), ctx);
const models = ctx.window.AllAIModels;
const catalog = {
  id: "version-1",
  model: "version-1",
  defaultReasoningEffort: "low",
  supportedReasoningEfforts: [
    { reasoningEffort: "low" },
    { reasoningEffort: "high" },
    { reasoningEffort: "ultra" },
  ],
  serviceTiers: [{ id: "priority", name: "Fast" }],
  additionalSpeedTiers: ["fast", "ultrafast"],
};
test("Fast and Ultra are independent catalog capabilities", () => {
  assert.equal(models.efforts(catalog).at(-1).value, "ultra");
  assert.equal(
    models
      .tiers(catalog)
      .map((t) => t.id)
      .join(","),
    "default,priority,ultrafast",
  );
});
test("saved version settings retain compatible values", () => {
  const p = models.defaults(catalog, { effort: "ultra", serviceTier: "fast" });
  assert.equal(p.effort, "ultra");
  assert.equal(p.serviceTier, "priority");
});
test("switching versions falls back to supported defaults", () => {
  const p = models.defaults(
    {
      ...catalog,
      model: "version-2",
      supportedReasoningEfforts: ["medium"],
      defaultReasoningEffort: "medium",
      serviceTiers: [],
      additionalSpeedTiers: [],
    },
    { effort: "ultra", serviceTier: "priority" },
  );
  assert.equal(p.effort, "medium");
  assert.equal(p.serviceTier, "default");
});
