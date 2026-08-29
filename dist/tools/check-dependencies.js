import { buildDependencyGraph } from "../core/dependency-graph.js";
import { getRule } from "../rules/catalog.js";
const ORM_PACKAGES = ["@prisma", "drizzle-orm", "mongoose", "typeorm", "knex", "@sequelize", "sequelize"];
const HTTP_PACKAGES = ["express", "fastify", "@nestjs", "koa", "hapi", "@hapi"];
const AUTH_PACKAGES = [
    "jsonwebtoken",
    "passport",
    "@nestjs/jwt",
    "@nestjs/passport",
    "bcrypt",
    "bcryptjs",
    "argon2",
    "@node-rs/argon2",
    "oauth2orize",
    "openid-client",
];
const INFRA_TEST_PACKAGES = [
    "@prisma",
    "pg",
    "mysql2",
    "mongoose",
    "typeorm",
    "knex",
    "ioredis",
    "redis",
    "amqplib",
    "kafkajs",
    "axios",
    "supertest",
    "dotenv",
];
const TEST_FILE_RE = /\.(spec|test)\.(ts|tsx)$/;
export function checkDependencies(rootPath, resolver, ast) {
    const graph = buildDependencyGraph(rootPath, resolver, ast);
    const violations = [];
    const passes = [];
    // compteurs pour déterminer PASS (si 0 occurrence d'une règle → PASS)
    const counters = {};
    for (const edge of graph.edges) {
        if (edge.external || !edge.to)
            continue; // externe ou non résolu → skip (sauf ORM/HTTP spécifiques ci-dessous)
        const from = edge.fromLayer;
        const to = edge.toLayer;
        if (!to)
            continue;
        const fromRel = resolver.toRelative(edge.from);
        const toRel = resolver.toRelative(edge.to);
        // === ARCH-DOMAIN-PURITY : domain ne dépend pas de application/adapters/infrastructure/bootstrap ===
        if (from.layer === "domain" && ["application", "adapters-inbound", "adapters-outbound", "infrastructure", "bootstrap"].includes(to.layer)) {
            add(violations, counters, "ARCH-DOMAIN-PURITY", edge, fromRel, toRel, resolver);
        }
        // === ARCH-APP-NO-ADAPTERS ===
        if (from.layer === "application" && (to.layer === "adapters-inbound" || to.layer === "adapters-outbound")) {
            add(violations, counters, "ARCH-APP-NO-ADAPTERS", edge, fromRel, toRel, resolver);
        }
        // === ARCH-APP-NO-INFRA ===
        if (from.layer === "application" && (to.layer === "infrastructure" || to.layer === "bootstrap")) {
            add(violations, counters, "ARCH-APP-NO-INFRA", edge, fromRel, toRel, resolver);
        }
        // === ARCH-SHARED-NO-MODULES ===
        if (from.layer === "shared" && to.layer && ["domain", "application", "adapters-inbound", "adapters-outbound"].includes(to.layer) && to.module) {
            add(violations, counters, "ARCH-SHARED-NO-MODULES", edge, fromRel, toRel, resolver);
        }
        // === ARCH-NO-SHARED-TYPES-DOMAIN : shared/types/ ne dépend pas du domaine ===
        if (from.layer === "shared" && /\bshared\/types\//.test(fromRel) && to.layer === "domain") {
            add(violations, counters, "ARCH-NO-SHARED-TYPES-DOMAIN", edge, fromRel, toRel, resolver);
        }
        // === ARCH-INFRA-NO-DOMAIN : infrastructure ne dépend pas du domaine ===
        if (from.layer === "infrastructure" && to.layer === "domain") {
            add(violations, counters, "ARCH-INFRA-NO-DOMAIN", edge, fromRel, toRel, resolver);
        }
        // === ARCH-INBOUND-NO-OUTBOUND : adapters/inbound n'appelle pas adapters/outbound ===
        if (from.layer === "adapters-inbound" && to.layer === "adapters-outbound") {
            add(violations, counters, "ARCH-INBOUND-NO-OUTBOUND", edge, fromRel, toRel, resolver);
        }
        // === ARCH-INBOUND-NO-INFRA : adapters/inbound ne dépend pas d'infrastructure ===
        if (from.layer === "adapters-inbound" && to.layer === "infrastructure") {
            add(violations, counters, "ARCH-INBOUND-NO-INFRA", edge, fromRel, toRel, resolver);
        }
        // === ARCH-NO-CONTAINER-IMPORT : géré dans une boucle dédiée (cf. plus bas, supporte les imports non résolus) ===
        // === inter-modules ===
        if (from.module && to.module && from.module !== to.module) {
            // import d'implémentation d'un autre module (sauf application/ports/public)
            const isPublicPort = /application[\/\\]ports[\/\\]public/.test(toRel) || /application\/ports\/public/.test(to.subPath ?? "");
            if (!isPublicPort) {
                // import d'un autre module hors port public → violation
                if (["adapters-inbound", "adapters-outbound", "infrastructure"].includes(to.layer) || to.layer === "application" && !isPublicPort) {
                    add(violations, counters, "ARCH-MODULE-NO-IMPL-IMPORT", edge, fromRel, toRel, resolver);
                }
            }
            // import de domain d'un autre module
            if (to.layer === "domain") {
                add(violations, counters, "ARCH-MODULE-NO-DOMAIN-IMPORT", edge, fromRel, toRel, resolver);
            }
        }
    }
    // === ARCH-DOMAIN-NO-ORM, ARCH-DOMAIN-NO-HTTP et AUTH-NO-AUTH-LIB-IN-DOMAIN (imports externes) ===
    for (const edge of graph.edges) {
        if (!edge.external)
            continue;
        if (edge.fromLayer.layer !== "domain")
            continue;
        const pkg = edge.spec;
        const fromRel = resolver.toRelative(edge.from);
        if (ORM_PACKAGES.some((p) => pkg === p || pkg.startsWith(p + "/"))) {
            add(violations, counters, "ARCH-DOMAIN-NO-ORM", edge, fromRel, pkg, resolver);
        }
        if (HTTP_PACKAGES.includes(pkg)) {
            add(violations, counters, "ARCH-DOMAIN-NO-HTTP", edge, fromRel, pkg, resolver);
        }
        if (AUTH_PACKAGES.some((p) => pkg === p || pkg.startsWith(p + "/"))) {
            add(violations, counters, "AUTH-NO-AUTH-LIB-IN-DOMAIN", edge, fromRel, pkg, resolver);
        }
    }
    // === TEST-INFRA-IN-DOMAIN-OR-APP : tests domain/application qui importent de l'infra réelle ===
    for (const edge of graph.edges) {
        if (!edge.external)
            continue;
        const layer = edge.fromLayer.layer;
        if (layer !== "domain" && layer !== "application")
            continue;
        if (!TEST_FILE_RE.test(edge.from))
            continue;
        const pkg = edge.spec;
        if (INFRA_TEST_PACKAGES.some((p) => pkg === p || pkg.startsWith(p + "/"))) {
            const fromRel = resolver.toRelative(edge.from);
            add(violations, counters, "TEST-INFRA-IN-DOMAIN-OR-APP", edge, fromRel, pkg, resolver);
        }
    }
    // === ARCH-NO-HTTP-IN-APPLICATION : application n'importe pas de framework HTTP ===
    for (const edge of graph.edges) {
        if (!edge.external)
            continue;
        if (edge.fromLayer.layer !== "application")
            continue;
        const pkg = edge.spec;
        if (HTTP_PACKAGES.includes(pkg)) {
            const fromRel = resolver.toRelative(edge.from);
            add(violations, counters, "ARCH-NO-HTTP-IN-APPLICATION", edge, fromRel, pkg, resolver);
        }
    }
    // === ARCH-NO-CONTAINER-IMPORT (boucle dédiée — supporte les imports non résolus) ===
    // Détecte tout import pointant vers bootstrap/container, résolu ou non (spec brut).
    for (const edge of graph.edges) {
        if (edge.fromLayer.layer === "bootstrap")
            continue;
        const specToContainer = /bootstrap[\/\\]container(?:\.(?:ts|js|tsx|jsx))?$/.test(edge.spec);
        const toContainerResolved = edge.to && edge.toLayer?.layer === "bootstrap" && /container\.(ts|js)$/.test(resolver.toRelative(edge.to));
        if (specToContainer || toContainerResolved) {
            const fromRel = resolver.toRelative(edge.from);
            const toRel = edge.to ? resolver.toRelative(edge.to) : edge.spec;
            add(violations, counters, "ARCH-NO-CONTAINER-IMPORT", edge, fromRel, toRel, resolver);
        }
    }
    // === PASS : règles sans occurrence ===
    const depRules = [
        "ARCH-DOMAIN-PURITY",
        "ARCH-DOMAIN-NO-ORM",
        "ARCH-DOMAIN-NO-HTTP",
        "ARCH-APP-NO-ADAPTERS",
        "ARCH-APP-NO-INFRA",
        "ARCH-MODULE-NO-IMPL-IMPORT",
        "ARCH-MODULE-NO-DOMAIN-IMPORT",
        "ARCH-SHARED-NO-MODULES",
        "ARCH-NO-SHARED-TYPES-DOMAIN",
        "ARCH-NO-CONTAINER-IMPORT",
        "ARCH-INFRA-NO-DOMAIN",
        "ARCH-INBOUND-NO-OUTBOUND",
        "ARCH-INBOUND-NO-INFRA",
        "ARCH-NO-HTTP-IN-APPLICATION",
        "AUTH-NO-AUTH-LIB-IN-DOMAIN",
        "TEST-INFRA-IN-DOMAIN-OR-APP",
    ];
    for (const id of depRules) {
        if (!counters[id]) {
            const r = getRule(id);
            if (r)
                passes.push({ ruleId: id, evidence: "Aucune occurrence détectée.", reference: r.reference });
        }
    }
    return { violations, passes, meta: graph };
}
function add(violations, counters, ruleId, edge, fromRel, toRel, resolver) {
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
        file: fromRel,
        line: edge.line,
        message: `Import de "${toRel}" depuis ${fromRel}`,
        evidence: `import ... from "${edge.spec}" (ligne ${edge.line})`,
        rule: r.rule,
        reference: r.reference,
        impact: r.impact,
        expected: r.recommendation,
        actual: edge.spec,
        recommendation: r.recommendation,
    });
}
//# sourceMappingURL=check-dependencies.js.map