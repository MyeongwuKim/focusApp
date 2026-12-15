import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { isDateKey } from "./thought-extraction.js";

export const candidateSchema = z.object({
  title: z.string().min(1).max(160), start: z.number().int().nonnegative(), end: z.number().int().positive(),
  suggestBreakdown: z.boolean().optional(),
  dateKey: z.string().refine(isDateKey),
});

const laterSchema = candidateSchema.extend({ suggestion: z.string().min(2).max(80).optional() });
export type LaterItem = z.infer<typeof laterSchema>;

/** 구버전 배열만 희망 표현을 추정한다. 빈 배열도 사용자가 나중에 남기지 않았다는 결정이다. */
export function readLater(result: Prisma.JsonValue): LaterItem[] | null {
  if (!result || typeof result !== "object" || Array.isArray(result)) return null;
  const parsed = z.array(laterSchema).max(40).safeParse(result.later);
  return parsed.success ? parsed.data : [];
}
