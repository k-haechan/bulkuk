/**
 * Extracts a clean 1-2 character avatar label from a staff name.
 * Strips parenthetical suffixes (e.g. "사장님(테스트)" -> "사장님") before
 * taking the trailing 2 characters so Korean 3-char names display given names.
 */
export function formatAvatarInitials(name: string): string {
  const withoutParens = name.replace(/\s*\([^)]*\)\s*/g, " ").trim();
  const compact = withoutParens.replace(/\s+/g, "");
  if (compact.length > 0) {
    return compact.slice(-2);
  }
  const fallback = name.replace(/\s+/g, "");
  return fallback.slice(-2) || "?";
}
