declare module "hyphen/*" {
  /** Puts a soft hyphen at every place where the text may be divided. */
  const language: { hyphenateSync(text: string, options?: { minWordLength?: number }): string };
  export default language;
}
