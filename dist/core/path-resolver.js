import { loadConfig, createMatchPath } from "tsconfig-paths";
import { existsSync, statSync } from "node:fs";
import { resolve, dirname, join, relative, isAbsolute } from "node:path";
import fg from "fast-glob";
export class PathResolver {
    rootPath;
    matchPath = null;
    basePath;
    constructor(rootPath) {
        this.rootPath = rootPath;
        this.basePath = resolve(rootPath);
        this.loadTsConfig();
    }
    loadTsConfig() {
        try {
            const result = loadConfig(this.basePath);
            if (result.resultType === "success") {
                this.matchPath = createMatchPath(result.absoluteBaseUrl, result.paths);
            }
        }
        catch {
            // pas de tsconfig → résolution relative uniquement
        }
    }
    /**
     * Résout un import depuis un fichier source.
     * Gère : alias tsconfig (baseUrl/paths), chemins relatifs, externes.
     */
    resolveImport(spec, fromFile) {
        // chemin relatif
        if (spec.startsWith(".")) {
            const fromDir = dirname(fromFile);
            const candidate = resolve(fromDir, spec);
            const r = this.resolveFile(candidate);
            return r ? { resolved: r, spec, external: false } : { resolved: null, spec, external: false };
        }
        // chemin absolu
        if (isAbsolute(spec)) {
            const r = this.resolveFile(spec);
            return r ? { resolved: r, spec, external: false } : { resolved: null, spec, external: false };
        }
        // alias via tsconfig (non-relatif, non-absolu) — tenter la résolution
        if (this.matchPath) {
            const aliased = this.matchPath(spec, undefined, undefined, [".ts", ".tsx", ".js", ".jsx", "/index.ts", "/index.js"]);
            if (aliased && existsSync(aliased)) {
                return { resolved: aliased, spec, external: false };
            }
        }
        // sinon → module externe (package node_modules, scoped ou non)
        return { resolved: null, spec, external: true };
    }
    resolveFile(p) {
        if (existsSync(p) && this.isFile(p))
            return p;
        for (const ext of [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]) {
            const withExt = p + ext;
            if (existsSync(withExt))
                return withExt;
        }
        for (const indexFile of ["index.ts", "index.js", "index.tsx", "index.jsx"]) {
            const idx = join(p, indexFile);
            if (existsSync(idx))
                return idx;
        }
        return null;
    }
    isFile(p) {
        try {
            return statSync(p).isFile();
        }
        catch {
            return false;
        }
    }
    /**liste tous les fichiers .ts/.tsx sous rootPath (sauf node_modules, dist, build) */
    listSourceFiles() {
        return fg.globSync("**/*.{ts,tsx}", {
            cwd: this.basePath,
            absolute: true,
            ignore: ["**/node_modules/**", "**/dist/**", "**/build/**", "**/.next/**", "**/.git/**"],
        });
    }
    /**chemin relatif à rootPath (pour l'affichage) */
    toRelative(absPath) {
        return relative(this.basePath, absPath).replace(/\\/g, "/");
    }
}
//# sourceMappingURL=path-resolver.js.map