import { tracing } from "cloudflare:workers";

export function traceOperation<T>(name: string, operation: () => Promise<T>): Promise<T> {
  return tracing.startActiveSpan(name, async (span) => {
    try {
      return await operation();
    } catch (error) {
      span.setStatus({ code: "error" });
      throw error;
    } finally {
      span.end();
    }
  });
}
