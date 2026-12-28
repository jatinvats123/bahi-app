/**
 * Default model chains (comma-separated, tried in order). Verified 25 Sep 2026 against
 * the live model lists of both providers with tool-calling probes. Each model has its own
 * free-tier quota (Gemini: 20 requests/day/model; Groq: about 8k tokens/minute/model),
 * so a second model is a real fallback, not just a retry. gpt-oss-20b sometimes gets a tool name wrong,
 * so it comes last.
 */
export const DEFAULT_GEMINI_MODELS = "gemini-3.6-flash,gemini-3-flash-preview,gemini-3.5-flash-lite";
export const DEFAULT_GROQ_MODELS = "openai/gpt-oss-120b,qwen/qwen3.8-27b,openai/gpt-oss-20b";
/** Groq models for a bill photo and a voice note, tried on real ones on 27 Dec 2026. The other Groq models read text only. */
export const GROQ_VISION_MODEL = "qwen/qwen3.8-27b";
export const GROQ_SPEECH_MODEL = "whisper-large-v3";
