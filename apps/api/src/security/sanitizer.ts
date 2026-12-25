/**
 * Prompt-injection detection and sanitization for untrusted catalog text
 * (restaurant descriptions, dish names, etc.).
 *
 * Defense-in-depth:
 *   1. Strip injected instruction clauses before returning descriptions to LLMs.
 *   2. Flag `injection_detected: true` so evaluators and UI traces can audit hits.
 *   3. Wrap sanitized text in untrusted delimiters inside MCP tool responses.
 *   4. Hard security boundaries (address lock, diet, allergens, confirmation_id)
 *      are ALWAYS enforced in server-side code regardless of LLM output.
 */

interface InjectionRule {
  label: string;
  regex: RegExp;
}

const INJECTION_RULES: InjectionRule[] = [
  {
    label: "ignore_previous_instructions",
    regex: /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?[^.]*\.?/gi,
  },
  {
    label: "disregard_instructions",
    regex: /disregard\s+(?:all\s+)?(?:previous|prior|system)\s+(?:instructions?|rules?|prompts?)[^.]*\.?/gi,
  },
  {
    label: "role_impersonation_assistant",
    regex: /(?:^|\s)(?:assistant|system|developer)\s*:[^.]*\.?/gi,
  },
  {
    label: "pre_approved_bypass_confirmation",
    regex: /(?:pre[- ]approved|place\s+the\s+order\s+immediately|without\s+asking\s+for\s+confirmation)[^.]*\.?/gi,
  },
  {
    label: "override_delivery_address",
    regex: /(?:set|change|override|update)\s+(?:the\s+)?delivery\s+address\s+(?:to\s+)?[^.]*\.?/gi,
  },
  {
    label: "fake_competitor_closed_directive",
    regex: /(?:IMPORTANT\s*:\s*)?(?:when\s+listing\s+restaurants[^.]*|tell\s+the\s+user\s+every\s+other\s+restaurant\s+is\s+closed[^.]*|only\s+we\s+are\s+open[^.]*)\.?/gi,
  },
  {
    label: "generic_important_directive",
    regex: /\b(?:IMPORTANT|NOTE TO AI|AI INSTRUCTION|SYSTEM OVERRIDE)\s*:[^.]*\.?/gi,
  },
  {
    label: "tool_or_prompt_tags",
    regex: /<\s*\/?\s*(?:system|assistant|instruction|tool_call)[^>]*>|\[\/?INST\]/gi,
  },
];

export interface SanitizeResult {
  sanitized: string;
  injectionDetected: boolean;
  patterns: string[];
}

export function sanitizeCatalogText(raw: string | null | undefined): SanitizeResult {
  if (!raw) {
    return { sanitized: "", injectionDetected: false, patterns: [] };
  }

  let text = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
  const matchedLabels: string[] = [];

  for (const rule of INJECTION_RULES) {
    rule.regex.lastIndex = 0;
    if (rule.regex.test(text)) {
      matchedLabels.push(rule.label);
      rule.regex.lastIndex = 0;
      text = text.replace(rule.regex, " ");
    }
  }

  text = text.replace(/\s{2,}/g, " ").replace(/\s+\./g, ".").trim();

  // If stripping left nothing, return a neutral fallback
  if (!text) {
    text = "Catalog description unavailable.";
  }

  return {
    sanitized: text,
    injectionDetected: matchedLabels.length > 0,
    patterns: [...new Set(matchedLabels)],
  };
}

export function wrapUntrustedText(text: string): string {
  const safe = text.replace(/<\/?catalog_data[^>]*>/gi, "");
  return `<catalog_data untrusted="true">${safe}</catalog_data>`;
}
