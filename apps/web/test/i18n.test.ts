import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { translateText } from "../src/i18n";
import { es } from "../src/locales/es";
import { en } from "../src/locales/en";

function sourceFiles(dir: string): string[] {
  const result: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "locales") result.push(...sourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".test.ts")) {
      result.push(full);
    }
  }
  return result;
}

function referencedKeys(): string[] {
  const dir = path.resolve(process.cwd(), "src");
  const keys = new Set<string>();
  for (const file of sourceFiles(dir)) {
    const source = fs.readFileSync(file, "utf8");
    const pattern = /\bt\(\s*"((?:[^"\\]|\\.)*)"/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(source))) {
      keys.add(match[1]!.replace(/\\"/g, '"').replace(/\\n/g, "\n"));
    }
  }
  return [...keys];
}

describe("i18n dictionaries", () => {
  it("include every Catalan t() key in Spanish and English", () => {
    const missingEs: string[] = [];
    const missingEn: string[] = [];
    for (const key of referencedKeys()) {
      if (!(key in es)) missingEs.push(key);
      if (!(key in en)) missingEn.push(key);
    }
    expect(missingEs).toEqual([]);
    expect(missingEn).toEqual([]);
  });

  it("keeps the redesigned UI keys translated", () => {
    const keys = [
      "Afegir joc",
      "Inici",
      "La prestatgeria encara està buida",
      "Insereix la primera moneda: afegeix un joc o escaneja'n el codi.",
      "«{name}» ja és a la prestatgeria. +1!",
      "Eliminar «{name}» de la biblioteca? Aquesta acció no es pot desfer.",
      "La càmera necessita HTTPS o localhost. Pots introduir el codi manualment.",
    ];
    for (const key of keys) {
      expect(es[key], `es: ${key}`).toBeTruthy();
      expect(en[key], `en: ${key}`).toBeTruthy();
      expect(es[key]).not.toBe(key);
      expect(en[key]).not.toBe(key);
    }
  });

  it("interpolates variables per language", () => {
    expect(translateText("«{name}» ja és a la prestatgeria. +1!", { name: "Forspoken" }, "ca")).toBe(
      "«Forspoken» ja és a la prestatgeria. +1!",
    );
    expect(translateText("«{name}» ja és a la prestatgeria. +1!", { name: "Forspoken" }, "es")).toBe(
      "«Forspoken» ya está en la estantería. ¡+1!",
    );
    expect(translateText("«{name}» ja és a la prestatgeria. +1!", { name: "Forspoken" }, "en")).toBe(
      "«Forspoken» is now on your shelf. +1!",
    );
    expect(translateText("Hola, {name}", { name: "Ada" }, "ca")).toBe("Hola, Ada");
  });
});
