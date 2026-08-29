import { existsSync } from "node:fs";
import { join, resolve, relative, basename } from "node:path";
import fg from "fast-glob";
import { getRule } from "../rules/catalog.js";
const SKELETON_TOP = ["modules", "shared", "infrastructure", "bootstrap"];
const MODULE_EXPECTED = ["domain", "application", "adapters"];
const TECHNICAL_DIR_NAMES = ["controllers", "services", "repositories", "models", "entities", "dto", "dtos"];
const SOURCE_GLOB_FLAT = "*.{ts,tsx,js,jsx,mts,cts}";
const SOURCE_GLOB_ALL = "**/*.{ts,tsx,js,jsx,mts,cts}";
const IGNORE_DIRS = new Set(["node_modules", "dist", "build", ".git", ".next", "coverage", ".turbo", ".nuxt", ".output"]);
const TECHNICAL_MODULE_NAMES = [
    "domain", "application", "adapters", "infrastructure", "services", "controllers", "repositories",
    "entities", "models", "dto", "dtos", "utils", "helpers", "config", "middlewares", "mappers",
    "use-cases", "usecases", "value-objects", "errors", "events", "routes", "schemas", "ports",
    "types", "shared", "common", "core", "bootstrap", "modules", "database", "cache", "messaging",
];
export function scanStructure(rootPath) {
    const base = resolve(rootPath);
    const violations = [];
    const passes = [];
    const counters = {};
    // === détection de la racine source effective (plus de hardcode "src/") ===
    const srcRoot = detectSourceRoot(base);
    const relRoot = relative(base, srcRoot) || ".";
    const toRel = (p) => relative(base, p).split("\\").join("/");
    const present = [];
    const missing = [];
    for (const top of SKELETON_TOP) {
        if (existsSync(join(srcRoot, top)))
            present.push(top);
        else
            missing.push(top);
    }
    // === legacy élargi (C4) : code hors squelette hexagonal ===
    const legacyPatterns = detectLegacy(srcRoot);
    // === modules et conformité de chaque module ===
    const modulesDir = join(srcRoot, "modules");
    const emptyModules = [];
    let moduleCount = 0;
    let conformModuleCount = 0;
    if (existsSync(modulesDir)) {
        for (const mDir of fg.globSync("*/", { cwd: modulesDir, onlyFiles: false, absolute: true })) {
            moduleCount++;
            const mName = basename(mDir);
            const hasAllLayers = MODULE_EXPECTED.every((sub) => existsSync(join(mDir, sub)));
            const fileCount = countSourceFiles(mDir);
            if (hasAllLayers && fileCount > 0)
                conformModuleCount++;
            else if (hasAllLayers && fileCount === 0)
                emptyModules.push(mName);
            // === ARCH-FEATURE-FIRST : module nommé par une couche technique ===
            if (TECHNICAL_MODULE_NAMES.includes(mName)) {
                bump(violations, counters, "ARCH-FEATURE-FIRST", toRel(mDir) + "/", undefined, mName, `Module "${mName}" nommé par une couche technique (découpage feature-first attendu)`, base);
            }
            // === ARCH-MODULE-PUBLIC-PORT : module sans port public (hors coquille vide) ===
            if (fileCount > 0 && !existsSync(join(mDir, "application/ports/public"))) {
                bump(violations, counters, "ARCH-MODULE-PUBLIC-PORT", toRel(mDir) + "/", undefined, mName, `Module "${mName}" sans port public (application/ports/public/)`, base);
            }
        }
    }
    // === ARCH-NO-CQRS-FOLDERS : dossiers commands/ ou queries/ ===
    const cqrsDirs = fg.globSync("**/{commands,queries}/", {
        cwd: srcRoot,
        onlyFiles: false,
        absolute: false,
        ignore: ["**/node_modules/**", "**/dist/**", "**/build/**", "**/.git/**"],
    });
    for (const dir of cqrsDirs) {
        bump(violations, counters, "ARCH-NO-CQRS-FOLDERS", toRel(join(srcRoot, dir)), undefined, dir, `Dossier ${dir} (commands/queries) sans adoption CQRS explicite`, base);
    }
    // === Critères d'acceptation minimum (C1-C4) ===
    const C1 = existsSync(modulesDir) && moduleCount > 0;
    const C2 = C1 ? conformModuleCount === moduleCount && emptyModules.length === 0 : null;
    const C3 = existsSync(join(srcRoot, "bootstrap"));
    const C4 = legacyPatterns.length === 0;
    const level = !C1 ? "non-conform" : C1 && C2 === true && C3 && C4 ? "conform" : "partial";
    const report = {
        level,
        srcRoot: relRoot,
        present,
        missing,
        legacyPatterns,
        emptyModules,
        moduleCount,
        conformModuleCount,
        criteria: { C1, C2, C3, C4 },
    };
    // PASS
    const passIfZero = [
        { id: "ARCH-FEATURE-FIRST", cond: moduleCount > 0 },
        { id: "ARCH-MODULE-PUBLIC-PORT", cond: moduleCount > 0 },
        { id: "ARCH-NO-CQRS-FOLDERS", cond: true },
    ];
    for (const { id, cond } of passIfZero) {
        if (cond && !counters[id]) {
            const r = getRule(id);
            if (r)
                passes.push({ ruleId: id, evidence: "Aucune occurrence détectée.", reference: r.reference });
        }
    }
    return {
        violations,
        passes,
        meta: report,
    };
}
function detectSourceRoot(base) {
    // 1. <base>/src/modules (app classique)
    if (existsSync(join(base, "src", "modules")))
        return join(base, "src");
    // 2. <base>/modules (pas de wrapper src/)
    if (existsSync(join(base, "modules")))
        return base;
    // 3. un sous-dossier direct (server/, src/, …) contenant modules/
    for (const d of fg.globSync("*/", { cwd: base, onlyFiles: false, absolute: true })) {
        const name = basename(d);
        if (name.startsWith(".") || IGNORE_DIRS.has(name))
            continue;
        if (existsSync(join(d, "modules")))
            return d;
    }
    // 4. fallback : <base>/src (pour le messaging — sera non-conform)
    return join(base, "src");
}
function detectLegacy(srcRoot) {
    const legacy = [];
    // 1. noms techniques classiques à la racine source
    for (const d of TECHNICAL_DIR_NAMES) {
        if (existsSync(join(srcRoot, d)))
            legacy.push(`${d}/`);
    }
    // 2. fichiers source plats à la racine source
    const flat = fg.globSync(SOURCE_GLOB_FLAT, { cwd: srcRoot, onlyFiles: true });
    if (flat.length > 0)
        legacy.push(`fichiers plats à la racine (${flat.length})`);
    // 3. dossiers de la racine source contenant du code mais hors squelette
    const skeleton = new Set(SKELETON_TOP);
    for (const d of fg.globSync("*/", { cwd: srcRoot, onlyFiles: false, absolute: true })) {
        const name = basename(d);
        if (name.startsWith(".") || IGNORE_DIRS.has(name))
            continue;
        if (skeleton.has(name))
            continue;
        if (countSourceFiles(d) > 0)
            legacy.push(`${name}/ (code hors squelette)`);
    }
    return legacy;
}
function countSourceFiles(dir) {
    if (!existsSync(dir))
        return 0;
    return fg.globSync(SOURCE_GLOB_ALL, {
        cwd: dir,
        onlyFiles: true,
        ignore: ["**/node_modules/**", "**/dist/**", "**/build/**", "**/.git/**"],
    }).length;
}
function bump(violations, counters, ruleId, file, line, symbol, message, _base) {
    counters[ruleId] = (counters[ruleId] ?? 0) + 1;
    const r = getRule(ruleId);
    if (!r)
        return;
    violations.push({
        ruleId,
        severity: r.severity,
        requirement: r.requirement,
        category: r.category,
        status: "non-conforme",
        component: r.component,
        sourceDoc: r.sourceDoc,
        file,
        line,
        symbol,
        message,
        evidence: symbol ?? file,
        rule: r.rule,
        reference: r.reference,
        impact: r.impact,
        expected: r.recommendation,
        actual: symbol,
        recommendation: r.recommendation,
    });
}
//# sourceMappingURL=scan-structure.js.map