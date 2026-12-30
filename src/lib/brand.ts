/**
 * The only place the product name and tagline live. Import from here; never hardcode the name elsewhere.
 * Interface texts still say "Bahi", the first name; the translator shows APP_NAME instead (i18n/core.ts).
 */
export const brand = {
  APP_NAME: "Sayso",
  TAGLINE: "Nothing moves without your say-so.",
  DESCRIPTION: "Sayso follows up on late bills for small businesses, politely, and never moves money without the owner's yes.",
  NAME_STORY: "To act on someone's say-so is to act with their permission.",
} as const;

export const { APP_NAME, TAGLINE } = brand;
