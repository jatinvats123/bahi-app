import { APP_NAME } from "@/lib/brand";

export function Wordmark({ size = "lg" }: { size?: "lg" | "sm" }) {
  return <span className={`font-serif leading-none font-extrabold tracking-[-0.05em] text-cloth-ink ${size === "lg" ? "text-[36px]" : "text-[25px]"}`}>{APP_NAME}</span>;
}
