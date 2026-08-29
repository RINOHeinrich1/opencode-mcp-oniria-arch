import { basename, dirname, sep } from "node:path";
import { VariableDeclarationKind } from "ts-morph";
import { getRule } from "../rules/catalog.js";
const SUFFIX_MAP = [
    { regex: /\.entity\.ts$/, role: "entity" },
    { regex: /\.value-object\.ts$/, role: "value-object" },
    { regex: /\.domain-service\.ts$/, role: "domain-service" },
    { regex: /\.event\.ts$/, role: "event" },
    { regex: /\.integration-event\.ts$/, role: "integration-event" },
    { regex: /\.repository\.ts$/, role: "repository port" },
    { regex: /\.port\.ts$/, role: "application port" },
    { regex: /-public\.port\.ts$/, role: "public port" },
    { regex: /\.use-case\.ts$/, role: "use-case" },
    { regex: /\.controller\.ts$/, role: "controller" },
    { regex: /\.routes\.ts$/, role: "routes" },
    { regex: /\.mapper\.ts$/, role: "mapper" },
    { regex: /\.dto\.ts$/, role: "dto" },
    { regex: /\.adapter\.ts$/, role: "external adapter" },
    { regex: /\.middleware\.ts$/, role: "middleware" },
    { regex: /\.module\.ts$/, role: "module" },
    { regex: /\.error\.ts$/, role: "domain error" },
    { regex: /\.schema\.ts$/, role: "http schema" },
];
const EXPECTED_SUFFIX_BY_LAYER = {
    "domain/entities": /\.entity\.ts$/,
    "domain/value-objects": /\.value-object\.ts$/,
    "domain/services": /\.domain-service\.ts$/,
    "domain/events": /\.event\.ts$|\.integration-event\.ts$/,
    "domain/ports": /\.repository\.ts$|\.port\.ts$/,
    "domain/errors": /\.error\.ts$/,
    "application/use-cases": /\.use-case\.ts$/,
    "application/dto": /\.dto\.ts$/,
    "adapters/inbound/http/controllers": /\.controller\.ts$/,
    "adapters/inbound/http/routes": /\.routes\.ts$/,
    "adapters/inbound/http/schemas": /\.schema\.ts$/,
    "adapters/inbound/http/middlewares": /\.middleware\.ts$/,
    "adapters/outbound/persistence": /\.repository\.ts$/,
    "adapters/outbound/mappers": /\.mapper\.ts$/,
    "adapters/outbound/external": /\.adapter\.ts$/,
};
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9-]+)*$/;
const PASCAL = /^[A-Z][a-zA-Z0-9]*$/;
const CAMEL = /^[a-z][a-zA-Z0-9]*$/;
const UPPER_SNAKE = /^[A-Z][A-Z0-9_]*$/;
const UNIT_SPEC_RE = /\.(spec|test)\.(ts|tsx)$/;
const NON_UNIT_SPEC_RE = /\.(e2e|int|integration|acceptance)\.(spec|test)\.(ts|tsx)$/;
const CENTRAL_TEST_DIR_RE = /^(?:src\/)?(?:tests?|__tests__|integration-tests)\//;
export function checkNaming(rootPath, resolver, ast) {
    const violations = [];
    const passes = [];
    const counters = {};
    const files = resolver.listSourceFiles();
    for (const file of files) {
        const rel = resolver.toRelative(file);
        const base = basename(file);
        const dir = dirname(rel);
        // skip index/barrels et fichiers de config
        if (base === "index.ts" || base.startsWith(".") || /\.(d|spec|test)\.ts$/.test(base))
            continue;
        // === NAMING-FILE-KEBAB ===
        if (!KEBAB.test(base)) {
            bump(violations, counters, "NAMING-FILE-KEBAB", rel, undefined, base, `"${base}" n'est pas en kebab-case`, resolver);
        }
        // === NAMING-DIR-KEBAB (check chaque segment du chemin sauf src/modules/<name>) ===
        const parts = rel.split(sep);
        for (let i = 0; i < parts.length - 1; i++) {
            const segment = parts[i];
            if (segment === "src" || segment === "modules")
                continue;
            if (i === 2 && parts[0] === "src" && parts[1] === "modules")
                continue; // nom du module libre
            if (!KEBAB.test(segment) && !/^[a-z0-9-]+$/.test(segment)) {
                bump(violations, counters, "NAMING-DIR-KEBAB", rel, undefined, segment, `Dossier "${segment}" n'est pas en kebab-case`, resolver);
                break;
            }
        }
        // === NAMING-FILE-SUFFIX (selon la couche) ===
        // déterminer la sous-couche attendue
        let expectedSuffix = null;
        for (const [key, regex] of Object.entries(EXPECTED_SUFFIX_BY_LAYER)) {
            if (dir.includes(key)) {
                expectedSuffix = regex;
                break;
            }
        }
        if (expectedSuffix && !expectedSuffix.test(base)) {
            bump(violations, counters, "NAMING-FILE-SUFFIX", rel, undefined, base, `"${base}" devrait porter un suffixe ${expectedSuffix}`, resolver);
        }
    }
    // === TEST-COLOCATION : specs unitaires hors colocation (dossiers centraux) ===
    for (const file of files) {
        const base = basename(file);
        if (!UNIT_SPEC_RE.test(base) || NON_UNIT_SPEC_RE.test(base))
            continue;
        const rel = resolver.toRelative(file);
        if (CENTRAL_TEST_DIR_RE.test(rel)) {
            bump(violations, counters, "TEST-COLOCATION", rel, undefined, base, `"${rel}" est dans un dossier de tests central au lieu d'être colocalisé à côté du fichier testé`, resolver);
        }
    }
    // === NAMING-CLASS-PASCAL / NAMING-INTERFACE-NO-I / NAMING-CAMEL-CASE (AST) ===
    for (const file of files) {
        const rel = resolver.toRelative(file);
        const base = basename(file);
        if (base === "index.ts" || base.endsWith(".d.ts") || /\.(spec|test)\.tsx?$/.test(base))
            continue;
        for (const cls of ast.getClasses(file)) {
            const name = cls.getName();
            if (name && !PASCAL.test(name)) {
                bump(violations, counters, "NAMING-CLASS-PASCAL", rel, undefined, name, `Classe "${name}" non PascalCase`, resolver);
            }
        }
        for (const itf of ast.getInterfaces(file)) {
            const name = itf.getName();
            if (!name)
                continue;
            if (/^I[A-Z]/.test(name)) {
                bump(violations, counters, "NAMING-INTERFACE-NO-I", rel, undefined, name, `Interface "${name}" préfixée par I`, resolver);
            }
            else if (!PASCAL.test(name)) {
                bump(violations, counters, "NAMING-CLASS-PASCAL", rel, undefined, name, `Interface "${name}" non PascalCase`, resolver);
            }
        }
        const sf = ast.getSourceFile(file);
        if (!sf)
            continue;
        for (const e of sf.getEnums()) {
            const name = e.getName();
            if (name && !PASCAL.test(name)) {
                bump(violations, counters, "NAMING-CLASS-PASCAL", rel, undefined, name, `Enum "${name}" non PascalCase`, resolver);
            }
        }
        for (const t of sf.getTypeAliases()) {
            const name = t.getName();
            if (name && !PASCAL.test(name)) {
                bump(violations, counters, "NAMING-CLASS-PASCAL", rel, undefined, name, `Type "${name}" non PascalCase`, resolver);
            }
        }
        for (const fn of sf.getFunctions()) {
            const name = fn.getName();
            if (name && !CAMEL.test(name)) {
                bump(violations, counters, "NAMING-CAMEL-CASE", rel, undefined, name, `Fonction "${name}" non camelCase`, resolver);
            }
        }
        for (const vs of sf.getVariableStatements()) {
            const isConst = vs.getDeclarationKind() === VariableDeclarationKind.Const;
            for (const vd of vs.getDeclarations()) {
                const name = vd.getName();
                if (!name)
                    continue;
                if (CAMEL.test(name))
                    continue;
                if (isConst && UPPER_SNAKE.test(name))
                    continue;
                bump(violations, counters, "NAMING-CAMEL-CASE", rel, undefined, name, `Variable "${name}" non camelCase (ni UPPER_SNAKE_CASE)`, resolver);
            }
        }
    }
    // === NAMING-BARREL-EXPORT : barrel index.ts qui ré-exporte l'implémentation ===
    for (const file of files) {
        const base = basename(file);
        if (base !== "index.ts" && base !== "index.tsx")
            continue;
        const sf = ast.getSourceFile(file);
        if (!sf)
            continue;
        for (const ed of sf.getExportDeclarations()) {
            const spec = ed.getModuleSpecifierValue();
            if (!spec)
                continue;
            const badImpl = /(adapters|domain|infrastructure)\//.test(spec);
            const badApp = /application\//.test(spec) && !/ports\/public/.test(spec);
            if (badImpl || badApp) {
                bump(violations, counters, "NAMING-BARREL-EXPORT", resolver.toRelative(file), undefined, spec, `Barrel qui ré-exporte l'implémentation ("${spec}")`, resolver);
                break;
            }
        }
    }
    // PASS
    for (const id of ["NAMING-FILE-KEBAB", "NAMING-DIR-KEBAB", "NAMING-FILE-SUFFIX", "NAMING-CLASS-PASCAL", "NAMING-INTERFACE-NO-I", "NAMING-CAMEL-CASE", "NAMING-BARREL-EXPORT", "TEST-COLOCATION"]) {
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
//# sourceMappingURL=check-naming.js.map