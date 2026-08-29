#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { resolve } from "node:path";
import { PathResolver } from "./core/path-resolver.js";
import { AstHelper } from "./core/ast.js";
import { scanStructure } from "./tools/scan-structure.js";
import { checkDependencies } from "./tools/check-dependencies.js";
import { checkNaming } from "./tools/check-naming.js";
import { checkPlacement } from "./tools/check-placement.js";
import { checkModelsSeparation } from "./tools/check-models-separation.js";
import { checkDddSmells } from "./tools/check-ddd-smells.js";
import { generateReport } from "./tools/generate-report.js";
import { listRules } from "./tools/list-rules.js";
import { getRuleById } from "./tools/get-rule.js";
const server = new McpServer({
    name: "oniria-arch",
    version: "0.1.0",
});
// === scan_structure ===
server.registerTool("scan_structure", {
    description: "Détecte la conformité de l'arbre (présence de modules/, domain/, etc.) et le niveau de migration (conform/partial/non-conform).",
    inputSchema: { rootPath: z.string().describe("Chemin absolu ou relatif du dossier à analyser (ex: src ou .)") },
}, async ({ rootPath }) => {
    const abs = resolve(rootPath);
    const resolver = new PathResolver(abs);
    const result = scanStructure(abs);
    return text(JSON.stringify(result, null, 2));
});
// === check_dependencies ===
server.registerTool("check_dependencies", {
    description: "Construit le graphe des imports résolus et vérifie les règles inter-couches (domain pur, application pas adapters, isolation modules, pas d'import du container, pas d'ORM/HTTP/lib auth dans domain, pas d'infra réelle dans les tests domain/application).",
    inputSchema: { rootPath: z.string() },
}, async ({ rootPath }) => {
    const abs = resolve(rootPath);
    const resolver = new PathResolver(abs);
    const files = resolver.listSourceFiles();
    const ast = new AstHelper(files);
    const result = checkDependencies(abs, resolver, ast);
    return text(JSON.stringify({ violations: result.violations, passes: result.passes }, null, 2));
});
// === check_naming ===
server.registerTool("check_naming", {
    description: "Vérifie les suffixes (.entity.ts, .use-case.ts, etc.), kebab-case fichiers/dossiers, PascalCase classes/interfaces, camelCase fonctions/variables, barrels, colocation des tests unitaires (*.spec.ts).",
    inputSchema: { rootPath: z.string() },
}, async ({ rootPath }) => {
    const abs = resolve(rootPath);
    const resolver = new PathResolver(abs);
    const files = resolver.listSourceFiles();
    const ast = new AstHelper(files);
    const result = checkNaming(abs, resolver, ast);
    return text(JSON.stringify({ violations: result.violations, passes: result.passes }, null, 2));
});
// === check_placement ===
server.registerTool("check_placement", {
    description: "Vérifie le placement des fichiers selon leur rôle (entity→domain/entities, use-case→application/use-cases, integration-event→shared/events, controller→adapters/inbound/http/controllers, etc.) et l'unicité du Composition Root (container.ts uniquement dans bootstrap/).",
    inputSchema: { rootPath: z.string() },
}, async ({ rootPath }) => {
    const abs = resolve(rootPath);
    const resolver = new PathResolver(abs);
    const result = checkPlacement(abs, resolver);
    return text(JSON.stringify({ violations: result.violations, passes: result.passes }, null, 2));
});
// === check_models_separation ===
server.registerTool("check_models_separation", {
    description: "Détecte les fuites de modèles : Prisma dans domain/application, controller qui importe le container, validation métier dans controller, codes HTTP dans domain/errors.",
    inputSchema: { rootPath: z.string() },
}, async ({ rootPath }) => {
    const abs = resolve(rootPath);
    const resolver = new PathResolver(abs);
    const files = resolver.listSourceFiles();
    const ast = new AstHelper(files);
    const result = checkModelsSeparation(abs, resolver, ast);
    return text(JSON.stringify({ violations: result.violations, passes: result.passes }, null, 2));
});
// === check_ddd_smells ===
server.registerTool("check_ddd_smells", {
    description: "Heuristiques DDD : anemic entity, fat controller, god use-case (>300 lignes), repository qui gère la transaction, eventBus.publish dans transaction sans outbox.",
    inputSchema: { rootPath: z.string() },
}, async ({ rootPath }) => {
    const abs = resolve(rootPath);
    const resolver = new PathResolver(abs);
    const files = resolver.listSourceFiles();
    const ast = new AstHelper(files);
    const result = checkDddSmells(abs, resolver, ast);
    return text(JSON.stringify({ violations: result.violations, passes: result.passes }, null, 2));
});
// === list_rules ===
server.registerTool("list_rules", {
    description: "Exploite le catalogue de règles : renvoie les règles (par lot) filtrées par composant architectural, document source et/ou niveau d'exigence. Chaque règle expose id, severity, requirement, category, component, sourceDoc, rule, reference, impact, recommendation.",
    inputSchema: {
        component: z
            .enum(["domain", "application", "adapter-inbound", "adapter-outbound", "infrastructure", "bootstrap", "shared", "transverse"])
            .optional()
            .describe("Filtre par composant architectural (couche cible)."),
        sourceDoc: z
            .enum(["01-architecture-code", "02-coding-standards", "03-architecture-enforcement", "ddd-heuristic"])
            .optional()
            .describe("Filtre par document source du référentiel."),
        requirement: z
            .enum(["must", "should", "may"])
            .optional()
            .describe("Filtre par niveau d'exigence (MUST/SHOULD/MAY)."),
    },
}, async (args) => {
    const rules = listRules({
        component: args.component,
        sourceDoc: args.sourceDoc,
        requirement: args.requirement,
    });
    return text(JSON.stringify({ count: rules.length, rules }, null, 2));
});
// === get_rule ===
server.registerTool("get_rule", {
    description: "Renvoie le détail d'une règle du catalogue à partir de son ruleId (id, severity, requirement, category, component, sourceDoc, rule, reference, impact, recommendation).",
    inputSchema: { id: z.string().describe("Le ruleId de la règle (ex: ARCH-DOMAIN-PURITY).") },
}, async ({ id }) => {
    const rule = getRuleById(id);
    return text(JSON.stringify(rule, null, 2));
});
// === generate_report ===
server.registerTool("generate_report", {
    description: "Génère le Compliance Report final (markdown ou json) à partir des violations agrégées des autres tools. Passe un tableau de violations en entrée.",
    inputSchema: {
        rootPath: z.string(),
        format: z.enum(["markdown", "json"]).default("markdown"),
        allViolations: z.array(z.any()).describe("Tableau agrégé de toutes les Violation[] issues des tools check_*"),
        allPasses: z.array(z.any()).optional().describe("Tableau agrégé des RulePass[] (règles PASS)"),
        structure: z.any().optional().describe("StructureReport retourné par scan_structure"),
    },
}, async (args) => {
    const abs = resolve(args.rootPath);
    const report = generateReport({
        rootPath: abs,
        format: args.format,
        violations: args.allViolations,
        passes: (args.allPasses ?? []),
        structure: args.structure ?? null,
    });
    return text(report);
});
function text(content) {
    return { content: [{ type: "text", text: content }] };
}
async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
}
main().catch((err) => {
    console.error("Erreur fatale du MCP server oniria-arch:", err);
    process.exit(1);
});
//# sourceMappingURL=index.js.map