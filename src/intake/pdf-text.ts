import { inflateSync, unzlibSync } from "fflate";
import { MAX_DECOMPRESSED_BYTES, MAX_UPLOAD_BYTES } from "./xlsx-reader";

export const MAX_PDF_PAGES = 50;
export const MAX_EXTRACTED_CHARS = 100_000;

export interface PdfExtractionResult {
  pages: Array<{ pageNumber: number; text: string }>;
  fullText: string;
  totalPages: number;
  extractedPages: number;
  confidence: "high" | "medium" | "low" | "none";
  encrypted: boolean;
  scannedSuspected: boolean;
  warnings: string[];
}

function unescapePdfLiteral(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const next = raw[i + 1];
    if (next === undefined) break;
    i++;
    if (next === "n") out += "\n";
    else if (next === "r") out += "\r";
    else if (next === "t") out += "\t";
    else if (next === "b") out += "\b";
    else if (next === "f") out += "\f";
    else if (next === "(" || next === ")" || next === "\\") out += next;
    else if (/[0-7]/.test(next)) {
      let oct = next;
      if (/[0-7]/.test(raw[i + 1] ?? "")) oct += raw[++i];
      if (/[0-7]/.test(raw[i + 1] ?? "")) oct += raw[++i];
      out += String.fromCharCode(parseInt(oct, 8));
    } else if (next === "\n" || next === "\r") {
      if (next === "\r" && raw[i + 1] === "\n") i++;
    } else {
      out += next;
    }
  }
  return out;
}

function decodeHexString(hexRaw: string, cmap: Map<string, string>): string {
  const hex = hexRaw.replace(/\s+/g, "").toUpperCase();
  if (!hex) return "";
  if (cmap.size > 0) {
    let mapped = "";
    // Try 4-hex-digit (2-byte) codes first, then 2-hex-digit
    let i = 0;
    while (i < hex.length) {
      const code4 = hex.slice(i, i + 4);
      if (code4.length === 4 && cmap.has(code4)) {
        mapped += cmap.get(code4)!;
        i += 4;
        continue;
      }
      const code2 = hex.slice(i, i + 2);
      if (code2.length === 2 && cmap.has(code2)) {
        mapped += cmap.get(code2)!;
        i += 2;
        continue;
      }
      const byteVal = parseInt(code2, 16);
      if (Number.isFinite(byteVal) && byteVal >= 32 && byteVal <= 126) {
        mapped += String.fromCharCode(byteVal);
      }
      i += 2;
    }
    if (mapped.trim()) return mapped;
  }

  let out = "";
  if (hex.startsWith("FEFF")) {
    for (let i = 4; i + 3 < hex.length; i += 4) {
      out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
    }
    return out;
  }
  for (let i = 0; i + 1 < hex.length; i += 2) {
    const code = parseInt(hex.slice(i, i + 2), 16);
    if (code >= 32 && code <= 126) out += String.fromCharCode(code);
    else if (code === 10 || code === 13 || code === 9) out += " ";
  }
  return out;
}

function parseToUnicodeCMap(streamText: string, cmap: Map<string, string>): void {
  const bfcharRe = /beginbfchar([\s\S]*?)endbfchar/g;
  let m: RegExpExecArray | null;
  while ((m = bfcharRe.exec(streamText)) !== null) {
    const pairRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
    let pm: RegExpExecArray | null;
    while ((pm = pairRe.exec(m[1])) !== null) {
      const src = pm[1].toUpperCase();
      const dstHex = pm[2];
      let decoded = "";
      for (let i = 0; i + 3 < dstHex.length; i += 4) {
        decoded += String.fromCharCode(parseInt(dstHex.slice(i, i + 4), 16));
      }
      if (!decoded && dstHex.length === 2) {
        decoded = String.fromCharCode(parseInt(dstHex, 16));
      }
      if (decoded) cmap.set(src, decoded);
    }
  }
}

