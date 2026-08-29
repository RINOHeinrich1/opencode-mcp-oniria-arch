import { basename } from "node:path";
import { detectLayer } from "../core/ast.js";
import { getRule } from "../rules/catalog.js";
const ORM_PACKAGES = ["@prisma", "drizzle-orm", "mongoose", "typeorm", "knex", "sequelize"];
export function checkModelsSeparation(rootPath, resolver, ast) {
    const violations = [];
    const passes = [];
    const counters = {};
    const files = resolver.listSourceFiles();
    for (const file of files) {
        const rel = resolver.toRelative(file);
        const layer = detectLayer(rel);
        const base = basename(file);
        const imports = ast.getImports(file);
        // === ARCH-MODEL-PRISMA-IN-DOMAIN : type Prisma/ORM dans domain/ ou application/ ===
        if (layer.layer === "domain" || layer.layer === "application") {
            for (const imp of imports) {
                if (ORM_PACKAGES.some((p) => imp.spec === p || imp.spec.startsWith(p + "/"))) {
                    bump(violations, counters, "ARCH-MODEL-PRISMA-IN-DOMAIN", rel, imp.line, imp.spec, `Import d'ORM (${imp.spec}) dans ${layer.layer}/`, resolver);
                }
            }
        }
        // === ARCH-MODEL-PERSISTENCE-IN-USECASE : use-case qui importe un persistence model ===
        if (layer.layer === "application" && /\.use-case\.ts$/.test(base)) {
            for (const imp of imports) {
                if (ORM_PACKAGES.some((p) => imp.spec === p || imp.spec.startsWith(p + "/")) || /infrastructure\/database/.test(imp.spec)) {
                    bump(violations, counters, "ARCH-MODEL-PERSISTENCE-IN-USECASE", rel, imp.line, imp.spec, "Use-case qui importe un persistence model (ORM / infrastructure/database)", resolver);
                }
            }
        }
        // === ARCH-CONTAINER-IN-CONTROLLER : controller qui importe le container ===
        if (layer.layer === "adapters-inbound" && /controllers/.test(rel)) {
            for (const imp of imports) {
                if (/container[\\/]/.test(imp.spec) || /bootstrap\/container/.test(imp.spec) || imp.spec.endsWith("/container")) {
                    bump(violations, counters, "ARCH-CONTAINER-IN-CONTROLLER", rel, imp.line, imp.spec, "Controller qui importe le container", resolver);
                }
            }
        }
        // === ARCH-VALIDATION-IN-CONTROLLER : controller qui importe un repo ou de l'ORM (proxy de "validation métier") ===
        if (layer.layer === "adapters-inbound" && /controllers/.test(rel)) {
            for (const imp of imports) {
                if (ORM_PACKAGES.some((p) => imp.spec === p || imp.spec.startsWith(p + "/"))) {
                    bump(violations, counters, "ARCH-VALIDATION-IN-CONTROLLER", rel, imp.line, imp.spec, "Controller qui importe un ORM (logique métier dans la couche HTTP)", resolver);
                }
            }
        }
        // === ARCH-HTTP-IN-DOMAIN-ERROR : fichier dans domain/errors qui contient un code HTTP ===
        if (layer.layer === "domain" && /errors/.test(rel)) {
            const sf = ast.getSourceFile(file);
            const text = sf?.getFullText() ?? "";
            // cherche des nombres 4xx/5xx isolés ou des Status/StatusCode avec valeur numérique 4xx/5xx
            const httpCodeRegex = /\b(?:4\d{2}|5\d{2})\b/g;
            const matches = text.match(httpCodeRegex);
            if (matches) {
                // vérifier que ce n'est pas dans un commentaire
                const lines = text.split("\n");
                for (let i = 0; i < lines.length; i++) {
                    const line = lines[i];
                    if (/^\s*(\/\/|\*|\/\*)/.test(line))
                        continue;
                    if (httpCodeRegex.test(line)) {
                        bump(violations, counters, "ARCH-HTTP-IN-DOMAIN-ERROR", rel, i + 1, undefined, `Code HTTP suspect (${line.match(httpCodeRegex)?.[0]}) dans domain/errors`, resolver);
                        break;
                    }
                }
            }
        }
        // === ARCH-MODEL-ENTITY-IN-HTTP : controller qui importe une Domain Entity ===
        if (layer.layer === "adapters-inbound" && /controllers/.test(rel)) {
            for (const imp of imports) {
                const r = resolver.resolveImport(imp.spec, file);
                if (r.resolved) {
                    const toRel = resolver.toRelative(r.resolved);
                    const toLayer = detectLayer(toRel);
                    if (toLayer.layer === "domain" && /\.entity\.ts$/.test(toRel)) {
                        bump(violations, counters, "ARCH-MODEL-ENTITY-IN-HTTP", rel, imp.line, imp.spec, "Controller qui importe une Domain Entity (passer par un Response DTO)", resolver);
                        break;
                    }
                }
            }
        }
        // === ARCH-DTO-NO-BUSINESS-METHOD : DTO avec des méthodes métier ===
        if (/\.dto\.ts$/.test(base)) {
            for (const cls of ast.getClasses(file)) {
                const methods = cls.getMethods();
                if (methods.length > 0) {
                    bump(violations, counters, "ARCH-DTO-NO-BUSINESS-METHOD", rel, undefined, cls.getName(), `DTO "${cls.getName()}" contient des méthodes (un DTO est un type de données pur)`, resolver);
                    break;
                }
            }
        }
        // === ARCH-INFRA-NO-BUSINESS-LOGIC : service/use-case dans infrastructure/ ===
        if (layer.layer === "infrastructure" && /[.-](service|use-case|domain-service)\.ts$/.test(base)) {
            bump(violations, counters, "ARCH-INFRA-NO-BUSINESS-LOGIC", rel, undefined, base, "Logique métier dans infrastructure/ (service/use-case)", resolver);
        }
    }
    // PASS
    for (const id of ["ARCH-MODEL-PRISMA-IN-DOMAIN", "ARCH-MODEL-PERSISTENCE-IN-USECASE", "ARCH-CONTAINER-IN-CONTROLLER", "ARCH-VALIDATION-IN-CONTROLLER", "ARCH-HTTP-IN-DOMAIN-ERROR", "ARCH-MODEL-ENTITY-IN-HTTP", "ARCH-DTO-NO-BUSINESS-METHOD", "ARCH-INFRA-NO-BUSINESS-LOGIC"]) {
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
//# sourceMappingURL=check-models-separation.js.map