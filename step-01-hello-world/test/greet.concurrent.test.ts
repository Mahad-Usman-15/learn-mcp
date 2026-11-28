import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

function parseMcpEventStream(text: string): unknown {
  const dataLine = text.split("\n").find((line) => line.startsWith("data: "));
  if (!dataLine) {
    throw new Error(`MCP response did not contain an event data line: ${text}`);
  }

  return JSON.parse(dataLine.slice("data: ".length)) as unknown;
}

describe("greet request isolation", () => {
  it("keeps each name isolated across 20 concurrent tools/call requests", async () => {
    const names = Array.from({ length: 20 }, (_, index) => `Guest ${index + 1}`);

    const responses = await Promise.all(
      names.map(async (name, index) => {
        const response = await exports.default.fetch(
          new Request("http://example.com/mcp", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              accept: "application/json, text/event-stream",
            },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: index + 1,
              method: "tools/call",
              params: {
                name: "greet",
                arguments: { name },
              },
            }),
          }),
        );

        expect(response.status).toBe(200);
        return parseMcpEventStream(await response.text());
      }),
    );

    const greetings = responses.map((response) => {
      if (
        typeof response !== "object" ||
        response === null ||
        !("result" in response) ||
        typeof response.result !== "object" ||
        response.result === null ||
        !("structuredContent" in response.result) ||
        typeof response.result.structuredContent !== "object" ||
        response.result.structuredContent === null ||
        !("greeting" in response.result.structuredContent)
      ) {
        throw new Error(`Unexpected MCP tool result: ${JSON.stringify(response)}`);
      }

      return response.result.structuredContent.greeting;
    });

    expect(greetings).toEqual(names.map((name) => `Hello, ${name}!`));
  });
});