function extractTextFromContentStream(streamText: string, cmap: Map<string, string>): string {
  const lines: string[] = [];
  const btRe = /BT\b([\s\S]*?)\bET/g;
  let m: RegExpExecArray | null;
  while ((m = btRe.exec(streamText)) !== null) {
    const block = m[1];
    let currentLine = "";

    // Tokenize literal strings (...), hex strings <...>, arrays [...], and operators
    let i = 0;
    while (i < block.length) {
      const ch = block[i];
      if (ch === "(") {
        let depth = 1;
        let buf = "";
        i++;
        while (i < block.length && depth > 0) {
          const c = block[i];
          if (c === "\\" && i + 1 < block.length) {
            buf += c + block[i + 1];
            i += 2;
            continue;
          }
          if (c === "(") depth++;
          else if (c === ")") {
            depth--;
            if (depth === 0) {
              i++;
              break;
            }
          }
          buf += c;
          i++;
        }
        currentLine += unescapePdfLiteral(buf);
      } else if (ch === "<" && block[i + 1] !== "<") {
        const end = block.indexOf(">", i + 1);
        if (end === -1) break;
        currentLine += decodeHexString(block.slice(i + 1, end), cmap);
        i = end + 1;
      } else if (
        (ch === "T" && (block[i + 1] === "*" || block[i + 1] === "d" || block[i + 1] === "D")) ||
        ch === "'" ||
        ch === '"'
      ) {
        if (currentLine.trim()) {
          lines.push(currentLine.replace(/\s+/g, " ").trim());
          currentLine = "";
        }
        i += ch === "T" ? 2 : 1;
      } else {
        i++;
      }
    }
    if (currentLine.trim()) {
      lines.push(currentLine.replace(/\s+/g, " ").trim());
    }
  }
  return lines.join("\n");
}

function deduplicateRunningHeaders(pages: Array<{ pageNumber: number; text: string }>): void {
  if (pages.length < 3) return;
  const edgeCounts = new Map<string, number>();
  for (const p of pages) {
    const lines = p.text.split("\n").map((l) => l.trim()).filter(Boolean);
    const edgeLines = new Set([
      ...lines.slice(0, 2),
      ...lines.slice(-2),
    ].filter((l) => l.length >= 4 && l.length <= 120));
    for (const l of edgeLines) {
      edgeCounts.set(l, (edgeCounts.get(l) ?? 0) + 1);
    }
  }
  const threshold = Math.max(3, Math.ceil(pages.length * 0.75));
  const repeated = new Set(
    Array.from(edgeCounts.entries())
      .filter(([, cnt]) => cnt >= threshold)
      .map(([line]) => line)
  );
  if (repeated.size === 0) return;

  for (let i = 1; i < pages.length; i++) {
    const lines = pages[i].text.split("\n");
    pages[i].text = lines
      .filter((l, idx) => {
        const isEdge = idx < 2 || idx >= lines.length - 2;
        return !isEdge || !repeated.has(l.trim());
      })
      .join("\n");
  }
}

