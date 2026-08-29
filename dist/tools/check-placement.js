import { basename } from "node:path";
import { getRule } from "../rules/catalog.js";
// L'ordre compte : les patterns les plus spécifiques d'abord.
const PLACEMENT_MAP = [
    { regex: /\.integration-event\.ts$/, expected: /shared\/events/, role: "integration event" },
    { regex: /\.value-object\.ts$/, expected: /domain\/value-objects/, role: "value-object" },
    { regex: /\.domain-service\.ts$/, expected: /domain\/services/, role: "domain-service" },
    { regex: /\.event\.ts$/, expected: /domain\/events/, role: "domain event" },
    { regex: /-public\.port\.ts$/, expected: /application\/ports\/public/, role: "public port" },
    { regex: /\.repository\.ts$/, expected: /(domain\/ports|adapters\/outbound\/persistence)/, role: "repository (port ou impl)" },
    { regex: /\.port\.ts$/, expected: /application\/ports/, role: "application port" },
    { regex: /\.use-case\.ts$/, expected: /application\/use-cases/, role: "use-case" },
    { regex: /\.dto\.ts$/, expected: /application\/dto/, role: "dto" },
    { regex: /\.controller\.ts$/, expected: /adapters\/inbound\/http\/controllers/, role: "controller" },
    { regex: /\.routes\.ts$/, expected: /adapters\/inbound\/http\/routes/, role: "routes" },
    { regex: /\.schema\.ts$/, expected: /adapters\/inbound\/http\/schemas/, role: "schema" },
    { regex: /\.middleware\.ts$/, expected: /adapters\/inbound\/http\/middlewares/, role: "middleware" },
    { regex: /\.mapper\.ts$/, expected: /(adapters\/outbound\/mappers|application\/dto|adapters\/inbound)/, role: "mapper" },
    { regex: /\.adapter\.ts$/, expected: /adapters\/outbound\/external/, role: "external adapter" },
    { regex: /\.entity\.ts$/, expected: /domain\/entities/, role: "entity" },
    { regex: /\.error\.ts$/, expected: /(domain\/errors|shared\/errors|infrastructure)/, role: "error" },
];
const MODULE_FILE_RE = /\.module\.ts$/;
const MODULE_FILE_EXPECTED = /^modules\/[^/]+\/[^/]+\.module\.ts$/;
export function checkPlacement(rootPath, resolver) {
    const violations = [];
    const passes = [];
    const counters = {};
    const files = resolver.listSourceFiles();
    for (const file of files) {
        const rel = resolver.toRelative(file);
        const base = basename(file);
        if (base === "index.ts" || base === "index.tsx" || base.endsWith(".d.ts") || /\.(spec|test)\.tsx?$/.test(base))
            continue;
        const norm = rel.replace(/^src\//, "");
        // === ARCH-COMPOSITION-ROOT-UNIQUE : container hors bootstrap ===
        if (!/^bootstrap\//.test(norm) && (base === "container.ts" || /\.container\.ts$/.test(base) || /\/container\//.test(norm))) {
            bump(violations, counters, "ARCH-COMPOSITION-ROOT-UNIQUE", rel, undefined, base, `Composition Root (${base}) hors bootstrap/`, resolver);
            continue;
        }
        // === ARCH-PLACEMENT-ROLE : rôle mal placé ===
        for (const rule of PLACEMENT_MAP) {
            if (rule.regex.test(base)) {
                if (!rule.expected.test(norm)) {
                    bump(violations, counters, "ARCH-PLACEMENT-ROLE", rel, undefined, base, `Fichier de rôle "${rule.role}" mal placé (attendu : ${rule.expected})`, resolver);
                }
                break;
            }
        }
        // === .module.ts à la racine du module ===
        if (MODULE_FILE_RE.test(base) && !MODULE_FILE_EXPECTED.test(norm)) {
            bump(violations, counters, "ARCH-PLACEMENT-ROLE", rel, undefined, base, `Fichier .module.ts hors racine du module (attendu : modules/<m>/<m>.module.ts)`, resolver);
        }
    }
    // PASS
    for (const id of ["ARCH-PLACEMENT-ROLE", "ARCH-COMPOSITION-ROOT-UNIQUE"]) {
        if (!counters[id]) {
            const r = getRule(id);
            if (r)
                passes.push({ ruleId: id, evidence: "Aucune occurrence détectée.", reference: r.reference });
        }
    }
    return { violations, passes };
}
function bump(violations, counters, ruleId, file, line, symbol, message, _resolver) {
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
//# sourceMappingURL=check-placement.js.map