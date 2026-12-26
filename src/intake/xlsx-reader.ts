import { unzipSync } from "fflate";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_DECOMPRESSED_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_COMPRESSION_RATIO = 100;

export interface ParsedSheetData {
  name: string;
  rows: Array<{ rowNumber: number; cells: string[] }>;
  warnings: string[];
}

export interface ParsedWorkbook {
  sheets: ParsedSheetData[];
  warnings: string[];
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, "&");
}

function colLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function parseCellRef(ref: string): { col: number; row: number } | null {
  const m = /^([A-Z]+)(\d+)$/i.exec(ref.trim());
  if (!m) return null;
  return { col: colLettersToIndex(m[1].toUpperCase()), row: Number(m[2]) };
}

function excelSerialToIsoDate(serial: number, is1904: boolean): string | null {
  if (!Number.isFinite(serial) || serial < 0 || serial > 100_000) return null;
  const wholeDays = Math.floor(serial);
  if (is1904) {
    const ms = Date.UTC(1904, 0, 1) + wholeDays * 86_400_000;
    return new Date(ms).toISOString().slice(0, 10);
  }
  // Serial 60 represents fictitious 1900-02-29 in Excel's 1900 calendar
  if (wholeDays === 60) return null;
  const adjusted = wholeDays > 60 ? wholeDays - 1 : wholeDays;
  const ms = Date.UTC(1899, 11, 31) + adjusted * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

function parseSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m: RegExpExecArray | null;
  while ((m = siRe.exec(xml)) !== null) {
    const body = m[1];
    const parts: string[] = [];
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let tm: RegExpExecArray | null;
    while ((tm = tRe.exec(body)) !== null) {
      parts.push(decodeXmlEntities(tm[1]));
    }
    strings.push(parts.join(""));
  }
  return strings;
}

function parseDateStyleIndices(stylesXml: string): Set<number> {
  const customDateNumFmtIds = new Set<number>([
    14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47,
  ]);
  const numFmtRe = /<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = numFmtRe.exec(stylesXml)) !== null) {
    const id = Number(m[1]);
    const fmt = decodeXmlEntities(m[2]).replace(/"[^"]*"/g, "").toLowerCase();
    if (/[ymd]/.test(fmt) && !/#|0\.00/.test(fmt)) {
      customDateNumFmtIds.add(id);
    }
  }

  const dateStyleIndices = new Set<number>();
  const cellXfsMatch = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml);
  if (!cellXfsMatch) return dateStyleIndices;

  const xfRe = /<xf\b([^>]*)\/?>/g;
  let idx = 0;
  let xm: RegExpExecArray | null;
  while ((xm = xfRe.exec(cellXfsMatch[1])) !== null) {
    const numFmtMatch = /numFmtId="(\d+)"/.exec(xm[1]);
    if (numFmtMatch && customDateNumFmtIds.has(Number(numFmtMatch[1]))) {
      dateStyleIndices.add(idx);
    }
    idx++;
  }
  return dateStyleIndices;
}

function parseWorkbookSheets(
  workbookXml: string,
  relsXml: string
): { sheets: Array<{ name: string; target: string }>; is1904: boolean } {
  const is1904 = /date1904="1"|date1904="true"/i.test(workbookXml);
  const relMap = new Map<string, string>();
  const relRe = /<Relationship\b([^>]+)\/?>/g;
  let rm: RegExpExecArray | null;
  while ((rm = relRe.exec(relsXml)) !== null) {
    const attrs = rm[1];
    const idM = /\bId="([^"]+)"/.exec(attrs);
    const targetM = /\bTarget="([^"]+)"/.exec(attrs);
    if (!idM || !targetM) continue;
    let target = targetM[1].replace(/^\/+/, "");
    if (!target.startsWith("xl/")) target = `xl/${target}`;
    relMap.set(idM[1], target);
  }

  const sheets: Array<{ name: string; target: string }> = [];
  const sheetRe = /<sheet\b([^>]*)\/?>/g;
  let sm: RegExpExecArray | null;
  while ((sm = sheetRe.exec(workbookXml)) !== null) {
    const attrs = sm[1];
    const nameMatch = /\bname="([^"]+)"/.exec(attrs);
    const idMatch = /\br:id="([^"]+)"/.exec(attrs);
    if (nameMatch && idMatch) {
      const target = relMap.get(idMatch[1]);
      if (target) {
        sheets.push({ name: decodeXmlEntities(nameMatch[1]), target });
      }
    }
  }
  return { sheets, is1904 };
}

