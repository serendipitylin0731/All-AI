"use strict";
// Capability interpretation follows native Codex catalog fields. Names are never
// guessed from release numbers and unsupported speed tiers are not invented.
window.AllAIModels = {
  id: (model) => model.model || model.id,
  efforts(model) {
    return (model?.supportedReasoningEfforts || []).map((e) =>
      typeof e === "string"
        ? { value: e, label: e }
        : {
            value: e.reasoningEffort || e.effort,
            label: e.reasoningEffort || e.effort,
            description: e.description || "",
          },
    );
  },
  tiers(model) {
    const tiers = [{ id: "default", name: "普通" }];
    for (const raw of model?.serviceTiers || []) {
      const tier = typeof raw === "string" ? { id: raw, name: raw } : raw;
      if (!tiers.some((t) => t.id === tier.id)) tiers.push(tier);
    }
    for (const id of model?.additionalSpeedTiers || []) {
      const normalized = id === "fast" ? "priority" : id;
      if (!tiers.some((t) => t.id === normalized))
        tiers.push({
          id: normalized,
          name: id === "fast" ? "Fast" : id === "ultrafast" ? "Ultrafast" : id,
        });
    }
    return tiers;
  },
  effortLabel(value) {
    return (
      {
        none: "None",
        minimal: "Minimal",
        low: "Low",
        medium: "Medium",
        high: "High",
        xhigh: "Extra high",
        max: "Max",
        ultra: "Ultra",
        persistent: "Persistent",
      }[value] || value
    );
  },
  defaults(model, saved = {}) {
    const efforts = this.efforts(model),
      tiers = this.tiers(model);
    const tier =
      saved.serviceTier === "fast" && !tiers.some((t) => t.id === "fast")
        ? "priority"
        : saved.serviceTier;
    return {
      model: this.id(model),
      effort: efforts.some((e) => e.value === saved.effort)
        ? saved.effort
        : model.defaultReasoningEffort || "",
      serviceTier: tiers.some((t) => t.id === tier)
        ? tier
        : model.defaultServiceTier || "default",
    };
  },
};
