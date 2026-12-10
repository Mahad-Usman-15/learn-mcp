import { mkdir, readFile, writeFile } from "node:fs/promises";

const skill = await readFile("skills/monthly-sales-review/SKILL.md", "utf8");
await mkdir("dist", { recursive: true });
await writeFile("dist/shared-skill.ts", `export const monthlySalesReview = ${JSON.stringify(skill)};\n`);
