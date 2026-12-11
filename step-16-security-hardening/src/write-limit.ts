import { error } from "./sales-tools";
import type { UserState } from "./user-state";

export function writeGuard(state: DurableObjectStub<UserState>) {
  return async () => {
    try {
      const { retryAfterMs } = await state.takeWrite();
      if (retryAfterMs > 0) {
        const retry_after_seconds = Math.ceil(retryAfterMs / 1000);
        const response = error(`Write limit reached (20 calls per minute). Retry in ${retry_after_seconds} second(s).`, "rate_limited");
        return {
          ...response,
          structuredContent: { ...response.structuredContent, retry_after_seconds },
        };
      }
    } catch {
      return error("Could not check the write limit. Try again shortly.", "user_state_unavailable");
    }
  };
}

export type WriteGuard = ReturnType<typeof writeGuard>;
