import { Project } from "ts-morph";
import { sep } from "node:path";
export class AstHelper {
    project;
    files = new Map();
    constructor(sourceFiles) {
        this.project = new Project({
            useInMemoryFileSystem: false,
            compilerOptions: { allowJs: true, declaration: false },
            skipAddingFilesFromTsConfig: true,
        });
        for (const f of sourceFiles) {
            try {
                const sf = this.project.addSourceFileAtPath(f);
                this.files.set(f, sf);
            }
            catch {
                // fichier non parsable → ignoré
            }
        }
    }
    getSourceFile(absPath) {
        return this.files.get(absPath);
    }
    getImports(absPath) {
        const sf = this.files.get(absPath);
        if (!sf)
            return [];
        return sf.getImportDeclarations().map((d) => this.toImportInfo(d));
    }
    toImportInfo(d) {
        const named = d.getNamedImports().map((n) => n.getName());
        const def = d.getDefaultImport()?.getText();
        const ns = d.getNamespaceImport()?.getText();
        return {
            spec: d.getModuleSpecifierValue(),
            line: d.getStartLineNumber(),
            namedImports: named,
            defaultImport: def,
            namespaceImport: ns,
        };
    }
    getClasses(absPath) {
        return this.files.get(absPath)?.getClasses() ?? [];
    }
    getInterfaces(absPath) {
        return this.files.get(absPath)?.getInterfaces() ?? [];
    }
    /**nombre de méthodes publiques non-accessor (getters/setters exclus) */
    countBusinessMethods(absPath, className) {
        const classes = this.getClasses(absPath);
        const target = className
            ? classes.find((c) => c.getName() === className)
            : classes[0];
        if (!target)
            return 0;
        return target.getMethods().filter((m) => {
            const scope = m.getScope();
            if (scope !== "public")
                return false;
            // exclure getters/setters
            if (m.getName()?.startsWith("get") || m.getName()?.startsWith("set"))
                return false;
            return true;
        }).length;
    }
    /**compte les lignes hors commentaires/blank (approximation LOC) */
    countLoc(absPath) {
        const sf = this.files.get(absPath);
        if (!sf)
            return 0;
        const text = sf.getFullText();
        return text
            .split("\n")
            .filter((l) => l.trim() && !l.trim().startsWith("//") && !l.trim().startsWith("*"))
            .length;
    }
}
export function detectLayer(relPath) {
    const parts = relPath.split(sep);
    if (parts[0] === "src")
        parts.shift();
    // modules/<module>/<layer>/...
    if (parts[0] === "modules" && parts.length >= 3) {
        const module = parts[1];
        const layer = parts[2];
        if (layer === "domain")
            return { layer: "domain", module, subPath: parts.slice(2).join("/") };
        if (layer === "application")
            return { layer: "application", module, subPath: parts.slice(2).join("/") };
        if (layer === "adapters") {
            const sub = parts[3];
            if (sub === "inbound")
                return { layer: "adapters-inbound", module, subPath: parts.slice(2).join("/") };
            if (sub === "outbound")
                return { layer: "adapters-outbound", module, subPath: parts.slice(2).join("/") };
            return { layer: "adapters-outbound", module, subPath: parts.slice(2).join("/") };
        }
        return { layer: "unknown", module, subPath: parts.slice(2).join("/") };
    }
    if (parts[0] === "infrastructure")
        return { layer: "infrastructure", subPath: parts.join("/") };
    if (parts[0] === "bootstrap")
        return { layer: "bootstrap", subPath: parts.join("/") };
    if (parts[0] === "shared")
        return { layer: "shared", subPath: parts.join("/") };
    // legacy : controllers/, services/, repositories/ à la racine
    return { layer: "unknown", subPath: parts.join("/") };
}
//# sourceMappingURL=ast.js.map