function parseWorksheetXml(
  xml: string,
  sharedStrings: string[],
  dateStyleIndices: Set<number>,
  is1904: boolean
): { rows: Array<{ rowNumber: number; cells: string[] }>; warnings: string[] } {
  const warnings: string[] = [];
  const rowMap = new Map<number, Map<number, string>>();
  let uncomputedFormulaCount = 0;

  const rowRe = /<row\b([^>]*)>([\s\S]*?)<\/row>/g;
  let rm: RegExpExecArray | null;
  while ((rm = rowRe.exec(xml)) !== null) {
    const rowAttrs = rm[1];
    if (/\bhidden="1"|\bhidden="true"/i.test(rowAttrs)) {
      continue; // Skip hidden/filtered rows
    }
    const rNumMatch = /\br="(\d+)"/.exec(rowAttrs);
    const rowNumber = rNumMatch ? Number(rNumMatch[1]) : rowMap.size + 1;
    const cells = new Map<number, string>();
    let fallbackCol = 0;

    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm: RegExpExecArray | null;
    while ((cm = cellRe.exec(rm[2])) !== null) {
      const cAttrs = cm[1];
      const cBody = cm[2] ?? "";
      const refMatch = /\br="([A-Z]+\d+)"/i.exec(cAttrs);
      const parsedRef = refMatch ? parseCellRef(refMatch[1]) : null;
      const col = parsedRef ? parsedRef.col : fallbackCol;
      fallbackCol = col + 1;

      const typeMatch = /\bt="([^"]+)"/.exec(cAttrs);
      const cellType = typeMatch ? typeMatch[1] : "n";
      const styleMatch = /\bs="(\d+)"/.exec(cAttrs);
      const styleIdx = styleMatch ? Number(styleMatch[1]) : -1;

      const hasFormula = /<f\b/.test(cBody);
      const valMatch = /<v>([\s\S]*?)<\/v>/.exec(cBody);

      let value = "";
      if (cellType === "inlineStr") {
        const parts: string[] = [];
        const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
        let tm: RegExpExecArray | null;
        while ((tm = tRe.exec(cBody)) !== null) {
          parts.push(decodeXmlEntities(tm[1]));
        }
        value = parts.join("");
      } else if (cellType === "s") {
        const ssIdx = valMatch ? Number(valMatch[1]) : -1;
        value = ssIdx >= 0 && ssIdx < sharedStrings.length ? sharedStrings[ssIdx] : "";
      } else if (cellType === "str" || cellType === "e") {
        value = valMatch ? decodeXmlEntities(valMatch[1]) : "";
      } else if (cellType === "b") {
        value = valMatch?.[1] === "1" ? "TRUE" : "FALSE";
      } else {
        if (hasFormula && !valMatch) {
          uncomputedFormulaCount++;
          value = "";
        } else if (valMatch) {
          const rawNum = Number(valMatch[1]);
          if (dateStyleIndices.has(styleIdx) && Number.isFinite(rawNum)) {
            value = excelSerialToIsoDate(rawNum, is1904) ?? valMatch[1];
          } else {
            value = valMatch[1];
          }
        }
      }

      if (value !== "") {
        cells.set(col, value);
      }
    }

    if (cells.size > 0) {
      rowMap.set(rowNumber, cells);
    }
  }

  // Propagate merged header cells (top 3 rows only) so multi-column headers resolve cleanly
  const mergeRe = /<mergeCell\b[^>]*ref="([A-Z]+\d+):([A-Z]+\d+)"/gi;
  let mm: RegExpExecArray | null;
  while ((mm = mergeRe.exec(xml)) !== null) {
    const start = parseCellRef(mm[1]);
    const end = parseCellRef(mm[2]);
    if (!start || !end || start.row > 3) continue;
    const topVal = rowMap.get(start.row)?.get(start.col);
    if (!topVal) continue;
    for (let r = start.row; r <= Math.min(end.row, 3); r++) {
      let rCells = rowMap.get(r);
      if (!rCells) {
        rCells = new Map();
        rowMap.set(r, rCells);
      }
      for (let c = start.col; c <= Math.min(end.col, 63); c++) {
        if (!rCells.has(c)) rCells.set(c, topVal);
      }
    }
  }

  if (uncomputedFormulaCount > 0) {
    warnings.push(
      `UNCOMPUTED_FORMULA_CELL: ${uncomputedFormulaCount} formula cell(s) had no cached value and were left blank (formulas are never executed on import).`
    );
  }

  const sortedRowNums = Array.from(rowMap.keys()).sort((a, b) => a - b);
  let maxCol = 0;
  for (const rMap of rowMap.values()) {
    for (const colIdx of rMap.keys()) {
      if (colIdx > maxCol) maxCol = colIdx;
    }
  }
  const colCap = Math.min(maxCol + 1, 64);

  const rows = sortedRowNums.map((rowNumber) => {
    const rMap = rowMap.get(rowNumber)!;
    const arr = new Array<string>(colCap).fill("");
    for (const [colIdx, val] of rMap.entries()) {
      if (colIdx < colCap) arr[colIdx] = val;
    }
    return { rowNumber, cells: arr };
  });

  return { rows, warnings };
}

