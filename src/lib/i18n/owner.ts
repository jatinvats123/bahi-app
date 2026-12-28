import "server-only";
import en from "@/locales/en.json";
import saidEn from "@/locales/said.en.json";
import { translator } from "./core";

/** Bahi's own sentences in a chat with the owner. There is no language button there, so they are English, like the app's default. */
export const forOwner = (text: string): string => toEnglish(text);
const toEnglish = translator(en, saidEn);