export function extractPdfTextBounded(bytes: Uint8Array): PdfExtractionResult {
  if (bytes.byteLength > MAX_UPLOAD_BYTES) {
    throw new Error(`PDF exceeds the ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB upload limit.`);
  }

  const latin1 = new TextDecoder("latin1").decode(bytes);
  const warnings: string[] = [];

  if (!latin1.startsWith("%PDF-")) {
    return {
      pages: [],
      fullText: "",
      totalPages: 0,
      extractedPages: 0,
      confidence: "none",
      encrypted: false,
      scannedSuspected: false,
      warnings: ["File does not begin with a valid %PDF- header."],
    };
  }

  const encrypted = /\/Encrypt\b/.test(latin1);
  if (encrypted) {
    return {
      pages: [],
      fullText: "",
      totalPages: 0,
      extractedPages: 0,
      confidence: "none",
      encrypted: true,
      scannedSuspected: false,
      warnings: ["PDF_ENCRYPTED: This PDF is password-protected or encrypted. Export an unlocked copy or enter totals manually."],
    };
  }

  const pageMatches = latin1.match(/\/Type\s*\/Page\b(?!s)/g);
  const detectedPages = pageMatches ? pageMatches.length : 1;
  const totalPages = Math.min(detectedPages, MAX_PDF_PAGES);
  if (detectedPages > MAX_PDF_PAGES) {
    warnings.push(`PDF has ${detectedPages} pages; extraction capped at first ${MAX_PDF_PAGES} pages.`);
  }

  const cmap = new Map<string, string>();
  const decompressedStreams: string[] = [];
  let totalDecompressed = 0;

  const streamRe = /<<([\s\S]*?)>>\s*stream\r?\n([\s\S]*?)\r?\n?endstream/g;
  let sm: RegExpExecArray | null;
  while ((sm = streamRe.exec(latin1)) !== null) {
    const dict = sm[1];
    const streamStart = sm.index + sm[0].indexOf("stream") + 6;
    const rawStart =
      latin1[streamStart] === "\r" && latin1[streamStart + 1] === "\n"
        ? streamStart + 2
        : latin1[streamStart] === "\n"
          ? streamStart + 1
          : streamStart;
    const rawEnd = sm.index + sm[0].lastIndexOf("endstream");
    const rawSlice = bytes.subarray(rawStart, rawEnd);

    let decoded = "";
    if (/\/FlateDecode\b/.test(dict)) {
      if (rawSlice.byteLength > MAX_UPLOAD_BYTES) continue;
      let inflated: Uint8Array | null = null;
      // Standard PDF FlateDecode uses zlib framing (RFC 1950); fall back to raw deflate if needed
      try {
        inflated = unzlibSync(rawSlice);
      } catch {
        try {
          inflated = inflateSync(rawSlice);
        } catch {
          inflated = null;
        }
      }
      if (!inflated) continue;
      totalDecompressed += inflated.byteLength;
      if (totalDecompressed > MAX_DECOMPRESSED_BYTES) {
        warnings.push("Decompressed PDF stream budget reached; remaining streams skipped.");
        break;
      }
      decoded = new TextDecoder("latin1").decode(inflated);
    } else if (!/\/DCTDecode|\/JPXDecode|\/CCITTFaxDecode/.test(dict)) {
      decoded = new TextDecoder("latin1").decode(rawSlice);
    }

    if (!decoded) continue;
    if (/beginbfchar|begincmap/i.test(decoded)) {
      parseToUnicodeCMap(decoded, cmap);
    } else if (/\bBT\b[\s\S]*?\bET\b/.test(decoded)) {
      decompressedStreams.push(decoded);
    }
  }

  const pages: Array<{ pageNumber: number; text: string }> = [];
  let totalChars = 0;
  for (let i = 0; i < Math.min(decompressedStreams.length, MAX_PDF_PAGES); i++) {
    const text = extractTextFromContentStream(decompressedStreams[i], cmap);
    if (!text.trim()) continue;
    const clipped = text.slice(0, Math.max(0, MAX_EXTRACTED_CHARS - totalChars));
    totalChars += clipped.length;
    pages.push({ pageNumber: pages.length + 1, text: clipped });
    if (totalChars >= MAX_EXTRACTED_CHARS) {
      warnings.push(`Extracted text truncated at ${MAX_EXTRACTED_CHARS.toLocaleString("en-US")} characters.`);
      break;
    }
  }

  deduplicateRunningHeaders(pages);

  const fullText = pages.map((p) => p.text).join("\n\n").trim();
  const nonWsChars = fullText.replace(/\s+/g, "").length;
  const scannedSuspected = nonWsChars < Math.max(20, totalPages * 15);

  let confidence: PdfExtractionResult["confidence"] = "high";
  if (nonWsChars === 0) {
    confidence = "none";
    warnings.push(
      "SCANNED_OR_IMAGE_PDF: No selectable text was found in this PDF. Confirm totals manually or upload a text-selectable PDF."
    );
  } else if (scannedSuspected) {
    confidence = "low";
    warnings.push(
      "LOW_TEXT_COVERAGE: Very little selectable text was extracted; verify figures manually against the PDF."
    );
  } else if (warnings.length > 0) {
    confidence = "medium";
  }

  return {
    pages,
    fullText,
    totalPages,
    extractedPages: pages.length,
    confidence,
    encrypted: false,
    scannedSuspected,
    warnings,
  };
}
