import { detectLayer } from "./ast.js";
export function buildDependencyGraph(rootPath, resolver, ast) {
    const files = resolver.listSourceFiles();
    const edges = [];
    for (const file of files) {
        const rel = resolver.toRelative(file);
        const fromLayer = detectLayer(rel);
        const imports = ast.getImports(file);
        for (const imp of imports) {
            const r = resolver.resolveImport(imp.spec, file);
            let toLayer = null;
            if (r.resolved) {
                const toRel = resolver.toRelative(r.resolved);
                toLayer = detectLayer(toRel);
            }
            edges.push({
                from: file,
                to: r.resolved,
                spec: imp.spec,
                line: imp.line,
                external: r.external,
                fromLayer,
                toLayer,
            });
        }
    }
    return { edges, files };
}
//# sourceMappingURL=dependency-graph.js.map