export function result<T extends Record<string, unknown>>(text: string, structuredContent: T) {
  return { content: [{ type: "text" as const, text }], structuredContent };
}

export function error(text: string, code: string) {
  return { ...result(text, { code }), isError: true as const };
}
