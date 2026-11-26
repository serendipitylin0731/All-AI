import * as vscode from "vscode";
export function modelId(model: any): string {
  return model.model || model.id;
}
export function serviceTiers(model: any): Array<{ id: string; name: string }> {
  const tiers = [{ id: "default", name: "普通" }];
  for (const raw of model?.serviceTiers || []) {
    const tier = typeof raw === "string" ? { id: raw, name: raw } : raw;
    if (!tiers.some((t) => t.id === tier.id)) tiers.push(tier);
  }
  for (const raw of model?.additionalSpeedTiers || []) {
    const id = raw === "fast" ? "priority" : raw;
    if (!tiers.some((t) => t.id === id))
      tiers.push({
        id,
        name: raw === "fast" ? "Fast" : raw === "ultrafast" ? "Ultrafast" : raw,
      });
  }
  return tiers;
}
export async function pickNativeOptions(catalog: any[], current?: string) {
  const choice = await vscode.window.showQuickPick(
    catalog.map((m) => ({
      label: m.displayName || modelId(m),
      description: modelId(m),
      picked: modelId(m) === current,
      value: m,
    })),
    { title: "选择模型版本" },
  );
  if (!choice) return;
  const model = choice.value;
  const efforts = (model.supportedReasoningEfforts || []).map((e: any) =>
    typeof e === "string"
      ? { value: e, description: "" }
      : {
          value: e.reasoningEffort || e.effort,
          description: e.description || "",
        },
  );
  let effort: string | undefined;
  if (efforts.length) {
    const selected = await vscode.window.showQuickPick<{
      label: string;
      description?: string;
      value: string;
    }>(
      efforts.map((e: any) => ({
        label: e.value === "ultra" ? "Ultra" : e.value,
        description: e.description,
        value: e.value,
      })),
      { title: "推理强度（Ultra 与速度独立）" },
    );
    if (!selected) return;
    effort = selected.value;
  }
  const tier = await vscode.window.showQuickPick(
    serviceTiers(model).map((t) => ({
      label: t.name,
      description: t.id,
      value: t.id,
    })),
    { title: "速度档位" },
  );
  if (!tier) return;
  return {
    model: modelId(model),
    ...(effort ? { effort } : {}),
    serviceTier: tier.value,
  };
}