export function parseXlsxWorkbook(bytes: Uint8Array): ParsedWorkbook {
  if (bytes.byteLength > MAX_UPLOAD_BYTES) {
    throw new Error(`Workbook exceeds the ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB upload limit.`);
  }

  let totalDecompressed = 0;
  const entries = unzipSync(bytes, {
    filter: (file) => {
      totalDecompressed += file.originalSize;
      if (totalDecompressed > MAX_DECOMPRESSED_BYTES) {
        throw new Error("Workbook decompressed size exceeds the 15 MB safety limit.");
      }
      if (
        file.size > 0 &&
        file.originalSize / file.size > MAX_COMPRESSION_RATIO &&
        file.originalSize > 1_000_000
      ) {
        throw new Error("Workbook rejected due to abnormal compression ratio.");
      }
      return (
        file.name === "xl/workbook.xml" ||
        file.name === "xl/_rels/workbook.xml.rels" ||
        file.name === "xl/sharedStrings.xml" ||
        file.name === "xl/styles.xml" ||
        file.name.startsWith("xl/worksheets/")
      );
    },
  });

  const decoder = new TextDecoder("utf-8");
  const readText = (path: string): string =>
    entries[path] ? decoder.decode(entries[path]) : "";

  const workbookXml = readText("xl/workbook.xml");
  const relsXml = readText("xl/_rels/workbook.xml.rels");
  if (!workbookXml) {
    throw new Error("Invalid .xlsx file: missing xl/workbook.xml.");
  }

  const sharedStrings = entries["xl/sharedStrings.xml"]
    ? parseSharedStrings(readText("xl/sharedStrings.xml"))
    : [];
  const dateStyleIndices = entries["xl/styles.xml"]
    ? parseDateStyleIndices(readText("xl/styles.xml"))
    : new Set<number>();

  const { sheets: sheetDefs, is1904 } = parseWorkbookSheets(workbookXml, relsXml);
  const warnings: string[] = [];
  const sheets: ParsedSheetData[] = [];

  for (const def of sheetDefs) {
    const xml = readText(def.target);
    if (!xml) continue;
    const parsed = parseWorksheetXml(xml, sharedStrings, dateStyleIndices, is1904);
    sheets.push({
      name: def.name,
      rows: parsed.rows,
      warnings: parsed.warnings,
    });
  }

  if (sheets.length === 0) {
    warnings.push("No readable worksheet data found in workbook.");
  }

  return { sheets, warnings };
}
