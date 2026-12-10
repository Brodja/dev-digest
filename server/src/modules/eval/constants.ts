/** Eval case limits and error codes (spec C-17, AC-16, AC-18, AC-20, AC-22). */

export const MAX_CASES_PER_AGENT = 50;
export const MAX_RANGES = 10;
export const MAX_NAME_LENGTH = 80;
/** Limit on the UTF-8 size of the stored patch (not the header lines). */
export const MAX_PATCH_BYTES = 65_536;

export const EVAL_ERROR = {
  findingOpen: { code: 'eval_case_finding_open', status: 409 },
  noDiff: { code: 'eval_case_no_diff', status: 409 },
  diffTooLarge: { code: 'eval_case_diff_too_large', status: 409 },
  invalid: { code: 'eval_case_invalid', status: 400 },
  exists: { code: 'eval_case_exists', status: 409 },
  nameTaken: { code: 'eval_case_name_taken', status: 409 },
  limit: { code: 'eval_case_limit', status: 409 },
} as const;
