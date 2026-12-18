export type ConfidenceLevel = 'low' | 'medium' | 'high';

export interface FollowUpQuestion {
  question: string;
  answer: string;
}

export interface StudyPack {
  title: string;
  summary: string;
  keyPoints: string[];
  formulaOrCode: string[];
  followUpQuestions: FollowUpQuestion[];
  actionItems: string[];
  confidence: ConfidenceLevel;
}

export const CONFIDENCE_LEVELS: readonly ConfidenceLevel[] = ['low', 'medium', 'high'];

/**
 * OpenAPI 3.0 subset schema for Gemini API `generationConfig.responseSchema`.
 */
export const GEMINI_STUDY_PACK_SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: {
      type: 'STRING',
      description: 'Short descriptive title (3-10 words).',
    },
    summary: {
      type: 'STRING',
      description: 'Concise 1-3 sentence summary of the content.',
    },
    keyPoints: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description: 'Main bullet-point takeaways (1 to 6 items).',
    },
    formulaOrCode: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description: 'Extracted formulas, equations, or code snippets. Empty array if none apply.',
    },
    followUpQuestions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          question: { type: 'STRING' },
          answer: { type: 'STRING' },
        },
        required: ['question', 'answer'],
      },
      description: 'Revision Q&A pairs based strictly on the provided content (1 to 4 items).',
    },
    actionItems: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description: 'Concrete next steps or study actions. Empty array if none.',
    },
    confidence: {
      type: 'STRING',
      enum: ['low', 'medium', 'high'],
      description: 'Use low for minimal/ambiguous input, medium for partial context, high for clear complete input.',
    },
  },
  required: [
    'title',
    'summary',
    'keyPoints',
    'formulaOrCode',
    'followUpQuestions',
    'actionItems',
    'confidence',
  ],
} as const;

export const JSON_SCHEMA_TEXT = JSON.stringify(
  {
    type: 'object',
    additionalProperties: false,
    required: [
      'title',
      'summary',
      'keyPoints',
      'formulaOrCode',
      'followUpQuestions',
      'actionItems',
      'confidence',
    ],
    properties: {
      title: { type: 'string', minLength: 1 },
      summary: { type: 'string', minLength: 1 },
      keyPoints: { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 } },
      formulaOrCode: { type: 'array', items: { type: 'string' } },
      followUpQuestions: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['question', 'answer'],
          properties: {
            question: { type: 'string', minLength: 1 },
            answer: { type: 'string', minLength: 1 },
          },
        },
      },
      actionItems: { type: 'array', items: { type: 'string' } },
      confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
    },
  },
  null,
  2
);

export type ValidationResult =
  | { ok: true; data: StudyPack }
  | { ok: false; errors: string[] };

const ALLOWED_TOP_KEYS = new Set([
  'title',
  'summary',
  'keyPoints',
  'formulaOrCode',
  'followUpQuestions',
  'actionItems',
  'confidence',
]);

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function validateStringArray(
  value: unknown,
  field: string,
  minItems: number,
  errors: string[]
): value is string[] {
  if (!Array.isArray(value)) {
    errors.push(`"${field}" must be an array of strings.`);
    return false;
  }
  if (value.length < minItems) {
    errors.push(`"${field}" must contain at least ${minItems} item(s).`);
  }
  value.forEach((item, idx) => {
    if (!isNonEmptyString(item)) {
      errors.push(`"${field}[${idx}]" must be a non-empty string.`);
    }
  });
  return true;
}

/**
 * Strictly parses raw model output as pure JSON (rejects markdown code fences or trailing prose)
 * and validates every field against the StudyPack schema.
 */
export function parseAndValidateStudyPack(rawText: string): ValidationResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: false, errors: ['Response is empty. Return a single JSON object matching the schema.'] };
  }

  if (trimmed.startsWith('```') || trimmed.endsWith('```')) {
    return {
      ok: false,
      errors: ['Response must be raw JSON only without markdown code fences (```).'],
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    return {
      ok: false,
      errors: [`Invalid JSON syntax: ${(err as Error).message}`],
    };
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, errors: ['Root value must be a JSON object.'] };
  }

  const obj = parsed as Record<string, unknown>;
  const errors: string[] = [];

  for (const key of Object.keys(obj)) {
    if (!ALLOWED_TOP_KEYS.has(key)) {
      errors.push(`Unexpected property "${key}". Only schema fields are allowed.`);
    }
  }

  if (!isNonEmptyString(obj.title)) {
    errors.push('"title" must be a non-empty string.');
  }
  if (!isNonEmptyString(obj.summary)) {
    errors.push('"summary" must be a non-empty string.');
  }

  validateStringArray(obj.keyPoints, 'keyPoints', 1, errors);
  validateStringArray(obj.formulaOrCode, 'formulaOrCode', 0, errors);
  validateStringArray(obj.actionItems, 'actionItems', 0, errors);

  if (!Array.isArray(obj.followUpQuestions)) {
    errors.push('"followUpQuestions" must be an array of { question, answer } objects.');
  } else {
    if (obj.followUpQuestions.length < 1) {
      errors.push('"followUpQuestions" must contain at least 1 { question, answer } item.');
    }
    obj.followUpQuestions.forEach((entry, idx) => {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
        errors.push(`"followUpQuestions[${idx}]" must be an object with "question" and "answer".`);
        return;
      }
      const q = entry as Record<string, unknown>;
      for (const k of Object.keys(q)) {
        if (k !== 'question' && k !== 'answer') {
          errors.push(`"followUpQuestions[${idx}]" has unexpected property "${k}".`);
        }
      }
      if (!isNonEmptyString(q.question)) {
        errors.push(`"followUpQuestions[${idx}].question" must be a non-empty string.`);
      }
      if (!isNonEmptyString(q.answer)) {
        errors.push(`"followUpQuestions[${idx}].answer" must be a non-empty string.`);
      }
    });
  }

  if (
    typeof obj.confidence !== 'string' ||
    !CONFIDENCE_LEVELS.includes(obj.confidence as ConfidenceLevel)
  ) {
    errors.push('"confidence" must be one of: "low", "medium", "high".');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, data: obj as unknown as StudyPack };
}
