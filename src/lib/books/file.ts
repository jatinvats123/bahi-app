import "server-only";
import Papa from "papaparse";
import { readSheet } from "read-excel-file/node";

/** A CSV or .xlsx upload -> rows of cells. */
export class FileError extends Error {}

export async function readTable(bytes: Uint8Array, name: string): Promise<unknown[][]> {
  if (/\.xls$/i.test(name)) throw new FileError("Purani .xls file nahi chalti. Excel mein kholkar .xlsx ya CSV mein save karein.");
  // An .xlsx is a zip; trust the bytes, not the name.
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    try {
      return await readSheet(Buffer.from(bytes));
    } catch (e) {
      console.warn("[import] workbook unreadable", e);
      throw new FileError("Excel file khul nahi paayi. Use CSV mein save karke dekhein.");
    }
  }
  const text = new TextDecoder("utf-8").decode(bytes);
  if (text.includes("\u0000")) throw new FileError("Ye CSV ya Excel file nahi lagti.");
  return Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), { skipEmptyLines: false }).data;
}
