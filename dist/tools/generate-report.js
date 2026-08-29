const SEVERITY_EMOJI = {
    critical: "🔴",
    high: "🟠",
    medium: "🟡",
    low: "🔵",
    info: "⚪",
};
const SEVERITY_WEIGHT = {
    critical: 10,
    high: 5,
    medium: 2,
    low: 1,
    info: 0,
};
const SEVERITY_ORDER = ["critical", "high", "medium", "low", "info"];
export function generateReport(input) {
    if (input.format === "json") {
        return JSON.stringify({
            rootPath: input.rootPath,
            generatedAt: new Date().toISOString(),
            structure: input.structure,
            score: computeScore(input.violations),
            violations: input.violations,
            passes: input.passes,
        }, null, 2);
    }
    return generateMarkdown(input);
}
function computeScore(violations) {
    const total = violations.reduce((sum, v) => sum + SEVERITY_WEIGHT[v.severity], 0);
    // score = 100 - pénalité plafonnée. Pénalité max 100.
    const penalty = Math.min(100, total);
    return Math.max(0, 100 - penalty);
}
function countBySeverity(violations) {
    const counts = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
    for (const v of violations)
        counts[v.severity]++;
    return counts;
}
function generateMarkdown(input) {
    const { rootPath, violations, passes, structure } = input;
    const score = computeScore(violations);
    const counts = countBySeverity(violations);
    const lines = [];
    lines.push("# ARCHITECTURE COMPLIANCE REPORT");
    lines.push("");
    lines.push(`**Cible** : \`${rootPath}\``);
    lines.push(`**Date** : ${new Date().toISOString().slice(0, 10)}`);
    if (structure) {
        const emoji = structure.level === "conform" ? "🟢 Conforme" : structure.level === "partial" ? "🟡 Partiel (migration)" : "🔴 Non conforme";
        lines.push(`**Statut projet** : ${emoji}`);
    }
    lines.push("");
    lines.push("## Synthèse");
    lines.push("");
    lines.push(`Score : ${score}/100`);
    lines.push("");
    lines.push(`CRITICAL : ${counts.critical}`);
    lines.push(`HIGH     : ${counts.high}`);
    lines.push(`MEDIUM   : ${counts.medium}`);
    lines.push(`LOW      : ${counts.low}`);
    lines.push(`INFO     : ${counts.info}`);
    lines.push("");
    lines.push(`Rules checked : ${violations.length + passes.length}`);
    lines.push(`Rules failed  : ${violations.length}`);
    lines.push(`Rules passed  : ${passes.length}`);
    lines.push("");
    // table par catégorie
    const categories = ["structurelle", "comportementale", "convention"];
    lines.push("| Catégorie | Violations | Pass |");
    lines.push("|---|---|---|");
    for (const cat of categories) {
        const v = violations.filter((x) => x.category === cat);
        const p = passes.filter((x) => {
            // approximation : les passes n'ont pas de catégorie, on skip
            return false;
        });
        lines.push(`| ${cat} | ${v.length} | ${p.length} |`);
    }
    lines.push("");
    if (structure) {
        lines.push("## Statut du projet");
        lines.push("");
        if (structure.level === "conform") {
            lines.push("🟢 Structure conforme. Audit complet.");
        }
        else if (structure.level === "partial") {
            lines.push("🟡 Projet en migration — structure partiellement conforme.");
            lines.push(`Présent : ${structure.present.join(", ") || "—"}.`);
            lines.push(`Manquant : ${structure.missing.join(", ") || "—"}.`);
            if (structure.legacyPatterns.length)
                lines.push(`Patterns legacy détectés : ${structure.legacyPatterns.join(", ")}.`);
            lines.push(`Modules : ${structure.conformModuleCount}/${structure.moduleCount} conformes.`);
        }
        else {
            lines.push("🔴 Structure non conforme. Audit détaillé arrêté — plan de migration requis.");
        }
        lines.push("");
    }
    // regrouper par catégorie puis par ruleId
    const byCategory = {};
    for (const v of violations) {
        (byCategory[v.category] ??= []).push(v);
    }
    const sectionTitle = {
        structurelle: "Conformité structurelle",
        comportementale: "Conformité comportementale",
        convention: "Conformité aux conventions",
    };
    for (const cat of categories) {
        const vs = byCategory[cat] ?? [];
        if (vs.length === 0)
            continue;
        lines.push(`## ${sectionTitle[cat]}`);
        lines.push("");
        // grouper par ruleId dans la catégorie
        const byRule = {};
        for (const v of vs)
            (byRule[v.ruleId] ??= []).push(v);
        // ordre par sévérité
        const ruleIds = Object.keys(byRule).sort((a, b) => {
            const sa = SEVERITY_ORDER.indexOf(byRule[a][0].severity);
            const sb = SEVERITY_ORDER.indexOf(byRule[b][0].severity);
            return sa - sb;
        });
        for (const ruleId of ruleIds) {
            const ruleViolations = byRule[ruleId];
            const r = ruleViolations[0];
            const sevEmoji = SEVERITY_EMOJI[r.severity];
            const reqUpper = r.requirement.toUpperCase();
            lines.push(`### ${sevEmoji} [${r.severity.toUpperCase()}] ${ruleId} — ${reqUpper}`);
            lines.push("");
            lines.push(`**Règle** : ${r.rule}`);
            lines.push(`**Référence** : ${r.reference}`);
            lines.push(`**Impact** : ${r.impact}`);
            lines.push(`**Constat** : ${ruleViolations.length} occurrence(s).`);
            lines.push("");
            // afficher les 5 premières occurrences (détail)
            const shown = ruleViolations.slice(0, 5);
            for (const v of shown) {
                const loc = v.line ? `${v.file}:${v.line}` : v.file;
                lines.push(`#### \`${loc}\``);
                lines.push("");
                lines.push(`- **Evidence** : \`${v.evidence}\``);
                lines.push(`- **Message** : ${v.message}`);
                lines.push(`- **Recommendation** : ${r.recommendation}`);
                lines.push("");
            }
            if (ruleViolations.length > 5) {
                lines.push(`... et ${ruleViolations.length - 5} autre(s) occurrence(s).`);
                lines.push("");
            }
        }
    }
    // section PASS
    if (passes.length) {
        lines.push("## Règles conformes (PASS)");
        lines.push("");
        for (const p of passes) {
            lines.push(`### ✅ [PASS] ${p.ruleId}`);
            lines.push(`- **Evidence** : ${p.evidence}`);
            lines.push(`- **Référence** : ${p.reference}`);
            lines.push("");
        }
    }
    // synthèse et priorités
    lines.push("## Synthèse et priorités");
    lines.push("");
    const sorted = [...violations].sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
    const byRuleCount = {};
    for (const v of sorted)
        byRuleCount[v.ruleId] = (byRuleCount[v.ruleId] ?? 0) + 1;
    const priorities = Object.entries(byRuleCount)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5);
    let idx = 1;
    for (const [ruleId, count] of priorities) {
        const r = sorted.find((x) => x.ruleId === ruleId);
        lines.push(`${idx}. **${r.severity.toUpperCase()}** — ${count}× ${ruleId} : ${r.impact}`);
        idx++;
    }
    lines.push("");
    lines.push("_Audit en mode suggestions only (compliance check). Aucune modification n'a été appliquée._");
    return lines.join("\n");
}
//# sourceMappingURL=generate-report.js.map