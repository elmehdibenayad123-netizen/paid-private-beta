/**
 * New-password policy (Create account, Reset password), the same rules the
 * service enforces (`service/lib/auth.mjs`): at least 12 characters, one
 * uppercase letter and one special character; at most 128. Characters are
 * Unicode code points (an emoji is one character); the 128 maximum is the
 * field's input bound. "Uppercase" is any Unicode uppercase letter; "special"
 * is any Unicode punctuation or symbol — whitespace, letters and digits of any
 * script are not special. Nothing is trimmed or normalised.
 *
 * Signing in keeps the shape existing passwords were created under (12–128
 * characters) and does not re-check composition.
 */
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;
export const PASSWORD_HINT = 'At least 12 characters, one uppercase letter and one special character (such as !, @ or #).';
const UPPERCASE = /\p{Lu}/u;
const SPECIAL = /[\p{P}\p{S}]/u;
const SPECIAL_RULE = 'one special character (such as !, @ or #)';
const listed = (items: string[]) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

/** Unmet requirements, in the order they are shown; empty when the password complies. */
export function passwordProblems(value: string): string[] {
  const problems: string[] = [];
  if ([...value].length < PASSWORD_MIN) problems.push(`at least ${PASSWORD_MIN} characters`);
  if (value.length > PASSWORD_MAX) problems.push(`at most ${PASSWORD_MAX} characters`);
  if (!UPPERCASE.test(value)) problems.push('one uppercase letter');
  if (!SPECIAL.test(value)) problems.push(SPECIAL_RULE);
  return problems;
}
/** Field error naming the unmet requirements, or undefined when the password complies. */
export function passwordError(value: string): string | undefined {
  const problems = passwordProblems(value);
  return problems.length ? `Password needs ${listed(problems)}.` : undefined;
}
