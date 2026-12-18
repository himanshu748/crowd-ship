import { z } from "zod";
import { stripControlChars } from "./prompts";

export const MAX_SUGGESTION_CHARS = 140;
export const MAX_AUTHOR_CHARS = 40;
export const MAX_VOTER_ID_CHARS = 128;

/**
 * Clean a viewer suggestion: strip control and invisible characters,
 * collapse whitespace, trim.
 */
export function cleanSuggestionText(raw: string): string {
  return stripControlChars(raw);
}

/**
 * Clean an optional author display name. Returns "" when there is nothing
 * usable left (the API stores null then).
 */
export function cleanAuthorName(raw: string | null | undefined): string {
  if (!raw) return "";
  return stripControlChars(raw).slice(0, MAX_AUTHOR_CHARS);
}

/** Clean a client-supplied voter id (random id from localStorage). */
export function cleanVoterId(raw: string): string {
  return raw.trim();
}

const SuggestionTextSchema = z
  .string()
  .transform(cleanSuggestionText)
  .pipe(z.string().min(1).max(MAX_SUGGESTION_CHARS));

const AuthorSchema = z
  .string()
  .nullish()
  .transform((value) => {
    const cleaned = cleanAuthorName(value ?? "");
    return cleaned.length > 0 ? cleaned : null;
  });

const VoterIdSchema = z
  .string()
  .transform(cleanVoterId)
  .pipe(z.string().min(1).max(MAX_VOTER_ID_CHARS));

/** Body of POST /api/rooms/[code]/features */
export const NewFeatureBodySchema = z.object({
  text: SuggestionTextSchema,
  author: AuthorSchema,
  voterId: VoterIdSchema,
});

export type NewFeatureBody = z.infer<typeof NewFeatureBodySchema>;

/** Body of POST /api/rooms/[code]/features/[id]/vote */
export const VoteBodySchema = z.object({
  voterId: VoterIdSchema,
});

/** Short display title for a suggestion that has not been through the gate. */
export function fallbackTitle(text: string): string {
  return text.length > 60 ? `${text.slice(0, 57)}…` : text;
}
