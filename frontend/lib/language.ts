export type Lang = "hi" | "en";

/** Picks the Hindi or English text. The screen follows the language the person speaks. */
export type Say = (hi: string, en: string) => string;

export const sayIn =
  (lang: Lang): Say =>
  (hi, en) =>
    lang === "en" ? en : hi;
