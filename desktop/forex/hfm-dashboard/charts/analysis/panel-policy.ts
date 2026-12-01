/**
 * Charts analytical panels: a policy refusal clears prior results.
 * A successful response may display the new assessment with its policy envelope.
 */

export interface AnalyticalPanelView {
  showAssessment: boolean;
  message: string | null;
  decision: string | null;
  enforcementActive: boolean | null;
}

export function analyticalPanelFromResponse(
  body: Record<string, unknown> | null | undefined,
): AnalyticalPanelView {
  if (!body) {
    return { showAssessment: false, message: "Analysis unavailable", decision: null, enforcementActive: null };
  }
  const policy = body.e4Policy && typeof body.e4Policy === "object"
    ? (body.e4Policy as { decision?: string; userExplanation?: string; enforcementActive?: boolean })
    : null;
  const refused = body.ok === false;
  if (refused) {
    const explanation = policy?.userExplanation
      || (body.error && typeof body.error === "object"
        ? String((body.error as { message?: string }).message || "")
        : "");
    return {
      showAssessment: false,
      message: explanation || "Analysis refused",
      decision: policy?.decision ?? null,
      enforcementActive: typeof policy?.enforcementActive === "boolean" ? policy.enforcementActive : null,
    };
  }
  return {
    showAssessment: true,
    message: policy?.userExplanation ?? null,
    decision: policy?.decision ?? null,
    enforcementActive: typeof policy?.enforcementActive === "boolean" ? policy.enforcementActive : null,
  };
}
