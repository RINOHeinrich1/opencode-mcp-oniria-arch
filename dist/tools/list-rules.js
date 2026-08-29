import { RULES } from "../rules/catalog.js";
export function listRules(input) {
    const rules = Object.values(RULES).filter((r) => {
        if (input.component && r.component !== input.component)
            return false;
        if (input.sourceDoc && r.sourceDoc !== input.sourceDoc)
            return false;
        if (input.requirement && r.requirement !== input.requirement)
            return false;
        return true;
    });
    return rules.sort((a, b) => a.id.localeCompare(b.id));
}
//# sourceMappingURL=list-rules.js.map