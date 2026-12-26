import "server-only";
import { cookies } from "next/headers";
import { VISITOR_RE } from "./guest";

export const VISITOR_COOKIE = "bahi_guest";

/** This browser's demo id, or null before its first run. */
export async function readVisitor(): Promise<string | null> {
  const v = (await cookies()).get(VISITOR_COOKIE)?.value;
  return v && VISITOR_RE.test(v) ? v : null;
}
