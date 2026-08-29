import { basename } from "node:path";
import { detectLayer } from "../core/ast.js";
import { getRule } from "../rules/catalog.js";
const GOD_USECASE_THRESHOLD = 300;
const ORM_PACKAGES = ["@prisma", "drizzle-orm", "mongoose", "typeorm", "knex", "sequelize"];
export function checkDddSmells(rootPath, resolver, ast) {
    const violations = [];
    const passes = [];
    const counters = {};
    const files = resolver.listSourceFiles();
    for (const file of files) {
        const rel = resolver.toRelative(file);
        const layer = detectLayer(rel);
        const base = basename(file);
        // === SMELL-ANEMIC-ENTITY : entity sans méthode métier ===
        if (layer.layer === "domain" && /\.entity\.ts$/.test(base)) {
            const classes = ast.getClasses(file);
            if (classes.length > 0) {
                const hasBusinessMethod = classes.some((c) => {
                    return c.getMethods().some((m) => {
                        if (m.getScope() !== "public")
                            return false;
                        const name = m.getName() ?? "";
                        if (name.startsWith("get") || name.startsWith("set"))
                            return false;
                        return true;
                    });
                });
                if (!hasBusinessMethod) {
                    bump(violations, counters, "SMELL-ANEMIC-ENTITY", rel, undefined, classes[0].getName(), "Entity anémique (0 méthode métier publique)", resolver, "a-verifier");
                }
            }
        }
        // === SMELL-FAT-CONTROLLER : controller qui importe un repository concret ===
        if (layer.layer === "adapters-inbound" && /controllers/.test(rel)) {
            const imports = ast.getImports(file);
            for (const imp of imports) {
                if (/repository/i.test(imp.spec) || ORM_PACKAGES.some((p) => imp.spec === p || imp.spec.startsWith(p + "/"))) {
                    bump(violations, counters, "SMELL-FAT-CONTROLLER", rel, imp.line, imp.spec, "Controller qui importe un repository concret", resolver, "a-verifier");
                    break;
                }
            }
        }
        // === SMELL-GOD-USECASE : use-case trop long ===
        if (layer.layer === "application" && /\.use-case\.ts$/.test(base)) {
            const loc = ast.countLoc(file);
            if (loc > GOD_USECASE_THRESHOLD) {
                bump(violations, counters, "SMELL-GOD-USECASE", rel, undefined, `${loc} lignes`, `Use-case trop long (${loc} lignes > ${GOD_USECASE_THRESHOLD})`, resolver, "a-verifier");
            }
        }
        // === SMELL-DOMAIN-SERVICE-TRIVIAL : domain service sans logique métier ===
        if (layer.layer === "domain" && /\.domain-service\.ts$/.test(base)) {
            for (const cls of ast.getClasses(file)) {
                const methods = cls.getMethods();
                const trivial = methods.length === 0 ||
                    methods.every((m) => {
                        const body = m.getBodyText() ?? "";
                        return /^\s*return\s+(this\.)?\w[\w.]*\s*\([^)]*\)\s*;?\s*$/.test(body);
                    });
                if (trivial) {
                    bump(violations, counters, "SMELL-DOMAIN-SERVICE-TRIVIAL", rel, undefined, cls.getName(), "Domain service sans logique métier (ne fait que déléguer)", resolver, "a-verifier");
                    break;
                }
            }
        }
        // === SMELL-REPOSITORY-OWNS-TX : repository qui gère la transaction ===
        if (layer.layer === "adapters-outbound" && /persistence/.test(rel)) {
            const sf = ast.getSourceFile(file);
            const text = sf?.getFullText() ?? "";
            if (/\b(BEGIN|\.transaction\(|tx\.commit|transaction\(\s*async)/i.test(text)) {
                bump(violations, counters, "SMELL-REPOSITORY-OWNS-TX", rel, undefined, undefined, "Repository qui gère la transaction lui-même", resolver, "a-verifier");
            }
        }
        // === SMELL-EVENT-IN-TX-WITHOUT-OUTBOX : eventBus.publish dans uow.begin ===
        if (layer.layer === "application" && /\.use-case\.ts$/.test(base)) {
            const sf = ast.getSourceFile(file);
            const text = sf?.getFullText() ?? "";
            // heuristique : eventBus.publish à l'intérieur d'un uow.begin / unitOfWork.begin
            if (/eventBus\.publish/i.test(text) && /\b(uow|unitOfWork)\.begin/i.test(text)) {
                // vérifier qu'il y a un appel outbox ; sinon → smell
                if (!/outbox/i.test(text)) {
                    bump(violations, counters, "SMELL-EVENT-IN-TX-WITHOUT-OUTBOX", rel, undefined, undefined, "eventBus.publish() dans une transaction sans outbox", resolver);
                }
            }
        }
        // === SMELL-MULTI-AGGREGATE-TX : uow.begin + plusieurs repo.save() ===
        if (layer.layer === "application" && /\.use-case\.ts$/.test(base)) {
            const sf = ast.getSourceFile(file);
            const text = sf?.getFullText() ?? "";
            if (/\b(uow|unitOfWork)\.begin/i.test(text)) {
                const saves = (text.match(/\.save\s*\(/g) ?? []).length;
                if (saves >= 2) {
                    bump(violations, counters, "SMELL-MULTI-AGGREGATE-TX", rel, undefined, `${saves} .save()`, `Transaction modifiant potentiellement plusieurs aggregates (${saves} .save())`, resolver, "a-verifier");
                }
            }
        }
        // === OBS-FILE-TOO-LONG : > 400 lignes (indicateur MAY) ===
        if (!/\.(spec|test)\./.test(base) && !base.endsWith(".d.ts") && base !== "index.ts") {
            const loc = ast.countLoc(file);
            if (loc > 400) {
                bump(violations, counters, "OBS-FILE-TOO-LONG", rel, undefined, `${loc} lignes`, `Fichier de ${loc} lignes (> 400)`, resolver, "info");
            }
        }
    }
    // PASS
    for (const id of ["SMELL-ANEMIC-ENTITY", "SMELL-FAT-CONTROLLER", "SMELL-GOD-USECASE", "SMELL-DOMAIN-SERVICE-TRIVIAL", "SMELL-REPOSITORY-OWNS-TX", "SMELL-EVENT-IN-TX-WITHOUT-OUTBOX", "SMELL-MULTI-AGGREGATE-TX"]) {
        if (!counters[id]) {
            const r = getRule(id);
            if (r)
                passes.push({ ruleId: id, evidence: "Aucune occurrence détectée.", reference: r.reference });
        }
    }
    return { violations, passes };
}
function bump(violations, counters, ruleId, file, line, symbol, message, _resolver, status = "non-conforme") {
    counters[ruleId] = (counters[ruleId] ?? 0) + 1;
    const r = getRule(ruleId);
    if (!r)
        return;
    violations.push({
        ruleId,
        severity: r.severity,
        requirement: r.requirement,
        category: r.category,
        status,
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
//# sourceMappingURL=check-ddd-smells.js.map